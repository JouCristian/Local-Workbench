import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { chromium, devices, webkit } from 'playwright';
import { build, preview } from 'vite';
import { checkWorkspaceAssistant } from './assistant-workspace-smoke.mjs';

const project = 'https://workbench-fixture.supabase.co';
process.env.VITE_SUPABASE_URL = project;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_fixture_only';
process.env.VITE_WORKBENCH_TURNSTILE_SITE_KEY = '1x00000000000000000000AA';
process.env.VITE_WORKBENCH_ACCOUNT_DELETION = '1';

const useWebKit = process.argv.includes('--webkit');
const temp = await realpath(tmpdir());
const buildDir = await mkdtemp(join(temp, 'workbench-cloud-fixture-'));
let server, browser;

const basePassword = `Pass-${randomUUID()}`;
const alice = {
  id: randomUUID(),
  email: 'fixture-a@example.test',
  name: 'FixtureAlice',
  password: basePassword,
  confirmed: true,
};
const bob = {
  id: randomUUID(),
  email: 'fixture-b@example.test',
  name: 'FixtureBob',
  password: basePassword,
  confirmed: true,
};
const unverified = {
  id: randomUUID(),
  email: 'fixture-unverified@example.test',
  name: 'FixturePending',
  password: basePassword,
  confirmed: false,
};

const users = new Map([
  [alice.email, alice],
  [bob.email, bob],
  [unverified.email, unverified],
]);
const usersById = new Map([
  [alice.id, alice],
  [bob.id, bob],
  [unverified.id, unverified],
]);
const profiles = new Map(
  [alice, bob].map((user) => [
    user.id,
    {
      id: user.id,
      account_name: user.name,
      display_name: user.name,
      avatar_url: user === alice ? `${project}/storage/v1/object/public/fixture/avatar.png` : null,
    },
  ]),
);

const otpCodes = new Map(); // key `${type}:${email}` -> { code, expired }
const avatars = new Map();
let avatarWriteGate;
let avatarWriteFails = false;
const sessions = new Map(); // sessionId -> { id, userId, amr, revoked }
const accessTokens = new Map(); // accessToken -> sessionId
const refreshTokens = new Map(); // refreshToken -> sessionId

const json64 = (json) => Buffer.from(JSON.stringify(json)).toString('base64url');

function authUser(user) {
  return {
    id: user.id,
    email: user.email,
    email_confirmed_at: user.confirmed ? '2026-12-01T00:00:00Z' : null,
    aud: 'authenticated',
    app_metadata: {},
    user_metadata: {},
  };
}

function mintTokensForSession(sess) {
  const user = usersById.get(sess.userId);
  const access_token = `${json64({ alg: 'HS256' })}.${json64({
    sub: user.id,
    role: 'authenticated',
    session_id: sess.id,
    amr: sess.amr.map((method) => ({ method, timestamp: Math.floor(Date.now() / 1000) })),
    exp: Math.floor(Date.now() / 1000) + 3600,
    jti: randomUUID(),
  })}.fixture`;
  const refresh_token = randomUUID();
  accessTokens.set(access_token, sess.id);
  refreshTokens.set(refresh_token, sess.id);
  return {
    access_token,
    refresh_token,
    expires_in: 3600,
    token_type: 'bearer',
    user: authUser(user),
  };
}

function createSession(user, amr = ['password']) {
  const sess = { id: randomUUID(), userId: user.id, amr, revoked: false };
  sessions.set(sess.id, sess);
  return mintTokensForSession(sess);
}

function isPasswordSession(sess) {
  return (
    Boolean(sess && !sess.revoked) &&
    sess.amr.includes('password') &&
    !sess.amr.some((m) => ['otp', 'recovery', 'invite', 'magiclink'].includes(m))
  );
}

let refreshed = 0;
let cloudUnavailable = false;
let forceRateLimitNextSend = false;
let workspaceRevision = 1;
let workspaceTitle = 'Windows 同步任务';
const mobileWorkspaces = new Map();
let conflictOnPublish = false;
let loseNextPublishReceipt = false;
let hidePublishReceipt = false;
let lastIssuedSignupOtpToken = '';
let lastIssuedRecoveryOtpToken = '';
const usedChallengeTokens = new Set();
let solveChallenge = true;
let interactiveChallenge = false;
let challengeErrorCode = '';
let challengeScriptFailures = 0;

let directRejections = 0;
let bridgeRejection = '';
const challengeAttempts = [];

async function installChallengeFixture(context) {
  await context.exposeBinding('workbenchCaptchaFixture', ({ page, frame }, details) => {
    const direct = frame === page.mainFrame();
    challengeAttempts.push({ direct, ...details });
    let code = challengeErrorCode || (direct ? '' : bridgeRejection);
    if (direct && directRejections > 0) {
      directRejections--;
      code = '300010';
    }
    return { code, solve: solveChallenge, interactive: interactiveChallenge };
  });
  await context.route(
    'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
    (route) => {
      if (challengeScriptFailures > 0) {
        challengeScriptFailures--;
        return route.abort();
      }
      return route.fulfill({
        contentType: 'application/javascript',
        body: `const widgets = new Map();
        const attempt = (id, phase) => {
          const { container, options } = widgets.get(id);
          void window.workbenchCaptchaFixture({
            phase,
            appearance: options.appearance,
            visible: container.closest('dialog')?.matches(':modal') ?? false,
          }).then(({ interactive, code, solve }) => {
            if (!widgets.has(id)) return;
            if (interactive) {
              if (options.appearance !== 'interaction-only') throw new Error('expected interaction-only mode');
              options['before-interactive-callback']();
            } else if (code) {
              options['error-callback'](code);
            } else if (solve) {
              options.callback('fixture-challenge-' + crypto.randomUUID());
            }
          });
        };
        window.turnstile = {
          render(container, options) {
            const id = crypto.randomUUID();
            widgets.set(id, { container, options });
            attempt(id, 'render');
            return id;
          },
          reset(id) { attempt(id, 'reset'); },
          remove(id) { widgets.delete(id); },
        };`,
      });
    },
  );
}

const occurrence = new Date();
const localDay = `${occurrence.getFullYear()}-${String(occurrence.getMonth() + 1).padStart(2, '0')}-${String(occurrence.getDate()).padStart(2, '0')}`;
const taskId = randomUUID();
const scheduleId = randomUUID();
const timestamp = occurrence.toISOString();

try {
  await build({ build: { outDir: buildDir, emptyOutDir: false } });
  server = await preview({
    build: { outDir: buildDir },
    preview: { host: '127.0.0.1', port: 0 },
  });
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = useWebKit ? await webkit.launch() : await chromium.launch({ channel: 'msedge' });

  async function routeAuth(route) {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-headers': '*',
      'access-control-allow-methods': '*',
    };
    const send = (json, status = 200) => route.fulfill({ status, headers, json });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (cloudUnavailable)
      return send({ error_code: 'unexpected_failure', msg: 'fixture offline' }, 503);

    const challengeRequired =
      ['/auth/v1/signup', '/auth/v1/resend', '/auth/v1/recover'].includes(url.pathname) ||
      (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password');
    if (method === 'POST' && challengeRequired) {
      const token = request.postDataJSON().gotrue_meta_security?.captcha_token;
      if (
        typeof token !== 'string' ||
        !token.startsWith('fixture-challenge-') ||
        usedChallengeTokens.has(token)
      ) {
        return send({ error_code: 'captcha_failed' }, 400);
      }
      usedChallengeTokens.add(token);
    }

    const bearer = request.headers().authorization?.replace(/^Bearer /, '');
    const sessionId = bearer ? accessTokens.get(bearer) : undefined;
    const sess = sessionId ? sessions.get(sessionId) : undefined;
    const activeSession = sess && !sess.revoked ? sess : undefined;
    const user = activeSession ? usersById.get(activeSession.userId) : undefined;

    switch (url.pathname) {
      case '/functions/v1/workbench-delete-account': {
        const body = request.postDataJSON();
        if (!user || !isPasswordSession(activeSession) || user.id !== body.expectedUid) {
          return send({ code: 'password_reauthentication_required' }, 403);
        }
        assert.equal(body.confirm, 'delete-cloud-account');
        users.delete(user.email);
        usersById.delete(user.id);
        profiles.delete(user.id);
        for (const session of sessions.values())
          if (session.userId === user.id) session.revoked = true;
        return route.fulfill({ status: 204, headers });
      }
      case '/auth/v1/signup': {
        if (forceRateLimitNextSend) {
          forceRateLimitNextSend = false;
          return send({ error_code: 'over_email_send_rate_limit' }, 429);
        }
        const body = request.postDataJSON();
        const email = String(body.email ?? '').toLowerCase();
        if (email === 'outside-allowlist@example.test') {
          return send({ error_code: 'hook_error', msg: 'workbench_signup_restricted' }, 403);
        }
        const existing = users.get(email);
        if (existing?.confirmed) {
          // Simulate GoTrue obfuscated duplicate signup response (empty identities array).
          return send({
            id: randomUUID(),
            email,
            identities: [],
            session: null,
          });
        }
        const pendingUser = existing ?? {
          id: randomUUID(),
          email,
          name: '',
          password: String(body.password ?? ''),
          confirmed: false,
        };
        users.set(email, pendingUser);
        usersById.set(pendingUser.id, pendingUser);
        otpCodes.set(`signup:${email}`, { code: '246810', expired: false });
        return send({
          id: pendingUser.id,
          email,
          identities: [{ id: pendingUser.id, provider: 'email' }],
          session: null,
        });
      }
      case '/auth/v1/resend': {
        if (forceRateLimitNextSend) {
          forceRateLimitNextSend = false;
          return send({ error_code: 'over_email_send_rate_limit' }, 429);
        }
        const body = request.postDataJSON();
        const email = String(body.email ?? '').toLowerCase();
        otpCodes.set(`signup:${email}`, { code: '135790', expired: false });
        return send({});
      }
      case '/auth/v1/recover': {
        if (forceRateLimitNextSend) {
          forceRateLimitNextSend = false;
          return send({ error_code: 'over_email_send_rate_limit' }, 429);
        }
        const body = request.postDataJSON();
        const email = String(body.email ?? '').toLowerCase();
        if (users.get(email)?.confirmed) {
          otpCodes.set(`recovery:${email}`, { code: '654321', expired: false });
        }
        return send({});
      }
      case '/auth/v1/verify': {
        const body = request.postDataJSON();
        const email = String(body.email ?? '').toLowerCase();
        const type = String(body.type ?? '');
        const entry = otpCodes.get(`${type}:${email}`);
        const target = users.get(email);
        if (!entry || !target || entry.expired || entry.code !== body.token) {
          return send({ error_code: 'otp_expired' }, 400);
        }
        otpCodes.delete(`${type}:${email}`);
        target.confirmed = true;
        const issued = createSession(target, [type === 'recovery' ? 'recovery' : 'otp']);
        if (type === 'recovery') lastIssuedRecoveryOtpToken = issued.access_token;
        else lastIssuedSignupOtpToken = issued.access_token;
        return send(issued);
      }
      case '/auth/v1/token': {
        const body = request.postDataJSON();
        if (url.searchParams.get('grant_type') === 'refresh_token') {
          const refSessId = refreshTokens.get(body.refresh_token);
          const refSess = refSessId ? sessions.get(refSessId) : undefined;
          if (!refSess || refSess.revoked) {
            return send({ error_code: 'refresh_token_not_found' }, 400);
          }
          refreshTokens.delete(body.refresh_token);
          refreshed += 1;
          return send(mintTokensForSession(refSess));
        }
        const email = String(body.email ?? '').toLowerCase();
        const signingIn = users.get(email);
        if (!signingIn || body.password !== signingIn.password) {
          return send({ error_code: 'invalid_credentials' }, 400);
        }
        if (!signingIn.confirmed) {
          return send({ error_code: 'email_not_confirmed' }, 400);
        }
        return send(createSession(signingIn, ['password']));
      }
      case '/auth/v1/user': {
        if (!user) return send({ error_code: 'session_not_found' }, 401);
        if (method === 'PUT') {
          const body = request.postDataJSON();
          if (body.password === user.password) {
            return send({ error_code: 'same_password' }, 422);
          }
          user.password = body.password;
        }
        return send(authUser(user));
      }
      case '/auth/v1/logout': {
        const scope = url.searchParams.get('scope') ?? 'global';
        if (activeSession) {
          if (scope === 'others') {
            for (const candidate of sessions.values()) {
              if (candidate.userId === activeSession.userId && candidate.id !== activeSession.id) {
                candidate.revoked = true;
              }
            }
          } else if (scope === 'local') {
            activeSession.revoked = true;
          } else {
            for (const candidate of sessions.values()) {
              if (candidate.userId === activeSession.userId) candidate.revoked = true;
            }
          }
        }
        return route.fulfill({ status: 204, headers });
      }
      case '/rest/v1/rpc/workbench_check_account_name': {
        if (!user || !user.confirmed) return send({ code: '42501' }, 403);
        const body = request.postDataJSON();
        const normalized = String(body.candidate ?? '')
          .trim()
          .normalize('NFKC');
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/.test(normalized)) {
          return send({ code: '23514' }, 400);
        }
        const key = normalized.toLowerCase();
        if (
          [
            'admin',
            'administrator',
            'root',
            'support',
            'system',
            'workbench',
            'localworkbench',
            'joucristian',
          ].includes(key)
        ) {
          return send({ code: '23514' }, 400);
        }
        for (const existing of profiles.values()) {
          if (existing.account_name.toLowerCase() === key && existing.id !== user.id) {
            return send({ code: '23505' }, 409);
          }
        }
        return send(normalized);
      }
      case '/rest/v1/workbench_reminder_marks':
      case '/rest/v1/workbench_push_devices':
        return send([]);
      case '/rest/v1/workbench_workspace_snapshots': {
        assert.equal(method, 'GET', 'workspace writes must go through the versioned RPC');
        if (!user || !isPasswordSession(activeSession)) {
          return send([], 200);
        }
        assert.equal(url.searchParams.get('owner_id'), `eq.${user.id}`);
        if (user.id === bob.id && hidePublishReceipt && url.searchParams.get('select')?.includes('write_id')) {
          return route.abort('failed');
        }
        if (mobileWorkspaces.has(user.id)) return send([mobileWorkspaces.get(user.id)]);
        return send(
          user === alice
            ? [
                {
                  revision: workspaceRevision,
                  synced_at: timestamp,
                  workspace: {
                    projects: [],
                    stages: [],
                    events: [],
                    tasks: [
                      {
                        id: taskId,
                        title: workspaceTitle,
                        notes: '',
                        status: 'todo',
                        priority: 'medium',
                        project_id: null,
                        stage_id: null,
                        due_date: localDay,
                        due_time: null,
                        created_at: timestamp,
                        updated_at: timestamp,
                      },
                    ],
                    schedules: [
                      {
                        id: scheduleId,
                        title: `${workspaceTitle}日程`,
                        notes: '',
                        date: localDay,
                        period: 'anytime',
                        task_id: taskId,
                        completed_at: null,
                        start_time: null,
                        end_time: null,
                        created_at: timestamp,
                        updated_at: timestamp,
                      },
                    ],
                  },
                },
              ]
            : [],
        );
      }
      case '/rest/v1/rpc/workbench_workspace_identity':
        if (!user || !isPasswordSession(activeSession)) return send({ code: '42501' }, 403);
        return send({
          cloud_user_id: user.id,
          local_user_id: user.id,
          account_name: user.name,
          legacy_approved: false,
        });
      case '/rest/v1/rpc/workbench_publish_workspace': {
        if (!user || !isPasswordSession(activeSession)) return send({ code: '42501' }, 403);
        const { source_id, base_revision, submission_id, document } = request.postDataJSON();
        assert.equal(source_id, user.id);
        assert.equal(user.id, bob.id);
        const current = mobileWorkspaces.get(user.id);
        if (current?.write_id === submission_id) {
          assert.deepEqual(current.workspace, document);
          if (hidePublishReceipt) return route.abort('failed');
          return send({ revision: current.revision, write_id: current.write_id, synced_at: current.synced_at });
        }
        if (conflictOnPublish || base_revision !== (current?.revision ?? 0))
          return send({ code: '40001' }, 409);
        const receipt = {
          revision: base_revision + 1,
          write_id: submission_id,
          synced_at: new Date().toISOString(),
        };
        mobileWorkspaces.set(user.id, { ...receipt, workspace: document });
        if (loseNextPublishReceipt) {
          loseNextPublishReceipt = false;
          hidePublishReceipt = true;
          return route.abort('failed');
        }
        return send(receipt);
      }
      case '/rest/v1/workbench_profiles': {
        if (!user || !isPasswordSession(activeSession)) {
          return method === 'GET' ? send([]) : send({ code: '42501' }, 403);
        }
        if (method === 'POST') {
          const profile = request.postDataJSON();
          assert.equal(profile.id, user.id);
          const key = profile.account_name.toLowerCase();
          for (const existing of profiles.values()) {
            if (existing.account_name.toLowerCase() === key && existing.id !== user.id) {
              return send({ code: '23505' }, 409);
            }
          }
          const created = {
            id: user.id,
            account_name: profile.account_name,
            display_name: profile.account_name,
            avatar_url: null,
          };
          profiles.set(user.id, created);
          return send(created, 201);
        }
        if (method === 'PATCH') {
          const patch = request.postDataJSON();
          const nextName = String(patch.account_name ?? '')
            .trim()
            .normalize('NFKC');
          const key = nextName.toLowerCase();
          for (const existing of profiles.values()) {
            if (existing.account_name.toLowerCase() === key && existing.id !== user.id) {
              return send({ code: '23505' }, 409);
            }
          }
          const current = profiles.get(user.id);
          const updated = {
            ...current,
            account_name: nextName,
            display_name: nextName,
          };
          profiles.set(user.id, updated);
          return send(updated, 200);
        }
        return send(profiles.has(user.id) ? [profiles.get(user.id)] : []);
      }
      case '/rest/v1/workbench_profile_avatars': {
        if (!user || !isPasswordSession(activeSession)) return send({ code: '42501' }, 403);
        if (method === 'POST') {
          const { owner_id, image } = request.postDataJSON();
          assert.equal(owner_id, user.id);
          await avatarWriteGate;
          if (avatarWriteFails) return send({ code: 'avatar_write_failed' }, 500);
          avatars.set(owner_id, { image, image_etag: randomUUID() });
          return send(null, 201);
        }
        const avatar = avatars.get(user.id);
        return send(avatar ? [avatar] : []);
      }
      case '/storage/v1/object/public/fixture/avatar.png':
        return route.fulfill({
          status: 200,
          headers,
          contentType: 'image/png',
          body: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==',
            'base64',
          ),
        });
      default:
        return send({ error_code: 'not_found' }, 404);
    }
  }

  const context = await browser.newContext(devices[useWebKit ? 'iPhone 14' : 'Pixel 7']);
  await installChallengeFixture(context);
  await context.route(`${project}/**`, routeAuth);

  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const authScreen = (target = page) => target.locator('.auth-screen[data-current]');
  const button = (text) => page.getByRole('button', { name: text, exact: true });
  const authButton = (text, target = page) =>
    authScreen(target).getByRole('button', { name: text, exact: true });
  const field = (text, target = page) => authScreen(target).getByLabel(text, { exact: true });
  const checkConsumedCode = async (email, token, type) => {
    const status = await page.evaluate(
      async ({ url, email, token, type }) =>
        (
          await fetch(`${url}/auth/v1/verify`, {
            method: 'POST',
            headers: { apikey: 'sb_publishable_fixture_only', 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, token, type }),
          })
        ).status,
      { url: project, email, token, type },
    );
    assert.equal(status, 400);
  };
  async function login(email, secret) {
    await field('邮箱地址').fill(email);
    await field('密码').fill(secret);
    await authButton('登录').click();
  }
  async function continueFromWelcome(target = page) {
    const splash = target.locator('.welcome-scene');
    await splash.getByRole('button', { name: '继续' }).click();
    await splash.waitFor({ state: 'detached' });
  }
  async function captureAuth(targetPage, name) {
    const dir = process.env.WORKBENCH_AUTH_QA_DIR;
    if (dir)
      await targetPage.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' });
  }
  async function fillOtp(targetPage, code) {
    const firstBox = field('邮箱验证码', targetPage);
    await firstBox.waitFor();
    await firstBox.fill(code);
  }

  // 1. Standalone login gate (no Tab Bar / workspace nav / bottom arc), smooth keyboard lift, validation & Alice synced workspace
  await page.goto(`${origin}/`);
  const welcome = page.locator('.welcome-scene');
  const wallpaper = page.locator('.welcome-wall');
  await welcome.getByRole('heading', { name: 'WorkBench' }).waitFor();
  assert(await welcome.getByText('欢迎使用您的智能工作台', { exact: true }).isVisible());
  assert.equal(await page.locator('.auth-frame').count(), 0);
  assert.equal(await page.locator('.auth-theme-toggle').count(), 0);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.locator('.auth-entry[data-suspended]').waitFor({ state: 'attached' });
  await wallpaper.evaluate((wall) => {
    if (getComputedStyle(wall, '::before').animationPlayState !== 'paused') {
      throw new Error('the Logo wall must pause in the background');
    }
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(
    await wallpaper.evaluate((wall) => getComputedStyle(wall, '::before').animationTimingFunction),
    'linear',
  );
  await page.waitForFunction(() => document.querySelector('.welcome-polished')?.naturalWidth > 0);
  const entrance = await welcome.evaluate((scene) =>
    ['.welcome-hero', '.welcome-glyph', '.welcome-action'].map((selector) =>
      parseFloat(getComputedStyle(scene.querySelector(selector)).animationDelay),
    ),
  );
  assert(entrance[0] < entrance[1] && entrance[1] === entrance[2]);
  await captureAuth(page, 'welcome');
  await welcome.getByRole('button', { name: '继续' }).click();
  const landing = await page.evaluate(() => {
    const animations = document.getAnimations();
    const flight = animations.find(({ id }) => id === 'welcome-logo-flight');
    const titleExit = animations.find(({ id }) => id === 'welcome-title-exit');
    const actionExit = animations.find(({ id }) => id === 'welcome-action-exit');
    const backgroundExit = animations.find(({ id }) => id === 'welcome-backdrop-exit');
    const destination = document.querySelector('.auth-brand-hero img');
    const name = document.querySelector('.auth-brand-hero .auth-brand-name');
    if (!flight || !destination || !titleExit || !actionExit || !backgroundExit || !name)
      return null;
    const { delay, duration } = flight.effect.getTiming();
    const startsSmoothly = [titleExit, actionExit, flight].every((animation) => {
      const time = animation.currentTime;
      const { delay: starts } = animation.effect.getTiming();
      animation.pause();
      animation.currentTime = starts;
      const y = animation.effect.target.getBoundingClientRect().top;
      animation.currentTime = starts + 16;
      const movement = Math.abs(animation.effect.target.getBoundingClientRect().top - y);
      animation.currentTime = time;
      animation.play();
      return movement < 2;
    });
    const elapsed = flight.currentTime;
    flight.pause();
    flight.currentTime = delay - 1;
    const stillAtOrigin = new DOMMatrixReadOnly(getComputedStyle(flight.effect.target).transform)
      .isIdentity;
    flight.currentTime = delay + duration - 1;
    const target = destination.getBoundingClientRect();
    const moving = flight.effect.target.getBoundingClientRect();
    flight.currentTime = elapsed;
    flight.play();
    return {
      hidden: getComputedStyle(destination).visibility === 'hidden',
      nameHidden:
        getComputedStyle(name).visibility === 'hidden' &&
        !name.getAnimations({ subtree: true }).length,
      startsSmoothly,
      twoStages:
        stillAtOrigin &&
        delay === 760 &&
        duration === 960 &&
        delay === titleExit.effect.getTiming().duration &&
        delay === actionExit.effect.getTiming().duration,
      backgroundFades:
        backgroundExit.effect.getTiming().delay === delay &&
        backgroundExit.effect.getKeyframes().at(-1).opacity === '0',
      aligned: ['x', 'y', 'width', 'height'].every(
        (key) => Math.abs(target[key] - moving[key]) < 1,
      ),
    };
  });
  assert.deepEqual(
    landing,
    {
      hidden: true,
      nameHidden: true,
      aligned: true,
      twoStages: true,
      backgroundFades: true,
      startsSmoothly: true,
    },
    'the single moving Logo must land on the login Logo',
  );
  await welcome.waitFor({ state: 'detached' });
  await page.getByRole('heading', { name: '欢迎回来', exact: true }).waitFor();
  assert.equal(await wallpaper.count(), 0);
  assert.equal(await page.locator('.welcome-backdrop').count(), 0);
  const nameLetters = page.locator('.auth-brand-hero .auth-brand-letter');
  assert.equal(await nameLetters.count(), 14);
  assert(
    await nameLetters.evaluateAll((letters) => {
      const styles = letters.map((letter) => getComputedStyle(letter));
      return styles.every(
        (style, index) =>
          style.animationName === 'auth-fade-up' &&
          (index === 0 ||
            parseFloat(style.animationDelay) > parseFloat(styles[index - 1].animationDelay)),
      );
    }),
    'the name must animate letter by letter only after the Logo arrives',
  );
  assert.equal(
    await page
      .locator('.auth-brand-hero img')
      .evaluate((mark) => getComputedStyle(mark).visibility),
    'visible',
  );
  await page.reload();
  await continueFromWelcome();
  // Take a fresh view of the regular login entrance after finishing the cold-start handoff.
  await button('创建账户').click();
  await button('返回').click();
  await page.locator('.auth-screen-stack[data-transition]').waitFor({ state: 'detached' });
  assert.equal(await welcome.count(), 0);
  assert.equal(await page.locator('.tab-bar').count(), 0);
  assert.equal(await page.locator('.auth-ambient').count(), 0);
  await button('创建账户').waitFor();

  assert.equal(await authScreen().locator('input:focus').count(), 0);
  const loginLayers = await authScreen()
    .locator('[data-login-layer]')
    .evaluateAll((layers) =>
      layers.map((layer) => [
        getComputedStyle(layer).animationName,
        getComputedStyle(layer).animationDelay,
      ]),
    );
  assert.deepEqual(
    loginLayers,
    Array.from({ length: 9 }, (_, index) => ['auth-login-rise', String((index * 55) / 1000) + 's']),
  );
  assert(
    await authScreen()
      .locator('.auth-brand-hero')
      .evaluate((brand) => {
        const image = brand.querySelector('img').getBoundingClientRect();
        const name = brand.querySelector('.auth-brand-name').getBoundingClientRect();
        return (
          name.top >= image.bottom &&
          Math.abs(image.left + image.width / 2 - name.left - name.width / 2) < 1
        );
      }),
    'the brand must be centered and stacked',
  );
  await captureAuth(page, 'login');
  const loginUrl = page.url();
  await button('隐私政策').click();
  const privacySheet = page.getByRole('dialog', { name: '隐私政策' });
  await privacySheet.getByRole('heading', { name: '账户与邮箱' }).waitFor();
  assert.equal(await privacySheet.getByText('email_off', { exact: false }).count(), 0);
  assert.equal(page.url(), loginUrl, 'opening a policy must keep the sign-in page');
  assert.equal(await privacySheet.locator('.auth-legal-document .auth-split-glyph').count(), 0);
  assert.equal(
    await privacySheet
      .locator('.auth-legal-document[data-ready]')
      .evaluate((el) => getComputedStyle(el).animationName),
    'auth-copy-fade',
  );
  assert(
    await privacySheet.locator('.workbench-sheet-content').evaluate((body) => {
      body.scrollTop = 120;
      return body.scrollTop > 0 && body.scrollHeight > body.clientHeight;
    }),
    'the policy must scroll inside the sheet',
  );
  await privacySheet.locator('.workbench-sheet-content').evaluate((body) => {
    body.scrollTop = 0;
  });
  await captureAuth(page, 'privacy');
  await privacySheet.getByRole('button', { name: '关闭文档' }).click();
  assert.equal(
    await privacySheet
      .locator('.workbench-sheet-panel')
      .evaluate((el) => getComputedStyle(el).animationDuration),
    '0.5s',
  );
  assert.equal(
    await privacySheet
      .locator('.workbench-sheet-panel')
      .evaluate((el) => getComputedStyle(el).animationTimingFunction),
    'cubic-bezier(0.25, 0.1, 0.25, 1)',
  );
  await privacySheet.waitFor({ state: 'detached' });
  await button('使用条款').click();
  const termsSheet = page.getByRole('dialog', { name: '使用条款' });
  await termsSheet.getByRole('heading', { name: '账户与验证码' }).waitFor();
  await termsSheet.getByRole('button', { name: '关闭文档' }).click();
  await termsSheet.waitFor({ state: 'detached' });
  assert.equal(page.url(), loginUrl);

  const authStack = page.locator('.auth-screen-stack');
  const systemCurve = 'cubic-bezier(0.25, 0.1, 0.25, 1)';
  for (const [label, direction, slidingLayer] of [
    ['创建账户', 'push', 'auth-enter'],
    ['返回', 'pop', 'auth-leave'],
  ]) {
    await button(label).click();
    assert.equal(await authStack.getAttribute('data-transition'), direction);
    const animations = await page.evaluate(() =>
      document.getAnimations().flatMap(({ id, effect }) => {
        if (!['auth-enter', 'auth-leave', 'auth-step-header'].includes(id)) return [];
        const { duration, easing } = effect.getTiming();
        return [
          { id, duration, easing, frames: effect.getKeyframes().map((frame) => frame.transform) },
        ];
      }),
    );
    assert.deepEqual(animations.map(({ id }) => id).sort(), [
      'auth-enter',
      'auth-leave',
      'auth-step-header',
    ]);
    for (const { id, duration, easing, frames } of animations) {
      assert.equal(duration, 420, `${direction} layers must finish together`);
      // WebKit serializes these control points as the equivalent CSS keyword.
      assert(easing === systemCurve || easing === 'ease');
      if (id === slidingLayer || id === 'auth-step-header') {
        assert.match(frames[direction === 'push' ? 0 : 1], /translate3d\(100%,/);
      }
    }
    await page
      .locator(`.auth-screen-stack[data-transition='${direction}']`)
      .waitFor({ state: 'detached' });
  }

  // Verify protected focus on iOS touch & smooth GPU keyboard glide without padding-top snaps
  await field('邮箱地址').fill('valid@example.test');
  const checkBox = await page.locator('.auth-valid-check').first().boundingBox();
  assert(
    checkBox && Math.abs(checkBox.width - checkBox.height) < 1,
    'valid checkmark must be circular',
  );
  const outlined = page.locator('.auth-valid-check .auth-stroke');
  await outlined.locator('.auth-stroke-tick').waitFor();
  await page.locator('.auth-valid-check .auth-stroke[data-drawn]').waitFor();
  assert(
    await outlined.evaluate(
      (node) =>
        [...node.querySelectorAll('path')].every((path) => !path.style.strokeDasharray) &&
        getComputedStyle(node).animationName === 'none' &&
        getComputedStyle(node).transform === 'none',
    ),
    'the finished outline must stay still without further effects',
  );
  await field('邮箱地址').fill('');

  if (useWebKit) {
    const pwdInput = field('密码');
    await pwdInput.evaluate((input) => {
      Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
      input.addEventListener(
        'focus',
        () => {
          input.dataset.protectedFocus = String(input.style.transform !== '');
        },
        { once: true },
      );
    });
    await pwdInput.tap();
    assert.equal(
      await pwdInput.getAttribute('data-protected-focus'),
      'true',
      'tapping an auth input on iOS must use protected focus to prevent WebKit pan',
    );
    assert.equal(await pwdInput.evaluate((input) => input.style.transform), '');
    await pwdInput.evaluate((input) => {
      input.blur();
      Reflect.deleteProperty(navigator, 'standalone');
    });
  }

  const kbMetrics = await page.evaluate(async () => {
    const frame = document.querySelector('.auth-frame');
    const content = document.querySelector('.auth-content');
    const input = document.querySelector('input[name="password"]');
    const beforePaddingTop = getComputedStyle(content).paddingTop;
    const transitionProp = getComputedStyle(content).transitionProperty;
    input.focus();
    Object.defineProperty(visualViewport, 'height', {
      configurable: true,
      get: () => innerHeight - 320,
    });
    Object.defineProperty(visualViewport, 'offsetTop', {
      configurable: true,
      get: () => 140,
    });
    visualViewport.dispatchEvent(new Event('resize'));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const duringPaddingTop = getComputedStyle(content).paddingTop;
    const duringPad = frame.style.getPropertyValue('--auth-kb-pad');
    const duringVvTop = frame.style.getPropertyValue('--auth-vv-top');
    input.blur();
    delete visualViewport.height;
    delete visualViewport.offsetTop;
    visualViewport.dispatchEvent(new Event('resize'));
    await new Promise((r) => setTimeout(r, 140));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const afterShift = frame.style.getPropertyValue('--auth-kb-shift');
    const afterVvTop = frame.style.getPropertyValue('--auth-vv-top');
    return {
      beforePaddingTop,
      duringPaddingTop,
      duringPad,
      duringVvTop,
      afterShift,
      afterVvTop,
      transitionProp,
    };
  });
  assert.equal(kbMetrics.beforePaddingTop, kbMetrics.duringPaddingTop);
  assert.equal(kbMetrics.duringPad, '320px');
  assert.equal(kbMetrics.duringVvTop, '140px');
  assert.equal(kbMetrics.afterShift, '0px');
  assert.equal(kbMetrics.afterVvTop, '0px');
  assert.match(kbMetrics.transitionProp, /transform/);

  interactiveChallenge = true;
  const beforeLoginCancel = usedChallengeTokens.size;
  await login(alice.email, basePassword);
  const loginCaptcha = page.getByRole('dialog', { name: '人机验证' });
  const loginCaptchaCancel = loginCaptcha.getByRole('button', { name: '取消' });
  await loginCaptcha.getByRole('status').getByText('正在等待 Cloudflare 验证…').waitFor();
  await loginCaptcha.locator('strong:focus').waitFor();
  assert.equal(await loginCaptcha.locator('strong:focus').count(), 1);
  if (!useWebKit) {
    await page.keyboard.press('Tab');
    assert.equal(
      await loginCaptchaCancel.evaluate((button) => button === document.activeElement),
      true,
    );
  }
  await loginCaptchaCancel.click();
  await page.getByRole('alert').getByText('验证已取消。').waitFor();
  assert.equal(usedChallengeTokens.size, beforeLoginCancel);
  interactiveChallenge = false;

  challengeErrorCode = '200500';
  await login(alice.email, basePassword);
  await page
    .getByRole('alert')
    .getByText(/验证组件加载失败.*200500/)
    .waitFor();
  assert.equal(usedChallengeTokens.size, beforeLoginCancel);
  challengeErrorCode = '';

  challengeScriptFailures = 1;
  const loginChallenge = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === '/security-check.html' &&
      url.searchParams.get('appearance') === 'interaction-only'
    );
  });
  await page.evaluate(() => {
    window.__sawAuthChallengeModal = false;
    const observer = new MutationObserver(() => {
      if (document.querySelector('.auth-captcha-dialog:modal')) {
        window.__sawAuthChallengeModal = true;
        observer.disconnect();
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ['open'] });
  });
  await login(alice.email, 'incorrect-fixture-password');
  await loginChallenge;
  await page.getByRole('alert').getByText('邮箱或密码不正确。').waitFor();
  assert.equal(challengeScriptFailures, 0, 'the blocked script must be retried');
  await login(unverified.email, basePassword);
  await page.getByRole('alert').getByText('请先通过邮箱验证码完成验证，再登录。').waitFor();
  assert.equal(await page.evaluate(() => window.__sawAuthChallengeModal), false);

  bridgeRejection = '300010';
  const beforeFallback = challengeAttempts.length;
  const tokensBeforeFallback = usedChallengeTokens.size;
  await login(alice.email, basePassword);
  await page.getByText(workspaceTitle, { exact: true }).first().waitFor();
  bridgeRejection = '';
  assert.deepEqual(challengeAttempts.slice(beforeFallback), [
    { direct: false, phase: 'render', appearance: 'interaction-only', visible: false },
    { direct: true, phase: 'render', appearance: 'always', visible: true },
  ]);
  assert.equal(usedChallengeTokens.size, tokensBeforeFallback + 1);
  assert.equal(await button(`标记完成：${workspaceTitle}`).count(), 0);

  const tab = (name) =>
    page.getByRole('navigation', { name: '主要导航' }).getByRole('link', { name, exact: true });
  const homeAvatar = page.getByRole('link', { name: '打开个人资料' });
  assert.equal(await homeAvatar.locator('img').getAttribute('src'), profiles.get(alice.id).avatar_url);
  const bell=page.getByRole('button',{name:'提醒中心',exact:true});
  await bell.click();
  const reminders=page.getByRole('dialog',{name:'提醒中心',exact:true});
  await reminders.locator('.rem-main').first().waitFor();
  await reminders.locator('.rem-main').first().click();
  await page.locator('dialog[data-kind=agenda-detail]').getByRole('button',{name:'提醒中心',exact:true}).click();
  await reminders.getByRole('button',{name:'关闭详情'}).click();
  await reminders.waitFor({state:'detached'});
  await homeAvatar.click();
  await page.getByRole('heading', { name: '个人资料', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/me/profile?from=today');
  await page.getByRole('link', { name: '工作台', exact: true }).click();
  workspaceRevision++;
  workspaceTitle = 'Windows 已更新任务';
  await tab('日程').click();
  await button('下一条全天事项').click();
  await page.getByRole('button', { name: `${workspaceTitle}日程 日程` }).waitFor();
  await tab('工作台').click();
  await page.getByText(workspaceTitle, { exact: true }).first().waitFor();

  await page.goto(`${origin}/#/me/profile`);
  await page.getByRole('heading', { name: alice.name }).waitFor();
  assert.equal(
    await page.locator('.me-profile-hero img').getAttribute('src'),
    profiles.get(alice.id).avatar_url,
  );
  // Read-only email displayed, single account_name displayed, no separate "显示名称" row
  assert.equal(await page.getByText('显示名称', { exact: true }).count(), 0);
  assert(await page.getByText(alice.email, { exact: true }).isVisible());

  await page.goto(`${origin}/#/assistant`);
  await page.getByRole('textbox', { name: '输入消息' }).fill('测试账户甲的会话');
  await button('发送消息').click();
  await page.getByText('测试账户甲的会话', { exact: true }).waitFor();

  // Token refresh without login-screen flash & offline logout
  await page.goto(`${origin}/#/me/profile`);
  await page.getByRole('heading', { name: alice.name }).waitFor();
  await page.addInitScript(() => {
    window.__sawLoginFlash = false;
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-auth-screen="login"]')) {
        window.__sawLoginFlash = true;
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
    });
  });
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(
      (k) => k.startsWith('workbench:cloud-auth:') && !k.endsWith('code-verifier'),
    );
    const session = JSON.parse(localStorage.getItem(key));
    session.expires_at = 1;
    localStorage.setItem(key, JSON.stringify(session));
  });
  await page.reload();
  await continueFromWelcome();
  await page.getByRole('heading', { name: alice.name }).waitFor();
  assert.equal(await page.evaluate(() => window.__sawLoginFlash), false);
  assert(refreshed > 0);
  cloudUnavailable = true;
  await button('退出云端登录').click();
  await continueFromWelcome();
  await page.getByRole('heading', { name: '欢迎回来', exact: true }).waitFor();
  assert.equal(await page.locator('.tab-bar').count(), 0);
  assert.equal(await page.getByText(alice.name, { exact: true }).count(), 0);
  cloudUnavailable = false;

  // 2. Two-account isolation & Single account_name rename preserving UID
  await login(bob.email, basePassword);
  await page.getByRole('heading', { name: bob.name }).waitFor();
  await page.getByRole('link', { name: '我的', exact: true }).click();
  await tab('工作台').click();
  await page.getByText('等待 Windows 首次同步', { exact: true }).first().waitFor();
  assert.equal(await page.getByText(workspaceTitle, { exact: true }).count(), 0);
  await tab('日程').click();
  await page.getByText('云端空间为空', { exact: true }).waitFor();
  const agendaDialog = (name) => page.getByRole('dialog', { name, exact: true });
  const editorPage = page.locator('.screen[data-current]:has(.schedule-editor-form)');
  async function createAgenda(label) {
    await button('快捷创建').click();
    await agendaDialog('快捷创建').getByRole('button', { name: label, exact: true }).click();
    await agendaDialog('快捷创建').waitFor({ state: 'detached' });
    await page.getByRole('heading', { name: label, exact: true, level: 1 }).waitFor();
    const editor = editorPage;
    const name = editor.getByLabel('名称', { exact: true });
    await name.waitFor();
    await name.focus();
    await name.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
      const style = getComputedStyle(element);
      if (style.outlineStyle !== 'none' || !style.boxShadow.includes('inset'))
        throw new Error('Schedule focus ring must sit inside the form control.');
    });
    await name.blur();
    return editor;
  }
  async function saveAgenda(editor) {
    const viewport = page.viewportSize();
    try {
      await page.setViewportSize({ width: 320, height: viewport.height });
      assert(
        await editor.locator('input, textarea, select').evaluateAll((controls) =>
          controls.every((control) => {
            const field = control.getBoundingClientRect();
            const group = control.closest('.schedule-editor-fields').getBoundingClientRect();
            return (
              field.left >= group.left &&
              field.right <= group.right + 0.5 &&
              field.width > 90 &&
              field.height >= 44
            );
          }),
        ),
      );
    } finally {
      await page.setViewportSize(viewport);
    }
    await editor.getByRole('button', { name: '保存', exact: true }).click();
    await editor.waitFor({ state: 'detached' });
  }
  let editor = await createAgenda('新建项目');
  await editor.getByLabel('名称', { exact: true }).fill('移动端项目');
  await editor.getByRole('button', { name: '添加首个阶段' }).click();
  await editor.getByLabel('阶段名称').fill('第一阶段');
  await saveAgenda(editor);
  const stored = () => mobileWorkspaces.get(bob.id).workspace;
  assert.equal(stored().stages[0].project_id, stored().projects[0].id);
  // Exercise a finite series and two-day schedule in an isolated fixture revision.
  const beforeSeries = structuredClone(stored());
  const following = new Date(localDay+'T12:00:00Z');
  following.setUTCDate(following.getUTCDate()+1);
  const tomorrow=following.toISOString().slice(0,10);
  for(const name of ['晨间复习','晚间练习']){
   editor=await createAgenda('新建任务');
   await editor.getByLabel('名称',{exact:true}).fill(name);
   await editor.getByLabel('重复',{exact:true}).selectOption('day');
   await editor.getByLabel('重复至').fill(tomorrow);
   await saveAgenda(editor);
  }
  assert.equal(stored().tasks.length,4);
  await page.getByRole('tab',{name:'日程清单'}).click();
  assert.equal(await page.locator('.agenda-checklist .agenda-untimed').count(),2);
  const swipeRow=page.locator('.agenda-checklist .wb-swipe').first()
  await swipeRow.evaluate(el=>el.scrollTo({left:el.scrollWidth,behavior:'instant'}))
  await page.waitForFunction(el=>el.scrollLeft>100,await swipeRow.elementHandle())
  await swipeRow.getByRole('button',{name:'完成',exact:true}).click()
  await swipeRow.getByRole('button',{name:'恢复',exact:true}).waitFor()
  assert.equal(stored().tasks.filter(t=>t.status==='done').length,1)
  await swipeRow.evaluate(el=>el.scrollTo({left:el.scrollWidth,behavior:'instant'}))
  await swipeRow.getByRole('button',{name:'恢复',exact:true}).click()
  await swipeRow.getByRole('button',{name:'完成',exact:true}).waitFor()
  assert.equal(stored().tasks.filter(t=>t.status==='done').length,0)
  await page.getByRole('tab',{name:'时间轴'}).click();
  await button('下一条全天事项').click();
  await page.locator('.all-day-line small').filter({hasText:'2 / 2'}).waitFor();
  await button('展开全天事项').click();
  await page.locator('.all-day-more button').waitFor();
  await button('收起全天事项').click();
  editor=await createAgenda('新建日程');
  await editor.getByLabel('名称',{exact:true}).fill('跨夜复习');
  await editor.getByLabel('时段').selectOption('exact');
  await editor.getByLabel('开始时间').fill('23:30');
  await editor.getByLabel('结束时间').fill('01:15');
  await editor.getByLabel('结束日期').fill(tomorrow);
  await saveAgenda(editor);
  assert.equal(stored().schedules.length,2);
  await page.locator('.agenda-entry').filter({hasText:'跨夜复习'}).waitFor();
  editor=await createAgenda('新建日程');
  await editor.getByLabel('名称',{exact:true}).fill('时间冲突测试');
  await editor.getByLabel('时段').selectOption('exact');
  await editor.getByLabel('开始时间').fill('23:40');
  await editor.getByLabel('结束时间').fill('23:55');
  await editor.getByRole('button',{name:'保存',exact:true}).click();
  await editor.getByText(/时间重叠/).waitFor();
  assert.equal(stored().schedules.length,2);
  await editor.getByRole('button',{name:'仍然保存'}).click();
  await editor.waitFor({state:'detached'});
  assert.equal(stored().schedules.length,3);
  await page.locator('.wb-toast').getByRole('button',{name:'撤销',exact:true}).click();
  await page.locator('.wb-toast').filter({hasText:'已撤销'}).waitFor();
  assert.equal(stored().schedules.length,2);
  mobileWorkspaces.get(bob.id).workspace=beforeSeries;
  mobileWorkspaces.get(bob.id).revision++;
  await page.reload();await continueFromWelcome();
  await page.locator('.agenda-page').waitFor();
  editor = await createAgenda('新建任务');
  await editor.getByLabel('名称', { exact: true }).fill('移动端截止任务');
  await editor.getByLabel('项目', { exact: true }).selectOption({ label: '移动端项目' });
  await editor.getByLabel('阶段', { exact: true }).selectOption({ label: '第一阶段' });
  await editor.getByLabel('截止时间').fill('08:30');
  await saveAgenda(editor);
  assert.equal(stored().tasks[0].stage_id, stored().stages[0].id);
  editor = await createAgenda('新建日程');
  const dateField = await editor.locator('label:has(input[name="date"]) .schedule-native-field').boundingBox();
  const periodField = await editor.getByLabel('时段').boundingBox();
  assert(Math.abs(dateField.x - periodField.x) < 1 && Math.abs(dateField.width - periodField.width) < 1);
  await editor.getByLabel('名称', { exact: true }).fill('手机创建工作日程');
  await editor.getByLabel('时段').selectOption('exact');
  await editor.getByLabel('开始时间').fill('08:00');
  await editor.getByLabel('结束时间').fill('07:00');
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await editor
    .getByRole('alert')
    .getByText(/跨日请选择结束日期/)
    .waitFor();
  assert.equal(stored().schedules.length, 0);
  await editor.getByLabel('结束时间').fill('08:10');
  await editor.getByLabel('关联任务').selectOption({ label: '移动端截止任务' });
  conflictOnPublish = true;
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await editor
    .getByRole('alert')
    .getByText(/云端已有新改动/)
    .waitFor();
  assert.equal(await editor.getByLabel('名称', { exact: true }).inputValue(), '手机创建工作日程');
  conflictOnPublish = false;
  await saveAgenda(editor);
  assert.equal(stored().schedules[0].task_id, stored().tasks[0].id);
  const scheduleCard = page.locator('.agenda-entry[data-kind="schedule"]');
  const deadlineCard = page.locator('.agenda-entry[data-kind="deadline"]');
  assert.equal((await scheduleCard.boundingBox()).height, 48);
  assert.notEqual((await scheduleCard.boundingBox()).x, (await deadlineCard.boundingBox()).x);
  // Older snapshots can omit archive metadata on active records.
  delete stored().tasks[0].archived_at;
  delete stored().projects[0].archived_at;
  await page.reload();
  await continueFromWelcome();
  await deadlineCard.waitFor();
  const archive = agendaDialog('归档');
  const collection = agendaDialog('任务与项目');
  await deadlineCard.click();
  const taskDetail = agendaDialog('移动端截止任务');
  await taskDetail.getByRole('button', { name: '归档任务' }).click();
  await taskDetail.locator('button[data-feedback="saving"]').waitFor();
  await taskDetail.locator('button[data-feedback="drawing"] .auth-stroke').waitFor();
  await taskDetail.waitFor({ state: 'hidden' });
  assert(stored().tasks[0].archived_at);
  assert.equal(stored().schedules.length, 1);
  await scheduleCard.waitFor({ state: 'hidden' });
  await button('归档').click();
  await archive.getByRole('button', { name: '移动端截止任务' }).click();
  await taskDetail.getByRole('button', { name: '取消归档' }).click();
  await taskDetail.waitFor({ state: 'hidden' });
  assert.equal(stored().tasks[0].archived_at, null);
  await scheduleCard.waitFor();

  await button('管理任务与项目').click();
  assert.equal(await collection.getByRole('tab', { name: '任务' }).getAttribute('aria-selected'), 'true');
  await collection.getByRole('tab', { name: '项目' }).click();
  await collection.getByRole('button', { name: '移动端项目' }).click();
  const projectDetail = agendaDialog('移动端项目');
  await projectDetail.getByRole('button', { name: '归档项目' }).click();
  await projectDetail.waitFor({ state: 'hidden' });
  assert(stored().projects[0].archived_at);
  assert.equal(stored().stages.length, 1);
  assert.equal(stored().tasks.length, 1);
  await deadlineCard.waitFor({ state: 'hidden' });
  await button('归档').click();
  const archivePanel = archive.locator('.workbench-sheet-panel');
  const archiveHeight = () => archivePanel.evaluate((panel) => panel.offsetHeight);
  const taskPageHeight = await archiveHeight();
  assert(Math.abs(taskPageHeight - await page.evaluate(() => innerHeight * 0.6)) <= 1);
  const pager = archive.locator('.agenda-collection-pager');
  await pager.evaluate((track) => track.scrollTo({ left: track.clientWidth, behavior: 'smooth' }));
  await archive.getByRole('tab', { name: '项目', selected: true }).waitFor();
  await archive.getByRole('tab', { name: '任务' }).click();
  await archive.getByRole('tab', { name: '项目' }).click();
  await archive.getByRole('button', { name: '移动端项目' }).waitFor();
  assert.equal(await archiveHeight(), taskPageHeight);
  await archive.getByRole('button', { name: '移动端项目' }).click();
  await projectDetail.getByRole('button', { name: '取消归档' }).click();
  await projectDetail.waitFor({ state: 'hidden' });
  assert.equal(stored().projects[0].archived_at, null);
  await scheduleCard.waitFor();
  await scheduleCard.click();
  let detail = agendaDialog('手机创建工作日程');
  for (const label of ['跳过此次','恢复日程提醒','取消日程','恢复日程提醒']){
    await detail.getByRole('button',{name:label,exact:true}).click()
    await detail.locator('.rem-options [data-feedback="drawing"]').waitFor()
    await page.waitForFunction(node=>node.getAnimations({subtree:true}).some(a=>a.id==='sheet-resize'),await detail.elementHandle())
    assert.equal(await detail.locator('.resolution-controls .fog-swap').count(),0)
    await detail.evaluate(node=>Promise.all(node.getAnimations({subtree:true}).filter(a=>a.id==='sheet-resize').map(a=>a.finished)))
  }
  await detail.getByRole('button', { name: '标记日程已执行' }).click();
  await detail.getByText('已执行', { exact: true }).waitFor();
  await detail.getByRole('button', { name: '改为未执行' }).waitFor();
  assert.equal(stored().tasks[0].status, 'todo');
  await detail.getByRole('button', { name: '编辑日程' }).click();
  editor = editorPage;
  await editor.getByLabel('时段').selectOption('morning');
  await saveAgenda(editor);
  assert.equal(stored().schedules[0].start_time, null);
  assert.equal(stored().schedules[0].period, 'morning');
  editor = await createAgenda('新建特殊日期');
  await editor.getByLabel('名称', { exact: true }).fill('手机新增休息日');
  await editor.getByLabel('类型').selectOption('rest');
  await saveAgenda(editor);
  assert.equal(stored().events[0].kind, 'rest');
  await deadlineCard.click();
  detail = agendaDialog('移动端截止任务');
  await detail.getByRole('button', { name: '完成任务' }).click();
  await detail.getByText('已完成', { exact: true }).waitFor();
  await detail.getByRole('button', { name: '重新打开任务' }).waitFor();
  await detail.getByRole('button', { name: '删除', exact: true }).click();
  const deleteTask = page.getByRole('alertdialog', { name: /删除这条/ });
  await deleteTask.getByText(/相关日程也会删除/).waitFor();
  assert.equal(stored().tasks.length, 1);
  await deleteTask.getByRole('button', { name: '确认删除', exact: true }).click();
  const shrink = await page.waitForFunction(() => {
    const sheet = document.querySelector('.workbench-sheet[data-kind="agenda-detail"] .workbench-sheet-panel');
    const animation = sheet?.getAnimations().find(({ id }) => id === 'sheet-resize');
    return animation?.effect.getKeyframes().map(({ height }) => parseFloat(height));
  });
  const [expandedHeight, deletedHeight] = await shrink.jsonValue();
  assert(deletedHeight < expandedHeight, 'deletion smoothly shrinks the open detail sheet');
  const returningDelete = detail.locator('[data-deleted][data-feedback="returning"] .me-avatar-action-label');
  await returningDelete.waitFor({ state: 'attached' });
  const deleteColors = await returningDelete.evaluate((label) => {
    const animation = label.getAnimations().find(({ id }) => id === 'save-feedback-label');
    const { delay, duration } = animation.effect.getTiming();
    const progress = animation.currentTime;
    animation.pause();
    const colors = [0, 0.5, 1].map((step) => {
      animation.currentTime = delay + duration * step;
      return getComputedStyle(label).color;
    });
    animation.currentTime = progress;
    animation.play();
    return colors;
  });
  assert.equal(new Set(deleteColors).size, 3, 'deleted label interpolates between red and gray');
  const deletedTask = detail.getByRole('button', { name: '已删除', exact: true });
  await deletedTask.waitFor();
  assert(await deletedTask.isDisabled());
  await detail.getByRole('button', { name: '关闭详情' }).click();
  await detail.waitFor({ state: 'hidden' });
  assert.equal(stored().tasks.length, 0);
  assert.equal(stored().schedules.length, 0);
  assert.equal(stored().events.length, 1);
  const axis = page.locator('.agenda-axis');
  await axis.evaluate((element) => {
    const top = element.getBoundingClientRect().top;
    element.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        clientX: 112,
        clientY: top + 648,
        button: 0,
      }),
    );
  });
  editor = editorPage;
  await editor.getByLabel('开始时间').waitFor();
  assert.equal(await editor.getByLabel('开始时间').inputValue(), '09:00');
  await page.getByRole('link', { name: '返回', exact: true }).click();
  await editor.waitFor({ state: 'detached' });

  await tab('工作台').click();
  await page.locator('.workbench-project-button').filter({ hasText: '移动端项目' }).click();
  await projectDetail.getByRole('button', { name: '编辑阶段', exact: true }).click();
  const stagesPage = page.locator('.screen[data-current] .project-stages-page');
  await stagesPage.getByRole('heading', { name: '第一阶段' }).waitFor();
  await stagesPage.getByRole('button', { name: '新增阶段' }).click();
  await editorPage.getByLabel('名称', { exact: true }).fill('交付阶段');
  await saveAgenda(editorPage);
  await stagesPage.getByRole('button', { name: '编辑阶段：交付阶段' }).click();
  await editorPage.getByLabel('名称', { exact: true }).fill('验收阶段');
  await saveAgenda(editorPage);
  await stagesPage.getByRole('button', { name: '添加任务：验收阶段' }).click();
  await editorPage.getByLabel('名称', { exact: true }).fill('阶段验收任务');
  const verificationStage = stored().stages.find(({ title }) => title === '验收阶段');
  assert.equal(await editorPage.getByLabel('阶段', { exact: true }).inputValue(), verificationStage.id);
  await saveAgenda(editorPage);
  const verificationTask = stored().tasks.find(({ title }) => title === '阶段验收任务');
  assert.equal(verificationTask.stage_id, verificationStage.id);
  await stagesPage.getByRole('button', { name: /阶段验收任务/ }).click();
  const verificationDetail = agendaDialog('阶段验收任务');
  await verificationDetail.getByRole('button', { name: '关联日程', exact: true }).click();
  const plans = page.locator('.screen[data-current] .task-plans');
  await plans.getByRole('button', { name: '新增日程' }).click();
  await plans.getByRole('button', { name: '新增日程' }).click();
  const plansSave = plans.getByRole('button', { name: '保存关联日程', exact: true });
  await plansSave.click();
  await plans.getByRole('alert').getByText('同一任务在同一天、同一时段已有安排。').waitFor();
  assert.equal(stored().schedules.length, 0);
  await plans.getByLabel('时段', { exact: true }).last().selectOption('morning');
  await plansSave.click();
  await plans.waitFor({ state: 'detached' });
  assert.equal(stored().schedules.length, 2);
  assert(stored().schedules.every(({ task_id }) => task_id === verificationTask.id));
  assert.equal(stored().tasks[0].due_date, verificationTask.due_date);
  const desktopSchedule = {
    ...stored().schedules[0], id: randomUUID(), title: 'Windows 独立日程', task_id: null,
    period: 'evening', completed_at: new Date().toISOString(),
  };
  const desktopTask = { ...verificationTask, id: randomUUID(), title: 'Windows 待办', stage_id: null };
  stored().schedules.push(desktopSchedule);
  stored().tasks.push(desktopTask);
  mobileWorkspaces.get(bob.id).revision++;
  await stagesPage.getByRole('button', { name: /阶段验收任务/ }).click();
  await verificationDetail.getByRole('button', { name: '关联日程 · 2 条' }).click();
  await plans.getByLabel('独立日程', { exact: true }).selectOption(desktopSchedule.id);
  await plans.getByRole('button', { name: '添加到任务' }).click();
  await plansSave.click();
  await plans.waitFor({ state: 'detached' });
  const linkedWindowsSchedule = stored().schedules.find(({ id }) => id === desktopSchedule.id);
  assert.equal(linkedWindowsSchedule.task_id, verificationTask.id);
  assert.equal(linkedWindowsSchedule.completed_at, desktopSchedule.completed_at);
  await stagesPage.getByRole('button', { name: /阶段验收任务/ }).click();
  await verificationDetail.getByRole('button', { name: '关联日程 · 3 条' }).click();
  await plans.getByRole('button', { name: '移除安排 2' }).click();
  await plansSave.click();
  await page.getByRole('alertdialog').getByRole('button', { name: '确认删除' }).click();
  await plans.waitFor({ state: 'detached' });
  assert.equal(stored().schedules.length, 2);
  await page.getByRole('link', { name: '工作台', exact: true }).click();
  await page.getByRole('heading', { name: '今天', exact: true }).waitFor();
  await button('查看全部截止任务').click();
  const deadlines = agendaDialog('即将截止');
  await deadlines.getByRole('button', { name: /阶段验收任务/ }).waitFor();
  await deadlines.getByRole('button', { name: /Windows 待办/ }).click();
  await agendaDialog('Windows 待办').getByRole('button', { name: '返回截止列表' }).click();
  await deadlines.getByRole('button', { name: /Windows 待办/ }).waitFor();
  await deadlines.getByRole('button', { name: '关闭详情' }).click();
  await page.goto(`${origin}/#/assistant`);
  await page.getByRole('heading', { name: '今天想安排什么？' }).waitFor();
  assert.equal(await page.getByText('测试账户甲的会话', { exact: true }).count(), 0);
  await checkWorkspaceAssistant(page, {
    snapshot: () => mobileWorkspaces.get(bob.id),
    loseReceipt: () => { loseNextPublishReceipt = true; },
    restoreReceipt: () => { hidePublishReceipt = false; },
    advanceRevision: () => {
      const current = mobileWorkspaces.get(bob.id);
      mobileWorkspaces.set(bob.id, { ...current, revision: current.revision + 1, write_id: randomUUID() });
    },
  });

  await page.goto(`${origin}/#/me/profile`);
  await page.getByRole('button', { name: /账户名称.*FixtureBob/ }).click();
  const nameSheet = page.getByRole('dialog', { name: '修改账户名称' });
  await nameSheet.getByLabel('账户名称').fill('FixtureAlice');
  await nameSheet.getByRole('button', { name: '保存账户名称' }).click();
  await nameSheet.getByRole('alert').getByText('该账户名称已被使用，请更换。').waitFor();
  await nameSheet.getByLabel('账户名称').fill('  ＦixtureBob_2  ');
  await nameSheet.getByRole('button', { name: '保存账户名称' }).click();
  await nameSheet.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: 'FixtureBob_2' }).waitFor();
  assert(await page.locator('.me-cloud-uid').getByText(bob.id, { exact: true }).isVisible());
  const viewportSize = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 720 });
  assert(
    await page.locator('.me-row:has(.me-cloud-uid)').evaluate((row) => {
      const label = row.querySelector('.me-row-label');
      const value = row.querySelector('.me-cloud-uid');
      const bounds = row.getBoundingClientRect();
      const labelBox = label.getBoundingClientRect();
      const valueBox = value.getBoundingClientRect();
      return (
        labelBox.height <= parseFloat(getComputedStyle(label).lineHeight) + 1 &&
        valueBox.top >= labelBox.bottom &&
        Math.abs(labelBox.left - valueBox.left) < 1 &&
        valueBox.right < bounds.right
      );
    }),
    'the complete UID wraps beneath a single-line label inside a narrow profile row',
  );
  await captureAuth(page, 'profile-narrow');
  await page.setViewportSize(viewportSize);

  const avatarSheet = page.getByRole('dialog', { name: '更换头像' });
  await button('头像').click();
  assert.equal(await avatarSheet.getByText('演示数据', { exact: true }).count(), 0);
  assert.equal(await avatarSheet.locator('input[type="file"]').isVisible(), false);
  const camera = avatarSheet.getByRole('button', { name: '选择头像图片' });
  const changeAvatar = avatarSheet.getByRole('button', { name: '更换头像', exact: true });
  const saveAvatar = avatarSheet.getByRole('button', { name: '保存头像' });
  const closeAvatar = avatarSheet.getByRole('button', { name: '关闭详情' });
  assert(await changeAvatar.isEnabled());
  assert.equal(await saveAvatar.count(), 0);
  await captureAuth(page, 'avatar-picker');
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    const context = canvas.getContext('2d');
    context.fillStyle = '#0a84ff';
    context.fillRect(0, 0, 16, 16);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const [cameraChooser] = await Promise.all([page.waitForEvent('filechooser'), camera.click()]);
  await cameraChooser.setFiles([]);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), changeAvatar.click()]);
  await chooser.setFiles({
    name: 'fixture.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  });
  await avatarSheet.locator('.me-avatar img[src^="data:image/png"]').waitFor();
  assert.equal(avatars.has(bob.id), false, 'selecting a photo only updates its preview');
  avatarWriteFails = true;
  await saveAvatar.click();
  await avatarSheet
    .getByRole('alert')
    .getByText(/云端未能保存头像/)
    .waitFor();
  assert(await saveAvatar.isEnabled());
  assert(await closeAvatar.isEnabled());
  assert.equal(avatars.has(bob.id), false);
  avatarWriteFails = false;

  const cameraPaint = () =>
    camera.evaluate((element) => {
      const { opacity, color, backgroundColor, borderColor } = getComputedStyle(element);
      return { opacity, color, backgroundColor, borderColor };
    });
  const unlockedCameraPaint = await cameraPaint();
  const write = Promise.withResolvers();
  avatarWriteGate = write.promise;
  await saveAvatar.click();
  const saving = avatarSheet.getByRole('button', { name: '正在保存…' });
  await saving.waitFor();
  assert(await saving.isDisabled());
  assert(await camera.isDisabled());
  assert.deepEqual(await cameraPaint(), unlockedCameraPaint);
  assert(await closeAvatar.isDisabled());
  assert.equal(
    await saving
      .locator('.me-avatar-action-spinner')
      .evaluate((spinner) => getComputedStyle(spinner).animationName),
    'auth-spin',
  );
  await page.keyboard.press('Escape');
  await avatarSheet.click({ position: { x: 12, y: 12 } });
  assert(await avatarSheet.isVisible());
  assert.equal(avatars.has(bob.id), false);
  write.resolve();
  avatarWriteGate = undefined;
  const drawnCheck = avatarSheet.locator('.me-avatar-action-check .auth-stroke[data-drawn]');
  await drawnCheck.waitFor();
  assert(await closeAvatar.isDisabled());
  const returning = await avatarSheet.locator('.me-avatar-action').evaluate((button) => {
    const mark = button.querySelector('.me-avatar-action-check').getAnimations()[0].effect;
    const label = button.querySelector('.me-avatar-action-label').getAnimations()[0].effect;
    const surface = button
      .getAnimations()
      .find((animation) =>
        animation.effect.getKeyframes().some((frame) => frame.backgroundColor),
      ).effect;
    assertTiming(surface.getTiming(), label.getTiming());
    function assertTiming(background, text) {
      if (
        background.delay >= text.delay ||
        background.delay + background.duration !== text.delay + text.duration
      )
        throw new Error('Save feedback background and label must settle together.');
    }
    return {
      blur: mark.getKeyframes().at(-1).filter,
      hold: mark.getTiming().delay,
      dissolve: mark.getTiming().duration,
      labelDelay: label.getTiming().delay,
      labelDuration: label.getTiming().duration,
    };
  });
  assert.equal(returning.blur, 'blur(7px)');
  assert(returning.hold >= 350 && returning.dissolve >= 600 && returning.labelDuration >= 440);
  assert.equal(returning.labelDelay, returning.hold + returning.dissolve);
  await changeAvatar.waitFor();
  await page.waitForFunction(() => !document.querySelector('.me-avatar-action').disabled);
  assert.deepEqual(await cameraPaint(), unlockedCameraPaint);
  assert(await avatarSheet.isVisible());
  assert.match(avatars.get(bob.id).image, /^data:image\/png;base64,/);
  assert.equal(avatars.has(alice.id), false);
  await page.locator('.me-profile-hero img[src^="data:image/png"]').waitFor();
  await avatarSheet.getByRole('button', { name: '恢复默认头像' }).click();
  await page.waitForFunction(() => !document.querySelector('.me-avatar-action').disabled);
  assert(await avatarSheet.isVisible());
  await closeAvatar.click();
  await avatarSheet.waitFor({ state: 'detached' });
  assert.equal(avatars.get(bob.id).image, null);
  assert.equal(await page.locator('.me-profile-hero img').count(), 0);

  // 3. Old device session + Password Change via Email OTP revokes old device upon reconnecting!
  const oldDeviceContext = await browser.newContext(devices[useWebKit ? 'iPhone 14' : 'Pixel 7']);
  await installChallengeFixture(oldDeviceContext);
  await oldDeviceContext.route(`${project}/**`, routeAuth);
  const oldDevice = await oldDeviceContext.newPage();
  await oldDevice.emulateMedia({ reducedMotion: 'reduce' });
  await oldDevice.addInitScript((appOrigin) => {
    if (location.origin === appOrigin && window === window.top) {
      Object.defineProperty(navigator, 'standalone', { value: true });
      Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' });
      // A phone's physical screen can extend beyond the drawable WebView.
      Object.defineProperties(screen, {
        width: { get: () => innerWidth },
        height: { get: () => innerHeight + 59 },
      });
      localStorage.setItem(
        'workbench:mobile-preferences:v1',
        JSON.stringify({ themeMode: 'light' }),
      );
    }
  }, origin);
  await oldDevice.goto(`${origin}/#/me/profile`);
  const reducedScene = oldDevice.locator('.welcome-scene');
  await reducedScene.getByRole('button', { name: '继续' }).waitFor();
  assert.equal(await oldDevice.locator('html').getAttribute('data-theme'), 'dark');
  assert.doesNotMatch(
    await oldDevice.locator('meta[name="viewport"]').getAttribute('content'),
    /viewport-fit=cover/,
  );
  const canvas = await reducedScene.evaluate((scene) => {
    const root = document.documentElement;
    const backdrop = scene.querySelector('.welcome-backdrop').getBoundingClientRect();
    const button = scene.querySelector('.welcome-continue');
    const action = button.getBoundingClientRect();
    return {
      fillsViewport: Math.abs(backdrop.bottom - innerHeight) < 1 && backdrop.top === 0,
      safeAction: action.top >= 0 && action.bottom <= innerHeight - 28,
      bottomEdgeClickable: button.contains(
        document.elementFromPoint(action.left + action.width / 2, action.bottom - 2),
      ),
      canvasColor: getComputedStyle(root).backgroundColor,
    };
  });
  assert.deepEqual(canvas, {
    fillsViewport: true,
    safeAction: true,
    bottomEdgeClickable: true,
    canvasColor: 'rgb(0, 0, 0)',
  });
  await captureAuth(oldDevice, 'welcome-standalone');
  assert.equal(
    await oldDevice
      .locator('.welcome-wall')
      .evaluate((wall) => getComputedStyle(wall, '::before').animationName),
    'none',
  );
  await reducedScene.getByRole('button', { name: '继续' }).click();
  await reducedScene.waitFor({ state: 'detached' });
  assert.equal(
    await oldDevice.evaluate(() =>
      document.getAnimations().some(({ id }) => id === 'welcome-logo-flight'),
    ),
    false,
  );
  const checkFooter = () =>
    oldDevice.evaluate(() => {
      const frame = document.querySelector('.auth-frame');
      const footer = document.querySelector('.auth-screen[data-current] .auth-footer');
      const scroll = footer.closest('.auth-scroll');
      return (
        Math.abs(frame.getBoundingClientRect().bottom - innerHeight) < 1 &&
        Math.abs(
          innerHeight -
            footer.getBoundingClientRect().bottom -
            parseFloat(getComputedStyle(scroll).paddingBottom),
        ) < 1 &&
        parseFloat(getComputedStyle(scroll).paddingBottom) <= 46
      );
    });
  assert(await checkFooter());
  const standaloneThemeColor = oldDevice.locator('meta[name="theme-color"]');
  for (const [label, heading] of [
    ['使用条款', '账户与验证码'],
    ['隐私政策', '账户与邮箱'],
  ]) {
    await oldDevice.getByRole('button', { name: label, exact: true }).click();
    const legalSheet = oldDevice.getByRole('dialog', { name: label });
    await legalSheet.getByRole('heading', { name: heading }).waitFor();
    assert.equal(await standaloneThemeColor.getAttribute('content'), '#000000');
    assert.deepEqual(
      await legalSheet.locator('.workbench-sheet-panel').evaluate((panel) => {
        const background = (element) => getComputedStyle(element).backgroundColor;
        return [
          panel,
          document.documentElement,
          document.body,
          document.querySelector('.auth-frame'),
        ].map(background);
      }),
      ['rgb(28, 28, 30)', 'rgb(0, 0, 0)', 'rgb(0, 0, 0)', 'rgb(0, 0, 0)'],
      'only the moving sheet panel should paint the drawer surface',
    );
    await oldDevice.waitForFunction(
      () =>
        Math.abs(
          document.querySelector('.workbench-sheet-panel').getBoundingClientRect().bottom -
            innerHeight,
        ) < 1,
    );
    await legalSheet.getByRole('button', { name: '关闭文档' }).click();
    await legalSheet.waitFor({ state: 'detached' });
    assert(await checkFooter());
    assert.equal(await standaloneThemeColor.getAttribute('content'), '#000000');
    assert.equal(
      await oldDevice.evaluate(() => getComputedStyle(document.documentElement).backgroundColor),
      'rgb(0, 0, 0)',
    );
  }
  await oldDevice.getByRole('button', { name: '创建账户' }).click();
  await oldDevice.getByRole('heading', { name: '注册账号', exact: true }).waitFor();
  assert(await checkFooter());
  await oldDevice.getByRole('button', { name: '返回', exact: true }).click();
  await oldDevice.getByLabel('邮箱地址', { exact: true }).fill(bob.email);
  await oldDevice.getByLabel('密码', { exact: true }).fill(basePassword);
  const installedLogin = oldDevice.getByRole('button', { name: '登录', exact: true });
  const directBefore = challengeAttempts.length;
  const installedTokensBefore = usedChallengeTokens.size;
  directRejections = 2;
  await installedLogin.click();
  await oldDevice
    .getByRole('alert')
    .getByText(/300010/)
    .waitFor();
  assert.deepEqual(challengeAttempts.slice(directBefore), [
    { direct: true, phase: 'render', appearance: 'always', visible: true },
    { direct: true, phase: 'reset', appearance: 'always', visible: true },
  ]);
  assert.equal(usedChallengeTokens.size, installedTokensBefore);
  assert.equal(await oldDevice.getByLabel('密码', { exact: true }).inputValue(), basePassword);
  const recoveredFrom = challengeAttempts.length;
  directRejections = 1;
  await installedLogin.click();
  await oldDevice.getByRole('heading', { name: 'FixtureBob_2' }).waitFor();
  assert.deepEqual(challengeAttempts.slice(recoveredFrom), [
    { direct: true, phase: 'render', appearance: 'always', visible: true },
    { direct: true, phase: 'reset', appearance: 'always', visible: true },
  ]);
  assert.equal(usedChallengeTokens.size, installedTokensBefore + 1);
  assert.equal(await oldDevice.locator('html').getAttribute('data-theme'), 'light');
  await oldDevice.reload();
  await oldDevice.locator('.welcome-continue').waitFor();
  assert.equal(await standaloneThemeColor.getAttribute('content'), '#000000');
  await continueFromWelcome(oldDevice);
  assert.equal(await standaloneThemeColor.getAttribute('content'), '#f2f2f7');
  await oldDeviceContext.setOffline(true);

  // On primary device, Bob changes password via Email OTP
  await page.getByRole('button', { name: /修改密码.*邮箱验证/ }).click();
  const sheet = page.getByRole('dialog', { name: '修改密码' });
  await sheet.getByRole('button', { name: '发送验证码' }).click();
  await sheet.getByLabel('邮箱验证码').fill('000000');
  const changedPassword = `${basePassword}-changed`;
  await sheet.getByLabel('新密码', { exact: true }).fill(changedPassword);
  await sheet.getByLabel('确认密码', { exact: true }).fill(changedPassword);
  await sheet.getByRole('button', { name: '保存新密码' }).click();
  await sheet
    .getByRole('alert')
    .getByText(/验证码错误或已过期/)
    .waitFor();

  await sheet.getByLabel('邮箱验证码').fill('654321');
  await sheet.getByRole('button', { name: '保存新密码' }).click();
  await sheet.waitFor({ state: 'hidden' });
  await page
    .getByRole('status')
    .getByText(/其他设备的登录状态已撤销/)
    .waitFor();

  // Direct API access with the recovery token MUST fail!
  const directRecoverySnapshot = await page.evaluate(
    async ({ url, key, token, uid }) => {
      const res = await fetch(
        `${url}/rest/v1/workbench_workspace_snapshots?owner_id=eq.${uid}&select=revision`,
        { headers: { apikey: key, Authorization: `Bearer ${token}` } },
      );
      return res.json();
    },
    {
      url: project,
      key: 'sb_publishable_fixture_only',
      token: lastIssuedRecoveryOtpToken,
      uid: bob.id,
    },
  );
  assert.deepEqual(directRecoverySnapshot, []);

  // Old device reconnects to the network -> automatically invalidated and asked to re-login!
  await oldDeviceContext.setOffline(false);
  await oldDevice.evaluate(() => window.dispatchEvent(new Event('online')));
  await oldDevice.getByLabel('邮箱地址', { exact: true }).waitFor();
  await oldDevice.getByText(/登录状态已失效/).waitFor();
  await oldDeviceContext.close();

  // 4. Forgot password via Email OTP (Screens 6 -> 7 -> 8 -> 9 -> 1) with zero-shift blur transition & delayed Apple progress light-up
  await button('退出云端登录').click();
  await continueFromWelcome();
  await page.getByRole('heading', { name: '欢迎回来', exact: true }).waitFor();
  assert.equal(await welcome.count(), 0);
  const loginTopBefore = (await page.locator('.auth-screen[data-current]').boundingBox()).y;
  await button('忘记密码?').click();
  await page.getByRole('heading', { name: '重置你的密码', exact: true }).waitFor();
  assert(
    await page
      .locator('.auth-chrome-top')
      .evaluate((el) =>
        el.getAnimations().some((animation) => animation.id === 'auth-step-header'),
      ),
    'the first header must slide in with its page',
  );
  const outgoingLogin = page.locator('.auth-screen[inert]');
  if (await outgoingLogin.count()) {
    const outgoingTop = (await outgoingLogin.first().boundingBox()).y;
    assert(
      Math.abs(outgoingTop - loginTopBefore) < 1,
      'outgoing login screen must not drop vertically',
    );
  }
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.auth-chrome-top .auth-progress-track[data-filled]').length === 1,
  );
  const stepHeaderHandle = await page.locator('.auth-chrome-top').elementHandle();
  await field('邮箱地址').fill(bob.email);
  await button('发送验证码').click();
  await page.getByRole('heading', { name: '验证邮箱', exact: true }).waitFor();
  assert(
    await stepHeaderHandle.evaluate((el) => el === document.querySelector('.auth-chrome-top')),
    'step header must stay mounted across step transitions',
  );
  assert.equal(
    await page
      .locator('.auth-chrome-top')
      .evaluate((el) =>
        el.getAnimations().some((animation) => animation.id === 'auth-step-header'),
      ),
    false,
    'subsequent steps must keep the header still',
  );
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.auth-chrome-top .auth-progress-track[data-filled]').length === 2,
  );
  await fillOtp(page, '000000');
  assert.equal(await authScreen().locator('.auth-otp-cell[data-filled]').count(), 6);
  assert(
    await authScreen()
      .locator('.auth-icon-badge .auth-stroke')
      .evaluate((icon) =>
        [...icon.querySelectorAll('path')].every(
          (path) =>
            path.getAnimations().length === 0 && getComputedStyle(path).visibility === 'visible',
        ),
      ),
    'email verification must display a static mark',
  );
  const codeField = field('邮箱验证码');
  assert.equal(await codeField.getAttribute('autocomplete'), 'one-time-code');
  assert.equal(await codeField.evaluate((el) => getComputedStyle(el).outlineStyle), 'none');
  assert.equal(
    await authScreen().locator('.auth-otp-group:focus-within .auth-otp-cell[data-active]').count(),
    1,
  );
  await codeField.press('End');
  await codeField.press('Backspace');
  assert.equal(await codeField.inputValue(), '00000');
  await codeField.fill('000 000');
  assert.equal(await codeField.inputValue(), '000000');
  await captureAuth(page, 'otp');
  await button('验证').click();
  await page
    .getByRole('alert')
    .getByText(/验证码错误或已过期/)
    .waitFor();
  await page.locator('.auth-otp-cell[data-error]').first().waitFor();
  await fillOtp(page, '654321');
  await button('验证').click();
  await page.getByRole('heading', { name: '设置新密码', exact: true }).waitFor();
  await checkConsumedCode(bob.email, '654321', 'recovery');
  const recoveredPassword = `${basePassword}-recovered`;
  await field('新密码').fill(recoveredPassword);
  await field('确认新密码').fill(recoveredPassword);
  assert.equal(await page.locator('.auth-check-item[data-met]').count(), 3);
  await button('重置密码').click();
  await page.getByRole('heading', { name: '密码重置成功', exact: true }).waitFor();
  const success = authScreen().locator('.auth-success-check');
  const markStart = await success.boundingBox();
  assert(markStart);
  assert(
    await success
      .locator('.auth-stroke-tick')
      .evaluate(
        (tick) =>
          tick.getAnimations().length === 0 && getComputedStyle(tick).visibility === 'hidden',
      ),
    'the tick stays fully hidden until the circle is drawn',
  );
  await authScreen().locator('.auth-success-check[data-drawn]').waitFor();
  const markEnd = await success.boundingBox();
  assert(markEnd && Math.abs(markEnd.x - markStart.x) < 1 && Math.abs(markEnd.y - markStart.y) < 1);
  assert.equal(await success.evaluate((icon) => getComputedStyle(icon).animationName), 'none');
  await captureAuth(page, 'success');
  await button('返回登录').click();
  await page.getByRole('heading', { name: '欢迎回来', exact: true }).waitFor();
  assert.equal(await field('邮箱地址').inputValue(), bob.email);
  await field('密码').fill(recoveredPassword);
  await button('登录').click();
  await page.getByRole('heading', { name: 'FixtureBob_2' }).waitFor();
  await button('退出云端登录').click();
  await continueFromWelcome();

  // 5. New User Registration (Screens 1 -> 2 -> 3 -> 4 -> 5 -> 1)
  const newEmail = 'newcomer@example.test';
  const newPassword = `New-${randomUUID()}`;
  await button('创建账户').click();
  await page.getByRole('heading', { name: '注册账号', exact: true }).waitFor();
  await field('邮箱地址').fill('outside-allowlist@example.test');
  await button('发送验证码').click();
  await page.getByRole('alert').getByText('此邮箱尚未获准参与注册测试。').waitFor();
  await field('邮箱地址').fill(alice.email);
  await button('发送验证码').click();
  await page
    .getByRole('alert')
    .getByText(/该邮箱已注册账户/)
    .waitFor();

  forceRateLimitNextSend = true;
  await field('邮箱地址').fill(newEmail);
  await button('发送验证码').click();
  await page.getByRole('alert').getByText(/频繁/).waitFor();

  await button('发送验证码').click();
  await page.getByRole('heading', { name: '验证邮箱', exact: true }).waitFor();

  // Wrong code triggers error highlight & shake
  await fillOtp(page, '999999');
  await button('验证').click();
  await page
    .getByRole('alert')
    .getByText(/验证码错误或已过期/)
    .waitFor();
  await page.locator('.auth-otp-cell[data-error]').first().waitFor();

  // Expire current code, test expired error, then change email & re-send
  otpCodes.get(`signup:${newEmail}`).expired = true;
  await fillOtp(page, '246810');
  await button('验证').click();
  await page
    .getByRole('alert')
    .getByText(/验证码错误或已过期/)
    .waitFor();

  await button('更换邮箱').click();
  await field('邮箱地址').fill(newEmail);
  await button('发送验证码').click();
  await fillOtp(page, '246810');
  await button('验证').click();
  await page.getByRole('heading', { name: '设置账户信息', exact: true }).waitFor();
  await checkConsumedCode(newEmail, '246810', 'signup');

  // Direct API call with signup OTP JWT must be denied!
  const directOtpProfileInsert = await page.evaluate(
    async ({ url, key, token }) => {
      const res = await fetch(`${url}/rest/v1/workbench_profiles`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: '00000000-0000-4000-8000-000000000099', account_name: 'Bad' }),
      });
      return res.status;
    },
    { url: project, key: 'sb_publishable_fixture_only', token: lastIssuedSignupOtpToken },
  );
  assert.equal(directOtpProfileInsert, 403);

  // Close page mid-registration after OTP verification, reopen in same context -> resumes at 设置账户信息!
  await page.close();
  const reopened = await context.newPage();
  reopened.setDefaultTimeout(15_000);
  await reopened.goto(`${origin}/`);
  await reopened.getByRole('heading', { name: '设置账户信息', exact: true }).waitFor();
  assert(await reopened.getByText(newEmail, { exact: true }).isVisible());

  await reopened.getByLabel('账户名称', { exact: true }).fill('JouCristian');
  await reopened.getByLabel('设置密码', { exact: true }).fill(newPassword);
  await reopened.getByLabel('确认密码', { exact: true }).fill(newPassword);
  await reopened.getByRole('button', { name: '创建账户', exact: true }).click();
  await reopened
    .getByRole('alert')
    .getByText(/已保留/)
    .waitFor();

  await reopened.getByLabel('账户名称', { exact: true }).fill('  ＮewMobileUser  ');
  await reopened.getByRole('button', { name: '创建账户', exact: true }).click();
  await authScreen(reopened).getByRole('heading', { name: '账户创建成功', exact: true }).waitFor();
  assert(await authScreen(reopened).getByText('账户已创建', { exact: true }).isVisible());
  assert(await authScreen(reopened).getByText('邮箱已验证', { exact: true }).isVisible());
  assert(await authScreen(reopened).getByText('密码已设置', { exact: true }).isVisible());

  await reopened.getByRole('button', { name: '前往登录', exact: true }).click();
  await authScreen(reopened).getByRole('heading', { name: '欢迎回来', exact: true }).waitFor();
  assert.equal(await field('邮箱地址', reopened).inputValue(), newEmail);
  await field('密码', reopened).fill(newPassword);
  await authButton('登录', reopened).click();

  await reopened.getByText('等待 Windows 首次同步', { exact: true }).first().waitFor();
  await reopened.goto(`${origin}/#/me/profile`);
  await reopened.getByRole('heading', { name: 'NewMobileUser' }).waitFor();
  assert(await reopened.getByText(newEmail, { exact: true }).isVisible());
  solveChallenge = false;
  await reopened.getByRole('button', { name: '注销云端账户', exact: true }).click();
  await reopened.getByLabel('当前密码', { exact: true }).fill(newPassword);
  const confirmedBeforeCancel = usedChallengeTokens.size;
  await reopened.getByRole('button', { name: '确认注销', exact: true }).click();
  const cancelChallenge = reopened
    .getByRole('dialog', { name: '人机验证' })
    .getByRole('button', { name: '取消' });
  assert.deepEqual(
    await cancelChallenge.evaluate((element) => {
      const { width, height } = getComputedStyle(element);
      return [width, height];
    }),
    ['44px', '44px'],
  );
  await cancelChallenge.click();
  const closingCaptcha = reopened.locator('.auth-captcha-dialog[data-closing]');
  await closingCaptcha.waitFor({ state: 'attached' });
  assert.equal(
    await closingCaptcha.evaluate((dialog) => getComputedStyle(dialog, '::backdrop').animationName),
    'auth-captcha-blur-out',
  );
  await closingCaptcha.waitFor({ state: 'detached' });
  await reopened.getByRole('alert').getByText('验证已取消。').waitFor();
  assert.equal(usedChallengeTokens.size, confirmedBeforeCancel);
  assert(users.has(newEmail));
  solveChallenge = true;
  await reopened.getByRole('button', { name: '确认注销', exact: true }).click();
  await reopened.getByRole('heading', { name: '欢迎回来', exact: true }).waitFor();
  assert(!users.has(newEmail));
  assert(users.has(alice.email));
  assert(users.has(bob.email));

  // Stored workspace appearance must leave the authentication screens dark.
  await reopened.addInitScript((appOrigin) => {
    if (location.origin === appOrigin && window === window.top) {
      localStorage.setItem(
        'workbench:mobile-preferences:v1',
        JSON.stringify({ themeMode: 'light' }),
      );
    }
  }, origin);
  await reopened.reload();
  await continueFromWelcome(reopened);
  await reopened.getByRole('heading', { name: '欢迎回来', exact: true }).waitFor();
  assert.equal(await reopened.locator('html').getAttribute('data-theme'), 'dark');
  assert(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  const linkSignup = {
    id: randomUUID(),
    email: 'link-signup@example.test',
    confirmed: true,
  };
  usersById.set(linkSignup.id, linkSignup);
  for (const link of [
    {
      path: '/',
      type: 'signup',
      amr: 'otp',
      recipient: linkSignup,
      action: '继续验证邮箱',
      nextField: '账户名称',
    },
    {
      path: '/auth/callback?mode=recovery',
      type: 'recovery',
      amr: 'recovery',
      recipient: bob,
      action: '继续重置密码',
      nextField: '新密码',
    },
  ]) {
    const linkContext = await browser.newContext(devices[useWebKit ? 'iPhone 14' : 'Pixel 7']);
    try {
      await installChallengeFixture(linkContext);
      await linkContext.route(`${project}/**`, routeAuth);
      const linked = await linkContext.newPage();
      linked.setDefaultTimeout(15_000);
      const { access_token, refresh_token } = createSession(link.recipient, [link.amr]);
      const url = new URL(link.path, origin);
      url.hash = new URLSearchParams({ access_token, refresh_token, type: link.type }).toString();
      await linked.goto(url.href);
      await linked.getByLabel('接收邮件的邮箱', { exact: true }).fill(link.recipient.email);
      await linked.getByRole('button', { name: link.action, exact: true }).click();
      await linked.getByLabel(link.nextField, { exact: true }).waitFor();
      assert.equal(await linked.locator('.tab-bar').count(), 0);
    } finally {
      await linkContext.close();
    }
  }

  console.log(
    `PASS ${useWebKit ? 'WebKit' : 'Chromium'} unified mobile authentication, account isolation and revision-checked schedule CRUD`,
  );
} finally {
  await browser?.close();
  if (server) {
    server.httpServer.closeAllConnections();
    await new Promise((resolve) => server.httpServer.close(resolve));
  }
  if (dirname(buildDir) === temp && basename(buildDir).startsWith('workbench-cloud-fixture-'))
    await rm(buildDir, { recursive: true, force: true });
}
