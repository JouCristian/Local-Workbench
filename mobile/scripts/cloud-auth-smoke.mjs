import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { chromium, devices, webkit } from 'playwright';
import { build, preview } from 'vite';

const project = 'https://workbench-fixture.supabase.co';
process.env.VITE_SUPABASE_URL = project;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_fixture_only';

const useWebKit = process.argv.includes('--webkit');
const temp = await realpath(tmpdir());
const buildDir = await mkdtemp(join(temp, 'workbench-cloud-fixture-'));
let server, browser;

const password = randomUUID();
const alice = {
  id: randomUUID(),
  email: 'fixture-a@example.test',
  name: 'FixtureAlice',
  display: '测试账户甲',
};
const bob = {
  id: randomUUID(),
  email: 'fixture-b@example.test',
  name: 'FixtureBob',
  display: '测试账户乙',
};
const newcomer = {
  id: randomUUID(),
  email: 'fixture-new@example.test',
  name: 'FixtureNew',
  display: 'FixtureNew',
};
const unverified = {
  id: randomUUID(),
  email: 'fixture-unverified@example.test',
  name: 'FixturePending',
  display: '未验证',
};
const users = [alice, bob, newcomer, unverified];
const profiles = new Map(
  [alice, bob].map((user) => [
    user.id,
    {
      id: user.id,
      account_name: user.name,
      display_name: user.display,
      avatar_url: user === alice ? `${project}/storage/v1/object/public/fixture/avatar.png` : null,
    },
  ]),
);
const used = new Set();
const issued = new Map();
const refreshTokens = new Map();
const json64 = (json) => Buffer.from(JSON.stringify(json)).toString('base64url');
function authUser(user) {
  return {
    id: user.id,
    email: user.email,
    email_confirmed_at: user === unverified ? null : '2026-12-01T00:00:00Z',
    aud: 'authenticated',
    app_metadata: {},
    user_metadata: {},
  };
}
function issue(user) {
  const access_token = `${json64({ alg: 'HS256' })}.${json64({ sub: user.id, exp: Date.now() / 1000 + 3600, jti: randomUUID() })}.fixture`;
  const refresh_token = randomUUID();
  issued.set(access_token, user);
  refreshTokens.set(refresh_token, user);
  return {
    access_token,
    refresh_token,
    expires_in: 3600,
    token_type: 'bearer',
    user: authUser(user),
  };
}

function providerEmailRedirect(redirect, type, user) {
  const session = issue(user);
  const url = new URL(redirect);
  url.hash = new URLSearchParams({
    type,
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  }).toString();
  return url.href;
}

let lastRedirect;
let refreshed = 0;
let recoveryPassword = '';
let cloudUnavailable = false;
let workspaceRevision = 1;
let workspaceTitle = 'Windows 同步任务';
const occurrence = new Date();
const localDay = `${occurrence.getFullYear()}-${String(occurrence.getMonth() + 1).padStart(2, '0')}-${String(occurrence.getDate()).padStart(2, '0')}`;
const taskId = randomUUID();
const scheduleId = randomUUID();
const timestamp = occurrence.toISOString();

try {
  await build({ build: { outDir: buildDir, emptyOutDir: false } });
  server = await preview({
    build: { outDir: buildDir },
    preview: { host: '127.0.0.1', port: 4196 },
  });
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = useWebKit ? await webkit.launch() : await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext(devices[useWebKit ? 'iPhone 14' : 'Pixel 7']);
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
    const bearer = request.headers().authorization?.replace(/^Bearer /, '');
    const user = issued.get(bearer);
    switch (url.pathname) {
      case '/auth/v1/token': {
        const body = request.postDataJSON();
        if (url.searchParams.get('grant_type') === 'refresh_token') {
          const refreshUser = refreshTokens.get(body.refresh_token);
          if (!refreshUser) return send({ error_code: 'refresh_token_not_found' }, 400);
          refreshed += 1;
          return send(issue(refreshUser));
        }
        const signingIn = users.find((fixture) => fixture.email === body.email);
        if (!signingIn || body.password !== password)
          return send({ error_code: 'invalid_credentials' }, 400);
        if (signingIn === unverified) return send({ error_code: 'email_not_confirmed' }, 400);
        return send(issue(signingIn));
      }
      case '/auth/v1/recover': {
        const body = request.postDataJSON();
        assert.equal(body.email, bob.email);
        assert.equal(
          body.code_challenge ?? null,
          null,
          'standard recovery links must work across browser storage',
        );
        lastRedirect = url.searchParams.get('redirect_to');
        return send({});
      }
      case '/auth/v1/verify': {
        const body = request.postDataJSON();
        const account =
          body.token_hash === 'fixture-signup' && body.type === 'email' ? newcomer : undefined;
        if (!account || used.has(body.token_hash)) return send({ error_code: 'otp_expired' }, 400);
        used.add(body.token_hash);
        return send(issue(account));
      }
      case '/auth/v1/user':
        if (!user) return send({ error_code: 'bad_jwt' }, 401);
        if (method === 'PUT') recoveryPassword = request.postDataJSON().password;
        return send(authUser(user));
      case '/auth/v1/logout':
        return route.fulfill({ status: 204, headers });
      case '/rest/v1/workbench_workspace_snapshots': {
        assert.equal(method, 'GET', 'the mobile client must never publish a workspace');
        assert.equal(url.searchParams.get('owner_id'), `eq.${user?.id}`);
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
      case '/rest/v1/workbench_profiles': {
        if (!user) return send({ code: '42501' }, 401);
        if (method === 'POST') {
          const profile = request.postDataJSON();
          assert.equal(profile.id, user.id);
          const created = { ...profile, avatar_url: null };
          profiles.set(user.id, created);
          return send(created, 201);
        }
        return send(profiles.has(user.id) ? [profiles.get(user.id)] : []);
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
  await context.route(`${project}/**`, routeAuth);

  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const button = (text) => page.getByRole('button', { name: text, exact: true });
  const field = (text) => page.getByLabel(text, { exact: true });
  async function login(email, secret) {
    await field('邮箱').fill(email);
    await field('密码').fill(secret);
    await button('登录').click();
  }

  await page.goto(`${origin}/#/me/profile`);
  await page.getByText('试用账户由管理员邀请。', { exact: true }).waitFor();
  assert.equal(await button('注册云端账户').count(), 0);
  await login(alice.email, 'incorrect-fixture-password');
  await page.getByRole('alert').getByText('邮箱或密码不正确。').waitFor();
  await login(unverified.email, password);
  await page.getByRole('alert').getByText('请先通过邮件验证邮箱，再登录。').waitFor();
  await login(alice.email, password);
  await page.getByRole('heading', { name: alice.display }).waitFor();
  assert.equal(
    await page.locator('.me-profile-hero img').getAttribute('src'),
    profiles.get(alice.id).avatar_url,
  );
  await page.getByRole('link', { name: '我的', exact: true }).click();
  const tab = (name) =>
    page.getByRole('navigation', { name: '主要导航' }).getByRole('link', { name, exact: true });
  await tab('工作台').click();
  await page.getByText(workspaceTitle, { exact: true }).first().waitFor();
  assert.equal(await button(`标记完成：${workspaceTitle}`).count(), 0);
  workspaceRevision++;
  workspaceTitle = 'Windows 已更新任务';
  await tab('日程').click();
  await page
    .getByRole('button', { name: `${workspaceTitle}日程 全天 / 未指定 · 未执行` })
    .waitFor();
  await tab('工作台').click();
  await page.getByText(workspaceTitle, { exact: true }).first().waitFor();
  await page.goto(`${origin}/#/assistant`);
  await page.getByRole('textbox', { name: '输入消息' }).fill('测试账户甲的会话');
  await button('发送消息').click();
  await page.getByText('测试账户甲的会话', { exact: true }).waitFor();
  await page.goto(`${origin}/#/me/profile`);
  await page.getByRole('heading', { name: alice.display }).waitFor();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(
      (key) => key.startsWith('workbench:cloud-auth:') && !key.endsWith('code-verifier'),
    );
    const session = JSON.parse(localStorage.getItem(key));
    session.expires_at = 1;
    localStorage.setItem(key, JSON.stringify(session));
  });
  await page.reload();
  await page.getByRole('heading', { name: alice.display }).waitFor();
  assert(refreshed > 0);
  cloudUnavailable = true;
  await button('退出云端登录').click();
  await field('邮箱').waitFor();
  assert.equal(await page.getByText(alice.display, { exact: true }).count(), 0);
  cloudUnavailable = false;
  await login(bob.email, password);
  await page.getByRole('heading', { name: bob.display }).waitFor();
  await page.getByRole('link', { name: '我的', exact: true }).click();
  await tab('工作台').click();
  await page.getByText('等待 Windows 首次同步', { exact: true }).first().waitFor();
  assert.equal(await page.getByText(workspaceTitle, { exact: true }).count(), 0);
  await page.goto(`${origin}/#/assistant`);
  await page.getByRole('heading', { name: '今天想处理什么？' }).waitFor();
  assert.equal(await page.getByText('测试账户甲的会话', { exact: true }).count(), 0);

  await page.goto(`${origin}/#/me/profile`);
  await button('修改云端密码').click();
  await field('当前密码').fill(password);
  await field('新密码').fill(password + '-changed');
  await field('确认密码').fill(password + '-changed');
  await button('修改密码').click();
  await page.getByRole('status').getByText('云端密码已更新。').waitFor();
  assert.equal(
    recoveryPassword === password + '-changed',
    true,
    'password was updated through the provider',
  );
  await button('退出云端登录').click();
  await button('忘记密码').click();
  await field('邮箱').fill(bob.email);
  await button('发送重置邮件').click();
  await page.getByText(/如果该邮箱已注册/).waitFor();
  assert.equal(lastRedirect, `${origin}/auth/callback?mode=recovery`);
  await page.goto(providerEmailRedirect(lastRedirect, 'recovery', bob));
  await field('接收邮件的邮箱').fill(alice.email);
  await button('继续重置密码').click();
  await page
    .getByRole('alert')
    .getByText(/邮箱与邮件链接对应的账户不一致/)
    .waitFor();
  assert.equal(await button('保存新密码').count(), 0);
  assert.equal(
    await page.evaluate(() =>
      Object.keys(localStorage).some((key) => /^workbench:cloud-auth:.*\.supabase\.co$/.test(key)),
    ),
    false,
  );
  await field('接收邮件的邮箱').fill(bob.email.toUpperCase());
  await button('继续重置密码').click();
  await button('保存新密码').waitFor();
  assert.equal(new URL(page.url()).hash, '#/me/profile');
  assert.equal(await page.getByText(bob.display, { exact: true }).count(), 0);
  await page.reload();
  await button('保存新密码').waitFor();
  await field('新密码').fill(password + '-recovered');
  await field('确认密码').fill(password + '-recovered');
  await button('保存新密码').click();
  await page.getByRole('heading', { name: bob.display }).waitFor();
  assert.equal(recoveryPassword === password + '-recovered', true, 'recovery password was applied');
  await button('退出云端登录').click();

  const mailContext = await browser.newContext(devices[useWebKit ? 'iPhone 14' : 'Pixel 7']);
  await mailContext.route(`${project}/**`, routeAuth);
  const mail = await mailContext.newPage();
  await mail.goto(providerEmailRedirect(`${origin}/`, 'invite', newcomer));
  assert.equal(new URL(mail.url()).hash, '#/me/profile');
  await mail.getByLabel('接收邮件的邮箱').fill(newcomer.email);
  await mail.getByRole('button', { name: '继续设置密码' }).click();
  await mail.getByRole('button', { name: '设置密码', exact: true }).waitFor();
  await mail.reload();
  await mail.getByLabel('新密码', { exact: true }).fill(password);
  await mail.getByLabel('确认密码', { exact: true }).fill(password);
  await mail.getByRole('button', { name: '设置密码', exact: true }).click();
  await mail.getByLabel('账户名称', { exact: true }).fill('ＦixtureNew');
  await mail.getByRole('button', { name: '保存账户名称' }).click();
  await mail.getByRole('heading', { name: newcomer.display }).waitFor();
  await mail.getByRole('button', { name: '退出云端登录' }).click();

  const signupLink = `${origin}/auth/callback?mode=signup#token_hash=fixture-signup`;
  await mail.goto(signupLink);
  await mail.getByRole('button', { name: '继续验证邮箱' }).click();
  await mail.getByRole('heading', { name: newcomer.display }).waitFor();
  const nextUrl = new URL(mail.url());
  assert.equal(nextUrl.pathname, '/');
  assert.equal(nextUrl.search, '');
  await mail.getByRole('button', { name: '退出云端登录' }).click();
  await mail.goto(signupLink);
  await mail.getByRole('button', { name: '继续验证邮箱' }).click();
  await mail.getByText(/已过期或已使用/).waitFor();
  console.log(
    `PASS ${useWebKit ? 'WebKit' : 'Chromium'} cloud auth UI against a mocked Supabase API`,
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
