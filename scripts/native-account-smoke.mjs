import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deflateSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { chromium, devices, webkit } from 'playwright';

const TEST_PUBLISHABLE_KEY = 'sb_publishable_local_e2e_fixture';
const testDesktopCaptcha = process.env.WORKBENCH_TEST_DESKTOP_CAPTCHA === '1';
const desktopCaptchaTokens = new Set();
const tempBase = await realpath(tmpdir());
const sandbox = await mkdtemp(join(tempBase, 'workbench-unified-e2e-'));
const unmigratedDir = join(sandbox, 'unmigrated-data');
const mainDataDir = join(sandbox, 'main-data');
const secondPcDataDir = join(sandbox, 'second-pc-data');
const webviewDir = join(sandbox, 'webview');
const mobileDistDir = join(sandbox, 'mobile-dist');
const outputDir = resolve('artifacts/account-ui');

await Promise.all([
  mkdir(unmigratedDir, { recursive: true }),
  mkdir(join(mainDataDir, 'backups'), { recursive: true }),
  mkdir(secondPcDataDir, { recursive: true }),
  mkdir(webviewDir, { recursive: true }),
  mkdir(mobileDistDir, { recursive: true }),
  mkdir(outputDir, { recursive: true }),
]);

function makeValidPng() {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(4, 0);
  ihdr.writeUInt32BE(4, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(4 * (1 + 4 * 3));
  for (let y = 0; y < 4; y++) {
    const row = y * 13;
    raw[row] = 0;
    for (let x = 0; x < 4; x++) {
      raw[row + 1 + x * 3] = 0x2f;
      raw[row + 2 + x * 3] = 0x5d;
      raw[row + 3 + x * 3] = 0x8a;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

function computeSyncScope(rootPath, originHref, localUid, cloudUid) {
  const normalizedHref = originHref.endsWith('/') ? originHref : `${originHref}/`;
  return sha256Hex(`${rootPath}\n${normalizedHref}\n${localUid}\n${cloudUid}`);
}

const json64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

// ---------------------------------------------------------------------------
// 1. Start Real PGlite PostgreSQL + Local Supabase Auth/PostgREST Test Server
// ---------------------------------------------------------------------------
const pg = new PGlite();
await pg.exec(`
  CREATE ROLE anon;
  CREATE ROLE authenticated;
  CREATE SCHEMA auth;
  CREATE TABLE auth.users(id uuid PRIMARY KEY, email text UNIQUE, email_confirmed_at timestamptz);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    )::uuid
  $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated;
`);
for (const migration of [
  '20261201000000_workbench_accounts.sql',
  '20261202000000_workbench_sync.sql',
  '20261203000000_workbench_unified_email_accounts.sql',
  '20261203000002_workbench_profile_avatars.sql',
]) {
  await pg.exec(await readFile(join('supabase/migrations', migration), 'utf8'));
}

let pgChain = Promise.resolve();
function withPg(role, session, work) {
  const next = pgChain.then(async () => {
    await pg.exec(`RESET ROLE; SET ROLE ${role}`);
    const sub = session ? session.userId : '';
    const claims = session
      ? JSON.stringify({
          sub: session.userId,
          role,
          session_id: session.id,
          amr: session.amr.map((method) => ({ method, timestamp: Math.floor(Date.now() / 1000) })),
        })
      : '';
    await pg.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [sub]);
    await pg.query("SELECT set_config('request.jwt.claims', $1, false)", [claims]);
    try {
      return await work();
    } finally {
      await pg.exec('RESET ROLE');
    }
  });
  pgChain = next.catch(() => {});
  return next;
}

const authUsers = new Map(); // email -> { id, email, password, confirmed }
const authUsersById = new Map();
const otpStore = new Map(); // `${type}:${email}` -> { code, expired }
const authSessions = new Map(); // sessionId -> { id, userId, amr, revoked }
const accessIndex = new Map(); // token -> sessionId
const refreshIndex = new Map(); // refresh -> sessionId

let blockTauriRequests = false;
let forceNextRateLimit = false;
let lastSignupOtpJwt = '';
let lastRecoveryOtpJwt = '';

function authUserPayload(user) {
  return {
    id: user.id,
    email: user.email,
    email_confirmed_at: user.confirmed ? '2026-12-01T00:00:00Z' : null,
    aud: 'authenticated',
    app_metadata: {},
    user_metadata: {},
  };
}

function mintSessionTokens(sess) {
  const user = authUsersById.get(sess.userId);
  const access_token = `${json64({ alg: 'HS256' })}.${json64({
    sub: user.id,
    role: 'authenticated',
    session_id: sess.id,
    amr: sess.amr.map((method) => ({ method, timestamp: Math.floor(Date.now() / 1000) })),
    exp: Math.floor(Date.now() / 1000) + 3600,
    jti: randomUUID(),
  })}.fixture`;
  const refresh_token = randomUUID();
  accessIndex.set(access_token, sess.id);
  refreshIndex.set(refresh_token, sess.id);
  return {
    access_token,
    refresh_token,
    expires_in: 3600,
    token_type: 'bearer',
    user: authUserPayload(user),
  };
}

function issueAuthSession(user, amr = ['password']) {
  const sess = { id: randomUUID(), userId: user.id, amr, revoked: false };
  authSessions.set(sess.id, sess);
  return mintSessionTokens(sess);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

const supabaseServer = createServer(async (req, res) => {
  const ua = req.headers['user-agent'] ?? '';
  // When testing offline Windows startup/usage, reject Rust desktop traffic while allowing Playwright mobile & test verification traffic!
  if (blockTauriRequests && !ua.includes('Mozilla') && !req.headers['x-test-bypass-offline']) {
    req.socket.destroy();
    return;
  }

  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  };
  const sendJson = (status, payload) => {
    res.writeHead(status, { ...cors, 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();
    return;
  }

  const url = new URL(req.url, 'http://127.0.0.1');
  const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  const sessId = bearer ? accessIndex.get(bearer) : undefined;
  const sessObj = sessId ? authSessions.get(sessId) : undefined;
  const activeSess = sessObj && !sessObj.revoked ? sessObj : null;
  const currentUser = activeSess ? authUsersById.get(activeSess.userId) : null;

  try {
    if (url.pathname === '/auth/v1/signup' && req.method === 'POST') {
      if (forceNextRateLimit) {
        forceNextRateLimit = false;
        return sendJson(429, { error_code: 'over_email_send_rate_limit' });
      }
      const body = await readJsonBody(req);
      const email = String(body.email ?? '')
        .trim()
        .toLowerCase();
      const existing = authUsers.get(email);
      if (existing?.confirmed) {
        return sendJson(200, { id: randomUUID(), email, identities: [], session: null });
      }
      const pending = existing ?? {
        id: randomUUID(),
        email,
        password: String(body.password ?? ''),
        confirmed: false,
      };
      authUsers.set(email, pending);
      authUsersById.set(pending.id, pending);
      await pg.query(
        'INSERT INTO auth.users(id, email, email_confirmed_at) VALUES($1,$2,NULL) ON CONFLICT (id) DO NOTHING',
        [pending.id, email],
      );
      otpStore.set(`signup:${email}`, { code: '112233', expired: false });
      return sendJson(200, {
        id: pending.id,
        email,
        identities: [{ id: pending.id, provider: 'email' }],
        session: null,
      });
    }

    if (url.pathname === '/auth/v1/resend' && req.method === 'POST') {
      if (forceNextRateLimit) {
        forceNextRateLimit = false;
        return sendJson(429, { error_code: 'over_email_send_rate_limit' });
      }
      const body = await readJsonBody(req);
      const email = String(body.email ?? '')
        .trim()
        .toLowerCase();
      otpStore.set(`signup:${email}`, { code: '445566', expired: false });
      return sendJson(200, {});
    }

    if (url.pathname === '/auth/v1/recover' && req.method === 'POST') {
      if (forceNextRateLimit) {
        forceNextRateLimit = false;
        return sendJson(429, { error_code: 'over_email_send_rate_limit' });
      }
      const body = await readJsonBody(req);
      const email = String(body.email ?? '')
        .trim()
        .toLowerCase();
      if (authUsers.get(email)?.confirmed) {
        otpStore.set(`recovery:${email}`, { code: '778899', expired: false });
      }
      return sendJson(200, {});
    }

    if (url.pathname === '/auth/v1/verify' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const email = String(body.email ?? '')
        .trim()
        .toLowerCase();
      const type = String(body.type ?? '');
      const record = otpStore.get(`${type}:${email}`);
      const target = authUsers.get(email);
      if (!record || !target || record.expired || record.code !== body.token) {
        return sendJson(400, { error_code: 'otp_expired' });
      }
      otpStore.delete(`${type}:${email}`);
      target.confirmed = true;
      await pg.query(
        'UPDATE auth.users SET email_confirmed_at = coalesce(email_confirmed_at, now()) WHERE id = $1',
        [target.id],
      );
      const issued = issueAuthSession(target, [type === 'recovery' ? 'recovery' : 'otp']);
      if (type === 'recovery') lastRecoveryOtpJwt = issued.access_token;
      else lastSignupOtpJwt = issued.access_token;
      return sendJson(200, issued);
    }

    if (url.pathname === '/auth/v1/token' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        const refId = refreshIndex.get(body.refresh_token);
        const refSess = refId ? authSessions.get(refId) : null;
        if (!refSess || refSess.revoked) {
          return sendJson(400, { error_code: 'refresh_token_not_found' });
        }
        refreshIndex.delete(body.refresh_token);
        return sendJson(200, mintSessionTokens(refSess));
      }
      if (testDesktopCaptcha && !req.headers.origin) {
        const verification = body.gotrue_meta_security?.captcha_token;
        if (!desktopCaptchaTokens.delete(verification)) {
          return sendJson(400, { error_code: 'captcha_failed' });
        }
      }
      const email = String(body.email ?? '')
        .trim()
        .toLowerCase();
      const target = authUsers.get(email);
      if (!target || body.password !== target.password) {
        return sendJson(400, { error_code: 'invalid_credentials' });
      }
      if (!target.confirmed) {
        return sendJson(400, { error_code: 'email_not_confirmed' });
      }
      return sendJson(200, issueAuthSession(target, ['password']));
    }

    if (url.pathname === '/auth/v1/user') {
      if (!currentUser) return sendJson(401, { error_code: 'session_not_found' });
      if (req.method === 'PUT') {
        const body = await readJsonBody(req);
        if (body.password === currentUser.password) {
          return sendJson(422, { error_code: 'same_password' });
        }
        currentUser.password = body.password;
      }
      return sendJson(200, authUserPayload(currentUser));
    }

    if (url.pathname === '/auth/v1/logout' && req.method === 'POST') {
      const scope = url.searchParams.get('scope') ?? 'global';
      if (activeSess) {
        if (scope === 'others') {
          for (const candidate of authSessions.values()) {
            if (candidate.userId === activeSess.userId && candidate.id !== activeSess.id) {
              candidate.revoked = true;
            }
          }
        } else if (scope === 'local') {
          activeSess.revoked = true;
        } else {
          for (const candidate of authSessions.values()) {
            if (candidate.userId === activeSess.userId) candidate.revoked = true;
          }
        }
      }
      res.writeHead(204, cors);
      res.end();
      return;
    }

    // PostgREST endpoints backed by real PGlite RLS & PL/pgSQL functions
    const pgRole = activeSess ? 'authenticated' : 'anon';
    const acceptSingle = (req.headers.accept ?? '').includes('application/vnd.pgrst.object+json');
    const maybeSingle = (req.headers.prefer ?? '').includes('plurality=singular') || acceptSingle;

    if (url.pathname === '/rest/v1/rpc/workbench_check_account_name' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const rows = await withPg(pgRole, activeSess, async () => {
        const r = await pg.query('SELECT public.workbench_check_account_name($1) AS name', [
          body.candidate ?? '',
        ]);
        return r.rows;
      });
      return sendJson(200, rows[0]?.name ?? null);
    }

    if (url.pathname === '/rest/v1/rpc/workbench_workspace_identity' && req.method === 'POST') {
      const rows = await withPg(pgRole, activeSess, async () => {
        const r = await pg.query('SELECT * FROM public.workbench_workspace_identity()');
        return r.rows;
      });
      return sendJson(200, rows);
    }

    if (url.pathname === '/rest/v1/rpc/workbench_publish_workspace' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const rows = await withPg(pgRole, activeSess, async () => {
        const r = await pg.query(
          'SELECT * FROM public.workbench_publish_workspace($1::uuid, $2::bigint, $3::uuid, $4::jsonb)',
          [body.source_id, body.base_revision, body.submission_id, JSON.stringify(body.document)],
        );
        return r.rows;
      });
      return sendJson(200, rows);
    }

    if (url.pathname === '/rest/v1/workbench_profiles') {
      if (req.method === 'GET') {
        const eqId = url.searchParams.get('id')?.replace(/^eq\./, '');
        const rows = await withPg(pgRole, activeSess, async () => {
          const r = eqId
            ? await pg.query(
                'SELECT id, account_name, display_name, avatar_url FROM public.workbench_profiles WHERE id = $1::uuid',
                [eqId],
              )
            : await pg.query(
                'SELECT id, account_name, display_name, avatar_url FROM public.workbench_profiles',
              );
          return r.rows;
        });
        if (acceptSingle) {
          if (rows.length === 0) return sendJson(406, { code: 'PGRST116', details: '0 rows' });
          return sendJson(200, rows[0]);
        }
        return sendJson(200, rows);
      }

      if (req.method === 'POST') {
        const body = await readJsonBody(req);
        const rows = await withPg(pgRole, activeSess, async () => {
          const r = await pg.query(
            'INSERT INTO public.workbench_profiles(id, account_name, display_name) VALUES($1::uuid, $2, coalesce($3, $2)) RETURNING id, account_name, display_name, avatar_url',
            [body.id, body.account_name, body.display_name ?? null],
          );
          return r.rows;
        });
        return sendJson(201, acceptSingle ? rows[0] : rows);
      }

      if (req.method === 'PATCH') {
        const eqId = url.searchParams.get('id')?.replace(/^eq\./, '');
        const body = await readJsonBody(req);
        const rows = await withPg(pgRole, activeSess, async () => {
          const r = await pg.query(
            'UPDATE public.workbench_profiles SET account_name = coalesce($1, account_name), display_name = coalesce($2, display_name) WHERE id = $3::uuid RETURNING id, account_name, display_name, avatar_url',
            [body.account_name ?? null, body.display_name ?? null, eqId],
          );
          return r.rows;
        });
        if (acceptSingle) {
          if (rows.length === 0) return sendJson(406, { code: 'PGRST116', details: '0 rows' });
          return sendJson(200, rows[0]);
        }
        return sendJson(200, rows);
      }
    }

    if (url.pathname === '/rest/v1/workbench_profile_avatars') {
      const owner = url.searchParams.get('owner_id')?.replace(/^eq\./, '');
      const tag = url.searchParams.get('image_etag')?.replace(/^eq\./, '') ?? null;
      if (req.method === 'POST') {
        const body = await readJsonBody(req);
        await withPg(pgRole, activeSess, () =>
          pg.query(
            'INSERT INTO public.workbench_profile_avatars(owner_id,image) VALUES($1,$2) ON CONFLICT (owner_id) DO UPDATE SET image=excluded.image',
            [body.owner_id, body.image],
          ),
        );
        res.writeHead(201, cors);
        res.end();
        return;
      }
      const rows = await withPg(
        pgRole,
        activeSess,
        async () =>
          (
            await pg.query(
              'SELECT image,image_etag FROM public.workbench_profile_avatars WHERE owner_id=$1 AND ($2::text IS NULL OR image_etag=$2)',
              [owner, tag],
            )
          ).rows,
      );
      if (maybeSingle) {
        res.writeHead(200, { ...cors, 'content-type': 'application/json' });
        res.end(JSON.stringify(rows[0] ?? null));
        return;
      }
      return sendJson(200, rows);
    }

    if (url.pathname === '/rest/v1/workbench_workspace_snapshots' && req.method === 'GET') {
      const eqOwner = url.searchParams.get('owner_id')?.replace(/^eq\./, '');
      const rows = await withPg(pgRole, activeSess, async () => {
        const r = eqOwner
          ? await pg.query(
              'SELECT owner_id, local_user_id, revision, write_id, synced_at, workspace FROM public.workbench_workspace_snapshots WHERE owner_id = $1::uuid',
              [eqOwner],
            )
          : await pg.query(
              'SELECT owner_id, local_user_id, revision, write_id, synced_at, workspace FROM public.workbench_workspace_snapshots',
            );
        return r.rows;
      });
      if (maybeSingle) {
        if (rows.length === 0) {
          res.writeHead(200, { ...cors, 'content-type': 'application/json; charset=utf-8' });
          res.end('null');
          return;
        }
        return sendJson(200, rows[0]);
      }
      return sendJson(200, rows);
    }

    return sendJson(404, { error: 'not_found' });
  } catch (err) {
    const code = err?.code ?? '40000';
    const status = code === '42501' ? 403 : code === '23505' || code === '40001' ? 409 : 400;
    return sendJson(status, { code, message: err?.message ?? String(err) });
  }
});

await new Promise((done) => supabaseServer.listen(0, '127.0.0.1', done));
const supabaseOrigin = `http://127.0.0.1:${supabaseServer.address().port}`;

// ---------------------------------------------------------------------------
// 2. Build & Serve Mobile PWA Connected to the Same Local PGlite+Auth Server
// ---------------------------------------------------------------------------
execFileSync(
  process.execPath,
  ['./node_modules/vite/bin/vite.js', 'build', '--outDir', mobileDistDir],
  {
    cwd: resolve('mobile'),
    stdio: 'pipe',
    env: {
      ...process.env,
      VITE_SUPABASE_URL: supabaseOrigin,
      VITE_SUPABASE_PUBLISHABLE_KEY: TEST_PUBLISHABLE_KEY,
      VITE_WORKBENCH_TEST_LOCAL_AUTH: '1',
      VITE_WORKBENCH_TURNSTILE_SITE_KEY: '',
    },
  },
);

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const mobileServer = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
  const candidate = join(mobileDistDir, pathname === '/' ? 'index.html' : pathname.slice(1));
  try {
    const info = await stat(candidate);
    const target = info.isFile() ? candidate : join(mobileDistDir, 'index.html');
    res.writeHead(200, {
      'content-type': mimeTypes[extname(target)] ?? 'application/octet-stream',
    });
    res.end(await readFile(target));
  } catch {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(await readFile(join(mobileDistDir, 'index.html')));
  }
});
await new Promise((done) => mobileServer.listen(0, '127.0.0.1', done));
const mobileOrigin = `http://127.0.0.1:${mobileServer.address().port}`;

// ---------------------------------------------------------------------------
// 3. Seed Unmigrated v0.1 DB + Synthetic JouCristian Paired Workspace Fixture
// ---------------------------------------------------------------------------
await writeFile(join(unmigratedDir, 'workbench.db'), 'unmigrated-v01-sqlite-placeholder');
const unmigratedHashBefore = sha256Hex(await readFile(join(unmigratedDir, 'workbench.db')));

const jcLocalUid = randomUUID();
const jcCloudUid = randomUUID();
const jcEmail = 'joucristian@example.test';
const jcPassword = `JcPass-${randomUUID()}`;

authUsers.set(jcEmail, {
  id: jcCloudUid,
  email: jcEmail,
  password: jcPassword,
  confirmed: true,
});
authUsersById.set(jcCloudUid, authUsers.get(jcEmail));
await pg.query('INSERT INTO auth.users(id, email, email_confirmed_at) VALUES($1,$2,now())', [
  jcCloudUid,
  jcEmail,
]);
await pg.query(
  'INSERT INTO workbench_private.link_approvals(cloud_user_id, local_user_id, reserved_account_name) VALUES($1,$2,$3)',
  [jcCloudUid, jcLocalUid, 'joucristian'],
);
await pg.query(
  'INSERT INTO public.workbench_profiles(id, account_name, display_name) VALUES($1,$2,$2)',
  [jcCloudUid, 'JouCristian'],
);

const snapshot = JSON.parse(await readFile('examples/generic.json', 'utf8'));
// Use representative records without reusing the sample import marker IDs.
const businessTables = ['projects', 'stages', 'tasks', 'schedules', 'events'];
const ids = new Map(
  businessTables.flatMap((table) => snapshot[table].map(({ id }) => [id, randomUUID()])),
);
for (const table of businessTables) {
  for (const row of snapshot[table]) {
    for (const key of ['id', 'project_id', 'stage_id', 'task_id']) {
      if (ids.has(row[key])) row[key] = ids.get(row[key]);
    }
  }
}
const stamp = new Date().toISOString();
const today = new Intl.DateTimeFormat('sv-SE').format(new Date());
for (const schedule of snapshot.schedules) schedule.completed_at = stamp;
for (const task of snapshot.tasks) if (task.due_date === today) task.due_date = null;
const initialCloudDoc = {
  projects: snapshot.projects,
  stages: snapshot.stages,
  tasks: snapshot.tasks,
  schedules: snapshot.schedules,
  events: snapshot.events,
};
const jcWriteIdRev2 = randomUUID();
await pg.query(
  'INSERT INTO public.workbench_workspace_snapshots(owner_id, local_user_id, revision, write_id, workspace) VALUES($1,$2,2,$3,$4::jsonb)',
  [jcCloudUid, jcLocalUid, jcWriteIdRev2, JSON.stringify(initialCloudDoc)],
);

// Seed mainDataDir with JouCristian's existing v0.2 SQLite accounts.db + workspaces/<jcLocalUid>
const legacyJson = join(mainDataDir, 'backups', 'before-restore-legacy.json');
await writeFile(legacyJson, JSON.stringify(snapshot));

const accountsDb = new DatabaseSync(join(mainDataDir, 'accounts.db'));
accountsDb.exec(`
  CREATE TABLE accounts(
    uid TEXT PRIMARY KEY, username TEXT NOT NULL, username_key TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE recovery_codes(digest TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES accounts(uid) ON DELETE CASCADE);
  CREATE TABLE remembered_sessions(digest TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES accounts(uid) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
  CREATE TABLE auth_failures(subject TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL);
  CREATE TABLE legacy_import(singleton INTEGER PRIMARY KEY CHECK(singleton=1), uid TEXT NOT NULL REFERENCES accounts(uid), backup TEXT NOT NULL);
`);
accountsDb
  .prepare('INSERT INTO accounts VALUES(?,?,?,?,?,?)')
  .run(
    jcLocalUid,
    'JouCristian',
    'joucristian',
    'JouCristian',
    '$argon2id$v=19$m=19456,t=2,p=1$fixture$preservedhash',
    stamp,
  );
accountsDb
  .prepare('INSERT INTO recovery_codes VALUES(?,?)')
  .run(sha256Hex('jc-old-code'), jcLocalUid);
accountsDb.prepare('INSERT INTO legacy_import VALUES(1,?,?)').run(jcLocalUid, legacyJson);
accountsDb.close();

const jcWorkspaceDir = join(mainDataDir, 'workspaces', jcLocalUid);
await mkdir(jcWorkspaceDir, { recursive: true });
const jcDb = new DatabaseSync(join(jcWorkspaceDir, 'workbench.db'));
jcDb.exec(
  'CREATE TABLE _sqlx_migrations(version BIGINT PRIMARY KEY,description TEXT,installed_on TIMESTAMP DEFAULT CURRENT_TIMESTAMP,success BOOLEAN,checksum BLOB,execution_time BIGINT)',
);
for (const file of (await readdir('src-tauri/migrations')).sort()) {
  const sql = await readFile(join('src-tauri/migrations', file));
  jcDb.exec(sql.toString());
  jcDb
    .prepare(
      'INSERT INTO _sqlx_migrations(version,description,success,checksum,execution_time) VALUES(?,?,1,?,0)',
    )
    .run(Number(file.slice(0, 3)), file, createHash('sha384').update(sql).digest());
}
for (const table of ['projects', 'stages', 'tasks', 'schedules', 'events']) {
  for (const row of snapshot[table]) {
    const fields = Object.keys(row);
    jcDb
      .prepare(
        `INSERT INTO ${table} (${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`,
      )
      .run(...Object.values(row));
  }
}
jcDb.prepare("INSERT INTO settings VALUES('theme','dark')").run();
const jcConversationId = randomUUID();
jcDb
  .prepare('INSERT INTO assistant_conversations(id,title,created_at,updated_at) VALUES(?,?,?,?)')
  .run(jcConversationId, 'JouCristian 原有对话', stamp, stamp);
jcDb.close();

await writeFile(join(jcWorkspaceDir, 'avatar.png'), makeValidPng());
await writeFile(
  join(jcWorkspaceDir, 'cloud-link-v1.json'),
  JSON.stringify({
    local_user_id: jcLocalUid,
    cloud_user_id: jcCloudUid,
    account_name: 'JouCristian',
    linked_at: '2026-12-01T08:00:00Z',
  }),
);
const canonicalMainDir = await realpath(mainDataDir);
const jcSyncScope = computeSyncScope(
  `\\\\?\\${canonicalMainDir}`,
  supabaseOrigin,
  jcLocalUid,
  jcCloudUid,
);
const jcDocHash = sha256Hex(Buffer.from(JSON.stringify(initialCloudDoc)));
await writeFile(
  join(jcWorkspaceDir, 'cloud-sync-v1.json'),
  JSON.stringify({
    scope: jcSyncScope,
    enabled: true,
    saved: {
      revision: 2,
      write_id: jcWriteIdRev2,
      hash: jcDocHash,
      synced_at: '2026-12-01T09:00:00Z',
    },
    pending: null,
  }),
);

// ---------------------------------------------------------------------------
// 4. Desktop Tauri & Mobile Browser Helpers
// ---------------------------------------------------------------------------
let child, desktopBrowser, page, mobileBrowser;
const pageIssues = [];

async function reservePort() {
  const srv = createServer();
  await new Promise((done) => srv.listen(0, '127.0.0.1', done));
  const { port } = srv.address();
  await new Promise((done) => srv.close(done));
  return port;
}

async function startDesktop(dataDir, { offline = false } = {}) {
  const cdpPort = await reservePort();
  let stderr = '';
  child = spawn(
    resolve(process.env.WORKBENCH_TEST_EXE ?? 'src-tauri/target/debug/local-workbench.exe'),
    [],
    {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        ...process.env,
        WORKBENCH_TEST_DATA_DIR: dataDir,
        WORKBENCH_TEST_SUPABASE_URL: supabaseOrigin,
        WORKBENCH_TEST_SUPABASE_PUBLISHABLE_KEY: TEST_PUBLISHABLE_KEY,
        WEBVIEW2_USER_DATA_FOLDER: webviewDir,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdpPort}`,
      },
    },
  );
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  for (let attempt = 0; attempt < 45; attempt++) {
    try {
      desktopBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`, {
        timeout: 1000,
      });
      break;
    } catch {
      if (child.exitCode !== null)
        throw new Error(`Native window exited (code ${child.exitCode}): ${stderr}`);
      await new Promise((done) => setTimeout(done, 300));
    }
  }
  assert(desktopBrowser, 'Windows WebView2 did not start.');
  page = desktopBrowser.contexts()[0].pages()[0];
  await page.waitForURL((url) => url.protocol !== 'about:', { waitUntil: 'domcontentloaded' });
  if (testDesktopCaptcha) {
    await page.route('https://workbench.zoujunyispace.cn/security-check.html?*', async (route) => {
      const centered = await page.getByRole('dialog', { name: '人机验证' }).evaluate((dialog) => {
        const r = dialog.getBoundingClientRect();
        return (
          Math.abs(r.left + r.width / 2 - innerWidth / 2) <= 1 &&
          Math.abs(r.top + r.height / 2 - innerHeight / 2) <= 1
        );
      });
      if (!centered) pageIssues.push('Captcha dialog is not centered in the Windows viewport');
      const { searchParams } = new URL(route.request().url());
      const token = `desktop-challenge-${randomUUID()}`;
      desktopCaptchaTokens.add(token);
      const message = JSON.stringify({
        kind: 'workbench-turnstile',
        requestId: searchParams.get('requestId'),
        token,
      });
      await route.fulfill({
        contentType: 'text/html',
        body: `<script>parent.postMessage(${message}, ${JSON.stringify(searchParams.get('parentOrigin'))})</script>`,
      });
    });
  }
  page.on('pageerror', (error) => pageIssues.push(error.message));
  if (offline) {
    await page.context().setOffline(true);
  }
}

async function stopDesktop() {
  if (child?.exitCode === null) {
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(10000) }).catch(() => null);
    await page
      ?.getByRole('button', { name: '关闭窗口' })
      .click({ timeout: 3000 })
      .catch(() => {});
    const result = await exited;
    if (!result) {
      child.kill();
    }
  }
  await desktopBrowser?.close().catch(() => {});
  desktopBrowser = undefined;
  page = undefined;
}

const call = (command, args = {}) =>
  page.evaluate(
    async ({ command, args }) => {
      try {
        return { ok: true, value: await window.__TAURI_INTERNALS__.invoke(command, args) };
      } catch (error) {
        return { ok: false, error: String(error) };
      }
    },
    { command, args },
  );

async function invoke(command, args = {}) {
  const result = await call(command, args);
  assert(result.ok, `${command}: ${result.error ?? 'failed'}`);
  return result.value;
}

const button = (name) => page.getByRole('button', { name, exact: true });
const dashboard = () => page.locator('.dashboard-page');
const welcome = () => page.locator('.workbench-welcome');

async function waitForDashboard() {
  await dashboard().waitFor({ timeout: 25000 });
  await page.locator('.account-handoff').waitFor({ state: 'hidden' });
  const reminder = page.getByRole('dialog', { name: '日程时间已过' });
  await reminder.waitFor({ timeout: 1400 }).catch(() => {});
  if (await reminder.isVisible()) {
    await reminder.getByRole('button', { name: '暂不处理' }).click();
    await reminder.waitFor({ state: 'hidden' });
  }
}

async function desktopLogout() {
  if (!(await button('退出登录').isVisible())) {
    await button('个人资料').click();
    await page.getByRole('heading', { name: '账户信息' }).waitFor();
  }
  await button('退出登录').click();
  await button('确认退出').click();
  await page.locator('.account-handoff').waitFor();
  await button('登录').waitFor({ timeout: 20000 });
  await page.locator('.account-handoff').waitFor({ state: 'hidden' });
}

try {
  // =========================================================================
  // PHASE 1: Unmigrated legacy root workbench.db pauses safely
  // =========================================================================
  await startDesktop(unmigratedDir);
  await page.getByRole('heading', { name: '已暂停登录' }).waitFor();
  await page
    .getByRole('alert')
    .getByText(/尚未完成迁移的旧版工作台数据库/)
    .waitFor();
  assert.equal(await button('登录').count(), 0);
  assert.equal(
    sha256Hex(await readFile(join(unmigratedDir, 'workbench.db'))),
    unmigratedHashBefore,
  );
  await stopDesktop();

  // =========================================================================
  // PHASE 2: JouCristian lossless takeover + revision continuity (rev 2 -> 3)
  // =========================================================================
  await startDesktop(mainDataDir);
  await button('登录').waitFor();
  await button('登录').click();
  assert.equal(
    await welcome().getByLabel('账户名称').isVisible(),
    false,
    'username login entry removed',
  );
  await welcome().getByLabel('邮箱', { exact: true }).fill(jcEmail);
  await welcome().getByLabel('密码', { exact: true }).fill(jcPassword);
  await button('登录工作台').click();
  await waitForDashboard();

  const jcSession = (await invoke('auth_bootstrap')).login;
  assert.equal(jcSession.profile.uid, jcLocalUid);
  assert.equal(jcSession.profile.cloud_uid, jcCloudUid);
  assert.equal(jcSession.profile.username, 'JouCristian');
  assert.equal(jcSession.profile.email, jcEmail);
  await page.locator('.sidebar-account img').waitFor();
  assert(
    (await readdir(join(mainDataDir, 'legacy-backups'))).includes(
      `accounts-before-unified-${jcLocalUid}.db`,
    ),
  );
  assert.equal(
    (await invoke('workspace_read', { session: jcSession.token, operation: 'tasks', values: [] }))
      .length,
    snapshot.tasks.length,
  );
  assert.equal(
    (
      await invoke('workspace_read', {
        session: jcSession.token,
        operation: 'conversations',
        values: [],
      })
    )[0].id,
    jcConversationId,
  );

  // Add a new task in JouCristian's workspace and verify sync advances from rev 2 -> rev 3 without re-auth!
  const jcAddedTaskId = randomUUID();
  const jcAddedTitle = 'JouCristian 升级后延续同步任务';
  await invoke('workspace_save', {
    session: jcSession.token,
    table: 'tasks',
    record: {
      id: jcAddedTaskId,
      title: jcAddedTitle,
      notes: '',
      status: 'todo',
      priority: 'high',
      due_date: today,
      due_time: null,
      project_id: null,
      stage_id: null,
      archived_at: null,
      created_at: stamp,
      updated_at: stamp,
    },
  });
  await button('设置').click();
  const legacyManual = await invoke('cloud_sync_upload', { session: jcSession.token });
  assert.equal(
    legacyManual.phase,
    'disabled',
    'old manual consent cannot authorize automatic upload',
  );
  const jcSwitch = page.getByRole('switch', { name: '云端同步' });
  assert.equal(await jcSwitch.getAttribute('aria-checked'), 'false');
  await jcSwitch.click();
  await button('开启自动同步').click();
  await page.getByText(/最近同步.*自动同步/).waitFor();
  const jcSyncResult = await invoke('cloud_sync_upload', { session: jcSession.token });
  assert.equal(jcSyncResult.phase, 'ready');
  const jcSnapRow = (
    await pg.query(
      'SELECT revision, local_user_id, workspace FROM public.workbench_workspace_snapshots WHERE owner_id = $1::uuid',
      [jcCloudUid],
    )
  ).rows[0];
  assert(
    jcSnapRow.revision >= 3,
    `expected JouCristian revision to advance past 2, got ${jcSnapRow.revision}`,
  );
  assert.equal(jcSnapRow.local_user_id, jcLocalUid);
  assert(jcSnapRow.workspace.tasks.some((t) => t.title === jcAddedTitle));

  // Verify on Mobile PWA (WebKit iPhone emulation) that JouCristian logs in with same email & sees rev 3!
  mobileBrowser = await webkit.launch();
  const iphoneContext = await mobileBrowser.newContext(devices['iPhone 14']);
  const iphone = await iphoneContext.newPage();
  iphone.setDefaultTimeout(15_000);
  await iphone.goto(`${mobileOrigin}/#/me/profile`);
  await iphone.getByRole('button', { name: '继续', exact: true }).click();
  await iphone.getByLabel('邮箱地址', { exact: true }).fill(jcEmail);
  await iphone.getByLabel('密码', { exact: true }).fill(jcPassword);
  await iphone.getByRole('button', { name: '登录', exact: true }).click();
  await iphone.getByRole('heading', { name: 'JouCristian' }).waitFor();
  await iphone.getByRole('link', { name: '我的', exact: true }).click();
  await iphone
    .getByRole('navigation', { name: '主要导航' })
    .getByRole('link', { name: '工作台', exact: true })
    .click();
  await iphone.getByText(jcAddedTitle, { exact: true }).first().waitFor();
  await iphone.goto(`${mobileOrigin}/#/me/profile`);
  await iphone.getByRole('button', { name: '退出云端登录' }).click();
  await iphone.getByRole('button', { name: '继续', exact: true }).click();

  await desktopLogout();
  assert.equal(
    (await call('workspace_read', { session: jcSession.token, operation: 'tasks', values: [] })).ok,
    false,
  );

  // =========================================================================
  // PHASE 3: New User 4-Step Email OTP Registration + Mid-Close Resume + OTP API Rejection + Cross-End Sync
  // =========================================================================
  const aliceEmail = 'alice@example.test';
  const alicePassword = `AlicePass-${randomUUID()}`;

  await button('注册账户').click();
  // Duplicate email blocked
  await welcome().getByLabel('邮箱', { exact: true }).fill(jcEmail);
  await button('发送验证码').click();
  await welcome()
    .getByRole('alert')
    .getByText(/该邮箱已注册账户/)
    .waitFor();

  // Rate limit handled
  forceNextRateLimit = true;
  await welcome().getByLabel('邮箱', { exact: true }).fill(aliceEmail);
  await button('发送验证码').click();
  await welcome().getByRole('alert').getByText(/频繁/).waitFor();

  await button('发送验证码').click();
  await welcome().getByLabel('邮箱验证码', { exact: true }).waitFor();

  // Wrong code & expired code & resend
  await welcome().getByLabel('邮箱验证码', { exact: true }).fill('000000');
  await button('验证邮箱').click();
  await welcome()
    .getByRole('alert')
    .getByText(/验证码错误或已过期/)
    .waitFor();

  otpStore.get(`signup:${aliceEmail}`).expired = true;
  await welcome().getByLabel('邮箱验证码', { exact: true }).fill('112233');
  await button('验证邮箱').click();
  await welcome()
    .getByRole('alert')
    .getByText(/验证码错误或已过期/)
    .waitFor();

  await invoke('auth_register_resend', { email: aliceEmail });
  await welcome().getByLabel('邮箱验证码', { exact: true }).fill('445566');
  await button('验证邮箱').click();
  await welcome().getByLabel('账户名称', { exact: true }).waitFor();

  // Direct API call with signup OTP JWT against real PGlite RLS MUST be rejected!
  assert(lastSignupOtpJwt.length > 20);
  const otpReadSnapshots = await fetch(`${supabaseOrigin}/rest/v1/workbench_workspace_snapshots`, {
    headers: { apikey: TEST_PUBLISHABLE_KEY, Authorization: `Bearer ${lastSignupOtpJwt}` },
  });
  assert.deepEqual(await otpReadSnapshots.json(), []);
  const otpPublishAttempt = await fetch(
    `${supabaseOrigin}/rest/v1/rpc/workbench_publish_workspace`,
    {
      method: 'POST',
      headers: {
        apikey: TEST_PUBLISHABLE_KEY,
        Authorization: `Bearer ${lastSignupOtpJwt}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        source_id: authUsers.get(aliceEmail).id,
        base_revision: 0,
        submission_id: randomUUID(),
        document: { projects: [], stages: [], tasks: [], schedules: [], events: [] },
      }),
    },
  );
  assert.equal(otpPublishAttempt.status, 403);

  // Close Windows Tauri mid-registration and reopen -> resumes at 设置账户名称!
  await stopDesktop();
  await startDesktop(mainDataDir);
  await welcome()
    .getByText(/检测到未完成的邮箱注册/)
    .waitFor();
  await button('注册账户').click();
  await welcome().getByLabel('账户名称', { exact: true }).waitFor();

  await welcome().getByLabel('账户名称', { exact: true }).fill('JouCristian');
  await button('下一步').click();
  await welcome()
    .getByRole('alert')
    .getByText(/已保留/)
    .waitFor();

  await welcome().getByLabel('账户名称', { exact: true }).fill('  ＡliceCloud  ');
  await button('下一步').click();
  await welcome().getByLabel('密码', { exact: true }).fill(alicePassword);
  await welcome().getByLabel('确认密码', { exact: true }).fill(alicePassword);
  await welcome()
    .getByRole('checkbox', { name: /记住登录状态/ })
    .check();
  await button('完成注册').click();
  await waitForDashboard();

  const aliceBoot = (await invoke('auth_bootstrap')).login;
  const aliceUid = authUsers.get(aliceEmail).id;
  assert.equal(aliceBoot.profile.uid, aliceUid);
  assert.equal(aliceBoot.profile.cloud_uid, aliceUid);
  assert.equal(aliceBoot.profile.username, 'AliceCloud');
  assert.equal(
    (await invoke('workspace_read', { session: aliceBoot.token, operation: 'tasks', values: [] }))
      .length,
    0,
  );

  // New accounts remain local until consent and an explicit upload.
  const aliceTaskId = randomUUID();
  const aliceInitialTitle = 'Alice 跨端同步任务 v1';
  await invoke('workspace_save', {
    session: aliceBoot.token,
    table: 'tasks',
    record: {
      id: aliceTaskId,
      title: aliceInitialTitle,
      notes: '',
      status: 'todo',
      priority: 'medium',
      due_date: today,
      due_time: null,
      project_id: null,
      stage_id: null,
      archived_at: null,
      created_at: stamp,
      updated_at: stamp,
    },
  });
  const beforeConsent = await invoke('cloud_sync_upload', { session: aliceBoot.token });
  assert.equal(beforeConsent.phase, 'disabled');
  await button('设置').click();
  const syncSwitch = page.getByRole('switch', { name: '云端同步' });
  assert.equal(await syncSwitch.getAttribute('aria-checked'), 'false');
  await syncSwitch.click();
  assert.equal(
    (
      await pg.query(
        'SELECT owner_id FROM public.workbench_workspace_snapshots WHERE owner_id=$1',
        [aliceUid],
      )
    ).rows.length,
    0,
  );
  await button('开启自动同步').click();
  await page.getByText(/最近同步.*自动同步/).waitFor();
  assert.equal(await button('立即同步').count(), 0);

  await button('导入示例').click();
  await button('备份并导入示例').click();
  await button('撤回示例').waitFor();
  await page.getByText('正在使用示例，自动同步已暂停。').waitFor();
  const sampleState = await invoke('cloud_sync_upload', { session: aliceBoot.token });
  assert.equal(sampleState.phase, 'sample');
  await button('撤回示例').click();
  await button('恢复原工作台').click();
  await button('导入示例').waitFor();
  const restoredTasks = await invoke('workspace_read', {
    session: aliceBoot.token,
    operation: 'tasks',
    values: [],
  });
  assert.equal(restoredTasks[0].title, aliceInitialTitle);

  await iphone.getByLabel('邮箱地址', { exact: true }).fill(aliceEmail);
  await iphone.getByLabel('密码', { exact: true }).fill(alicePassword);
  await iphone.getByRole('button', { name: '登录', exact: true }).click();
  await iphone.getByRole('heading', { name: 'AliceCloud' }).waitFor();
  const mobileTab = (name) =>
    iphone.getByRole('navigation', { name: '主要导航' }).getByRole('link', { name, exact: true });
  await iphone.getByRole('link', { name: '我的', exact: true }).click();
  await mobileTab('工作台').click();
  await iphone.getByText(aliceInitialTitle, { exact: true }).first().waitFor();
  assert.equal(await iphone.getByText(jcAddedTitle, { exact: true }).count(), 0);

  const avatarFixture = makeValidPng();
  const uploadedAvatar = await invoke('auth_avatar', {
    session: aliceBoot.token,
    data: avatarFixture.toString('base64'),
  });
  assert.match(uploadedAvatar.avatar, /^data:image\/png;base64,/);
  await iphone.goto(`${mobileOrigin}/#/me/profile`);
  await iphone.locator('.me-profile-hero img[src^="data:image/"]').waitFor();
  await iphone.getByRole('button', { name: '头像', exact: true }).click();
  await iphone.getByLabel('选择图片').setInputFiles({
    name: 'avatar.png',
    mimeType: 'image/png',
    buffer: avatarFixture,
  });
  await iphone.getByRole('button', { name: '保存头像' }).click();
  await iphone.getByText('头像已更新。').waitFor();
  await iphone.getByRole('button', { name: '头像', exact: true }).click();
  await iphone.getByRole('button', { name: '恢复默认头像' }).click();
  await iphone.getByText('已恢复默认头像。').waitFor();
  await invoke('auth_refresh_avatar', { session: aliceBoot.token });
  assert.equal((await invoke('auth_bootstrap')).login.profile.avatar, null);
  assert.equal(
    (
      await pg.query(
        'SELECT count(*)::int AS total FROM public.workbench_profile_avatars WHERE owner_id=$1',
        [jcCloudUid],
      )
    ).rows[0].total,
    0,
  );
  await iphone.getByRole('link', { name: '我的', exact: true }).click();
  await mobileTab('工作台').click();

  // Edit task on Windows -> upload -> switch tabs on iPhone -> immediately sees updated task!
  const aliceEditedTitle = 'Alice Windows 编辑后切页刷新任务 v2';
  await invoke('workspace_save', {
    session: aliceBoot.token,
    table: 'tasks',
    record: {
      id: aliceTaskId,
      title: aliceEditedTitle,
      notes: '',
      status: 'todo',
      priority: 'medium',
      due_date: today,
      due_time: null,
      project_id: null,
      stage_id: null,
      archived_at: null,
      created_at: stamp,
      updated_at: new Date().toISOString(),
    },
  });
  await invoke('cloud_sync_upload', { session: aliceBoot.token });
  const aliceExpectedRevision = (
    await pg.query(
      'SELECT revision FROM public.workbench_workspace_snapshots WHERE owner_id = $1::uuid',
      [aliceUid],
    )
  ).rows[0].revision;
  assert(aliceExpectedRevision >= 2);
  await mobileTab('日程').click();
  await iphone.getByRole('heading', { name: '日程', level: 1 }).waitFor();
  await mobileTab('工作台').click();
  await iphone.getByText(aliceEditedTitle, { exact: true }).first().waitFor();

  // =========================================================================
  // PHASE 4: Single account_name rename preserves UID & data on both ends
  // =========================================================================
  await button('个人资料').click();
  await page.getByRole('heading', { name: '账户信息' }).waitFor();
  assert.equal(await page.getByText('账户恢复码').count(), 0);
  assert.equal(await page.getByText('显示名称').count(), 0);
  assert.equal(await page.getByText('关联云端账户').count(), 0);

  await page.getByRole('button', { name: /^账户名称 / }).click();
  const renameDialog = page.getByRole('dialog', { name: '修改账户名称' });
  await renameDialog.getByLabel('账户名称', { exact: true }).fill('AliceUnified');
  await renameDialog.getByRole('button', { name: '保存资料' }).click();
  await renameDialog.waitFor({ state: 'hidden' });
  await page.locator('.sidebar-account-name').filter({ hasText: 'AliceUnified' }).waitFor();
  assert.equal((await invoke('auth_bootstrap')).login.profile.uid, aliceUid);

  await iphone.goto(`${mobileOrigin}/#/me/profile`);
  await iphone.reload();
  await iphone.getByRole('heading', { name: 'AliceUnified' }).waitFor();
  assert(await iphone.locator('.me-cloud-uid').getByText(aliceUid, { exact: true }).isVisible());

  // =========================================================================
  // PHASE 5: Remembered offline restart + Email OTP password reset revokes old Windows session!
  // =========================================================================
  await stopDesktop();
  blockTauriRequests = true;
  await startDesktop(mainDataDir, { offline: true });
  await waitForDashboard();
  const offlineSession = (await invoke('auth_bootstrap')).login;
  assert.equal(offlineSession.profile.uid, aliceUid);
  assert.equal(
    (
      await invoke('workspace_read', {
        session: offlineSession.token,
        operation: 'tasks',
        values: [],
      })
    )[0].title,
    aliceEditedTitle,
  );

  // On iPhone (online), reset/change Alice's password via Email OTP -> revokes other devices!
  const aliceResetPassword = `AliceReset-${randomUUID()}`;
  await iphone.getByRole('button', { name: /修改密码.*邮箱验证/ }).click();
  const mobileSheet = iphone.getByRole('dialog');
  await mobileSheet.getByRole('button', { name: '发送验证码' }).click();
  await mobileSheet.getByLabel('邮箱验证码').fill('778899');
  await mobileSheet.getByLabel('新密码', { exact: true }).fill(aliceResetPassword);
  await mobileSheet.getByLabel('确认密码', { exact: true }).fill(aliceResetPassword);
  await mobileSheet.getByRole('button', { name: '保存新密码' }).click();
  await mobileSheet.waitFor({ state: 'hidden' });

  // Direct API call with recovery OTP JWT against real PGlite RLS MUST also be rejected!
  assert(lastRecoveryOtpJwt.length > 20);
  const recoveryPublishAttempt = await fetch(
    `${supabaseOrigin}/rest/v1/rpc/workbench_publish_workspace`,
    {
      method: 'POST',
      headers: {
        apikey: TEST_PUBLISHABLE_KEY,
        Authorization: `Bearer ${lastRecoveryOtpJwt}`,
        'Content-Type': 'application/json',
        'x-test-bypass-offline': '1',
      },
      body: JSON.stringify({
        source_id: aliceUid,
        base_revision: 2,
        submission_id: randomUUID(),
        document: { projects: [], stages: [], tasks: [], schedules: [], events: [] },
      }),
    },
  );
  assert.equal(recoveryPublishAttempt.status, 403);

  // Reconnect Windows to network -> session revalidation kicks old device back to Welcome login!
  blockTauriRequests = false;
  await page.context().setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await button('登录').waitFor({ timeout: 20000 });
  await welcome()
    .getByText(/登录状态已失效/)
    .waitFor();
  assert.equal(await dashboard().count(), 0);

  // Old password rejected, new password succeeds and preserves local SQLite data!
  await button('登录').click();
  await welcome().getByLabel('邮箱', { exact: true }).fill(aliceEmail);
  await welcome().getByLabel('密码', { exact: true }).fill(alicePassword);
  await button('登录工作台').click();
  await welcome().getByRole('alert').getByText('邮箱或密码不正确').waitFor();

  await welcome().getByLabel('密码', { exact: true }).fill(aliceResetPassword);
  await button('登录工作台').click();
  await waitForDashboard();
  const reloggedAlice = (await invoke('auth_bootstrap')).login;
  assert.equal(
    (
      await invoke('workspace_read', {
        session: reloggedAlice.token,
        operation: 'tasks',
        values: [],
      })
    )[0].title,
    aliceEditedTitle,
  );
  await desktopLogout();

  // =========================================================================
  // PHASE 6: Second New Account Isolation
  // =========================================================================
  const bobEmail = 'bob@example.test';
  const bobPassword = `BobPass-${randomUUID()}`;
  await button('注册账户').click();
  await welcome().getByLabel('邮箱', { exact: true }).fill(bobEmail);
  await button('发送验证码').click();
  await welcome().getByLabel('邮箱验证码', { exact: true }).fill('112233');
  await button('验证邮箱').click();
  await welcome().getByLabel('账户名称', { exact: true }).fill('BobIsolated');
  await button('下一步').click();
  await welcome().getByLabel('密码', { exact: true }).fill(bobPassword);
  await welcome().getByLabel('确认密码', { exact: true }).fill(bobPassword);
  await button('完成注册').click();
  await waitForDashboard();
  const bobBoot = (await invoke('auth_bootstrap')).login;
  assert.notEqual(bobBoot.profile.uid, aliceUid);
  assert.notEqual(bobBoot.profile.uid, jcLocalUid);
  assert.equal(
    (await invoke('workspace_read', { session: bobBoot.token, operation: 'tasks', values: [] }))
      .length,
    0,
  );
  assert.equal(
    (await call('workspace_read_backup', { session: bobBoot.token, path: legacyJson })).ok,
    false,
  );
  await stopDesktop();

  // =========================================================================
  // PHASE 7: Switching to a New Computer — Empty Local DB Must NOT Overwrite Cloud Snapshot!
  // =========================================================================
  await startDesktop(secondPcDataDir);
  await button('登录').click();
  await welcome().getByLabel('邮箱', { exact: true }).fill(aliceEmail);
  await welcome().getByLabel('密码', { exact: true }).fill(aliceResetPassword);
  await button('登录工作台').click();
  await waitForDashboard();

  const secondPcAlice = (await invoke('auth_bootstrap')).login;
  assert.equal(secondPcAlice.profile.uid, aliceUid);
  assert.equal(
    (await invoke('cloud_sync_status', { session: secondPcAlice.token })).enabled,
    false,
  );
  await button('设置').click();
  await page.getByRole('switch', { name: '云端同步' }).click();
  await button('开启自动同步').click();
  await page.getByText(/最近同步.*自动同步/).waitFor();
  await button('总览').click();
  await page.getByText(aliceEditedTitle, { exact: true }).first().waitFor();
  const downloadedTasks = await invoke('workspace_read', {
    session: secondPcAlice.token,
    operation: 'tasks',
    values: [],
  });
  assert.equal(downloadedTasks[0].title, aliceEditedTitle);
  assert.equal(
    (await invoke('cloud_sync_upload', { session: secondPcAlice.token })).phase,
    'ready',
  );

  // Verify cloud snapshot in PGlite is completely untouched at aliceExpectedRevision with Alice's task!
  const preservedAliceSnap = (
    await pg.query(
      'SELECT revision, workspace FROM public.workbench_workspace_snapshots WHERE owner_id = $1::uuid',
      [aliceUid],
    )
  ).rows[0];
  assert.equal(preservedAliceSnap.revision, aliceExpectedRevision);
  assert.equal(preservedAliceSnap.workspace.tasks[0].title, aliceEditedTitle);

  assert.deepEqual(pageIssues, []);
  console.log(
    'PASS Windows Tauri + iPhone WebKit + Real PGlite E2E: email OTP signup, duplicate/rate-limit/expiry, mid-close resume, OTP/recovery API rejection, cross-end login & tab-switch sync, offline remembered session, password reset session revocation, single-name rename, 2-account isolation, JouCristian lossless takeover (rev 2->3), empty-workspace hydration, reversible sample mode and cross-device avatars.',
  );
} finally {
  await stopDesktop().catch(() => {});
  if (child?.exitCode === null) child.kill();
  await mobileBrowser?.close().catch(() => {});
  supabaseServer.closeAllConnections();
  mobileServer.closeAllConnections();
  await Promise.all([
    new Promise((done) => supabaseServer.close(done)),
    new Promise((done) => mobileServer.close(done)),
  ]);
  await pg.close();
  if (sandbox.startsWith(tempBase)) {
    await rm(sandbox, { recursive: true, force: true }).catch(() => {});
  }
}
