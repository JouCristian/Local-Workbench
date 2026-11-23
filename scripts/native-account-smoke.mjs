import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';

const sandbox = await mkdtemp(join(tmpdir(), 'workbench-auth-test-'));
const dataDir = join(sandbox, 'data');
const webview = join(sandbox, 'webview');
const output = 'artifacts/account-ui';
await mkdir(dataDir);
await mkdir(join(dataDir, 'backups'));
await mkdir(output, { recursive: true });
await writeFile(join(dataDir, 'initial-username.txt'), 'FixtureOwner');
const snapshot = JSON.parse(await readFile('examples/generic.json', 'utf8'));
const stamp = new Date().toISOString();
for (const schedule of snapshot.schedules) schedule.completed_at = stamp;
const today = new Intl.DateTimeFormat('sv-SE').format(new Date());
const completedTitle = '已完成动效测试';
const completedTaskId = randomUUID();
for (const task of snapshot.tasks) if (task.due_date === today) task.due_date = null;
snapshot.tasks.push({
  ...snapshot.tasks[0],
  id: completedTaskId,
  title: completedTitle,
  due_date: today,
  due_time: null,
  status: 'done',
  archived_at: null,
});
snapshot.schedules.push({
  ...snapshot.schedules[0],
  id: randomUUID(),
  title: completedTitle,
  task_id: completedTaskId,
  date: today,
  period: 'exact',
  start_time: '12:00',
  end_time: '13:00',
  completed_at: stamp,
});
const legacyJson = join(dataDir, 'backups', 'before-restore-legacy.json');
await writeFile(legacyJson, JSON.stringify(snapshot));
const legacy = new DatabaseSync(join(dataDir, 'workbench.db'));
legacy.exec(
  'CREATE TABLE _sqlx_migrations(version BIGINT PRIMARY KEY,description TEXT,installed_on TIMESTAMP DEFAULT CURRENT_TIMESTAMP,success BOOLEAN,checksum BLOB,execution_time BIGINT)',
);
for (const file of (await readdir('src-tauri/migrations')).sort()) {
  const sql = await readFile(join('src-tauri/migrations', file));
  legacy.exec(sql.toString());
  legacy
    .prepare(
      'INSERT INTO _sqlx_migrations(version,description,success,checksum,execution_time) VALUES(?,?,1,?,0)',
    )
    .run(Number(file.slice(0, 3)), file, createHash('sha384').update(sql).digest());
}
for (const table of ['projects', 'stages', 'tasks', 'schedules', 'events']) {
  for (const row of snapshot[table]) {
    const fields = Object.keys(row);
    legacy
      .prepare(
        `INSERT INTO ${table} (${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`,
      )
      .run(...Object.values(row));
  }
}
legacy.prepare("INSERT INTO settings VALUES('theme','dark')").run();
const conversation = randomUUID();
legacy
  .prepare('INSERT INTO assistant_conversations(id,title,created_at,updated_at) VALUES(?,?,?,?)')
  .run(conversation, '迁移测试对话', stamp, stamp);
legacy.close();
const originalHash = createHash('sha256')
  .update(await readFile(join(dataDir, 'workbench.db')))
  .digest('hex');

let child, browser, page;
const issues = [];
const external = new Set();
async function start() {
  child = spawn(
    resolve(process.env.WORKBENCH_TEST_EXE ?? 'src-tauri/target/debug/local-workbench.exe'),
    [],
    {
      windowsHide: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        WORKBENCH_TEST_DATA_DIR: dataDir,
        WEBVIEW2_USER_DATA_FOLDER: webview,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
          '--remote-debugging-port=19383 --proxy-server=http://127.0.0.1:9',
      },
    },
  );
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      browser = await chromium.connectOverCDP('http://127.0.0.1:19383', { timeout: 1000 });
      break;
    } catch {
      if (child.exitCode !== null) throw new Error('Native window exited before startup.');
      await new Promise((done) => setTimeout(done, 300));
    }
  }
  assert(browser, 'Windows WebView2 did not start.');
  page = browser.contexts()[0].pages()[0];
  await page.addInitScript(observeAccountEntrances);
  await page.waitForURL((url) => url.protocol !== 'about:', { waitUntil: 'domcontentloaded' });
  await page.evaluate(observeAccountEntrances);
  page.on('pageerror', (error) => issues.push(error.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (['127.0.0.1', 'ipc.localhost', 'tauri.localhost'].includes(url.hostname))
      return route.continue();
    external.add(url.origin);
    return route.abort();
  });
  if (new URL(page.url()).hostname === 'tauri.localhost') {
    await page.context().setOffline(true);
    await page.reload();
    assert.equal(await page.evaluate(() => navigator.onLine), false);
  }
}
function observeAccountEntrances() {
  window.accountEntrances = [];
  document.addEventListener('animationstart', ({ animationName, target }) => {
    if (['account-page-enter', 'account-page-fade'].includes(animationName))
      window.accountEntrances.push(target.className);
  });
}
async function stop() {
  if (child?.exitCode === null) {
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(10000) }).catch(() => null);
    await page
      .getByRole('button', { name: '关闭窗口' })
      .click({ timeout: 3000 })
      .catch(() => {});
    const result = await exited;
    if (!result) {
      child.kill();
      throw new Error('The test window did not exit through its titlebar');
    }
  }
  await browser?.close().catch(() => {});
  browser = undefined;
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
  await reminder.waitFor({ timeout: 1650 }).catch(() => {});
  if (await reminder.isVisible()) {
    await reminder.getByRole('button', { name: '暂不处理' }).click();
    await reminder.waitFor({ state: 'hidden' });
  }
}
const firstPassword = randomUUID();
const changedPassword = randomUUID();
const recoveredPassword = randomUUID();
const secondPassword = randomUUID();
async function fillAccount(username, password, confirm = false) {
  const field = welcome().getByLabel('账户名称', { exact: true });
  if ((await field.getAttribute('readonly')) === null) await field.fill(username);
  else assert.equal(await field.inputValue(), username);
  await welcome().getByLabel('密码', { exact: true }).fill(password);
  if (confirm) await welcome().getByLabel('确认密码', { exact: true }).fill(password);
}
async function login(username, password, remember = false) {
  await button('登录').click();
  await fillAccount(username, password);
  if (remember)
    await welcome()
      .getByRole('checkbox', { name: /记住登录状态/ })
      .check();
  await button('登录工作台').click();
  await waitForDashboard();
}
async function profile() {
  await button('个人资料').click();
  await page.getByRole('heading', { name: '账户信息' }).waitFor();
}
async function logout() {
  if (!(await button('退出登录').isVisible())) await profile();
  await button('退出登录').click();
  await button('确认退出').click();
  await page.locator('.account-handoff').waitFor();
  await button('登录').waitFor({ timeout: 20000 });
  await page.waitForFunction(() => window.accountEntrances.includes('welcome-content'));
  await page.locator('.account-handoff').waitFor({ state: 'hidden' });
  assert.equal(await dashboard().count(), 0);
}
async function codes() {
  const items = page.locator('.recovery-codes code');
  await items.first().waitFor({ timeout: 30000 });
  const result = await items.allTextContents();
  assert.equal(result.length, 8);
  await button('我已保存恢复码').click();
  return result;
}
const business = (session, operation) =>
  invoke('workspace_read', { session, operation, values: [] });

async function sampleFields(control, startIndex, expanding) {
  const frames = await control.evaluate(async (button, index) => {
    const rows = [...document.querySelectorAll('.welcome-fields .welcome-row')].slice(
      index,
      index + 2,
    );
    const read = () =>
      rows.map((row) => ({
        height: row.querySelector('.welcome-row-clip').getBoundingClientRect().height,
        x: row.querySelector('input').getBoundingClientRect().x,
        transform: getComputedStyle(row.querySelector('.welcome-row-content')).transform,
        overflow: getComputedStyle(row.querySelector('.welcome-row-clip')).overflow,
      }));
    const result = [read()];
    button.click();
    await new Promise((done) => {
      const start = performance.now();
      const frame = (now) => {
        result.push(read());
        if (now - start < 620) requestAnimationFrame(frame);
        else done();
      };
      requestAnimationFrame(frame);
    });
    return result;
  }, startIndex);
  for (let i = 0; i < 2; i++) {
    const poses = frames.map((frame) => frame[i]);
    const peak = Math.max(...poses.map((pose) => pose.height));
    assert(peak > 42 && poses.some((pose) => pose.height > 1 && pose.height < peak - 1));
    assert(poses.every((pose) => pose.transform === 'none' && Math.abs(pose.x - poses[0].x) < 1));
    assert(poses.every((pose) => pose.overflow === 'visible'));
    assert.equal((expanding ? poses[0] : poses.at(-1)).height, 0);
  }
}

async function sampleCompletedAgenda(section) {
  const control = section.getByRole('checkbox', { name: '显示已完成' });
  for (const show of [true, false]) {
    const frames = await control.evaluate(async (toggle, title) => {
      const area = toggle.closest('.today-agenda, .daily-agenda');
      const result = [];
      toggle.click();
      await new Promise((done) => {
        const start = performance.now();
        const read = (now) => {
          const slot = area.querySelector('.agenda-deadline-slot');
          const card = [...area.querySelectorAll('.hour-event-position')].find((node) => node.textContent.includes(title));
          result.push({ height: slot?.offsetHeight ?? 0, opacity: card ? Number(getComputedStyle(card).opacity) : 0 });
          if (now - start < 440) requestAnimationFrame(read);
          else done();
        };
        requestAnimationFrame(read);
      });
      return result;
    }, completedTitle);
    const height = Math.max(...frames.map((frame) => frame.height));
    assert(height > 30 && frames.some((frame) => frame.height > 0 && frame.height < height));
    assert(frames.some((frame) => frame.opacity > 0 && frame.opacity < 1));
    assert.equal(frames.at(-1).opacity, show ? 1 : 0);
    assert.equal(frames.at(-1).height, show ? height : 0);
  }
  await control.evaluate(async (toggle) => {
    for (let i = 0; i < 4; i++) {
      toggle.click();
      await new Promise((done) => setTimeout(done, 35));
    }
  });
  await section.locator('.agenda-deadline-slot').waitFor({ state: 'detached' });
  assert(!(await control.isChecked()));
}

async function sampleMotionSwitch(control, enabled) {
  const frames = await control.evaluate(async (toggle) => {
    const thumb = toggle.querySelector('.squish-switch__thumb');
    const workspace = document.querySelector('.account-workspace');
    const read = () => {
      const { a: stretch, e: x } = new DOMMatrixReadOnly(getComputedStyle(thumb).transform);
      return { x, stretch, workspace: getComputedStyle(workspace).transform };
    };
    const result = [read()];
    toggle.click();
    await new Promise((done) => {
      const start = performance.now();
      const frame = (now) => {
        result.push(read());
        if (now - start < 580) requestAnimationFrame(frame);
        else done();
      };
      requestAnimationFrame(frame);
    });
    return result;
  });
  const from = frames[0].x;
  const to = frames.at(-1).x;
  assert(enabled ? to > from + 10 : to < from - 10);
  assert(frames.some(({ x }) => x > Math.min(from, to) + 2 && x < Math.max(from, to) - 2));
  assert(frames.some(({ stretch }) => stretch > 1.01));
  assert(frames.every(({ workspace }) => workspace === 'none'));
  assert.equal(await control.getAttribute('aria-checked'), String(enabled));
}

try {
  await start();
  await button('开始迁移').waitFor();
  assert.equal(await dashboard().count(), 0);
  assert.equal(
    (await call('workspace_read', { session: 'invalid', operation: 'tasks', values: [] })).ok,
    false,
  );
  assert.equal((await call('plugin:sql|load', { db: 'sqlite:workbench.db' })).ok, false);
  const canvas = welcome().locator('canvas');
  await canvas.waitFor();
  await page.waitForTimeout(650);
  await page.screenshot({ path: `${output}/account-setup.png` });
  await button('开始迁移').click();
  await fillAccount('FixtureOwner', firstPassword, true);
  await button('注册账户').click();
  const originalCodes = await codes();
  await waitForDashboard();
  await page.waitForFunction(() => window.accountEntrances.includes('account-workspace'));
  const firstSession = (await invoke('auth_bootstrap')).login;
  const firstToken = firstSession.token;
  const ownerUid = firstSession.profile.uid;
  const originalDirectory = await invoke('data_directory', { session: firstToken });
  assert.equal((await business(firstToken, 'tasks')).length, snapshot.tasks.length);
  assert.equal((await business(firstToken, 'theme'))[0].value, 'dark');
  assert.equal((await business(firstToken, 'conversations'))[0].id, conversation);
  assert.equal(
    JSON.parse(await invoke('workspace_read_backup', { session: firstToken, path: legacyJson }))
      .version,
    1,
  );
  assert.equal((await readdir(join(dataDir, 'legacy-backups'))).length, 1);

  const nav = page.getByRole('navigation', { name: '主要导航' });
  const completed = dashboard().getByRole('checkbox', { name: '显示已完成' });
  await sampleCompletedAgenda(dashboard().locator('.today-agenda'));
  await completed.check();
  await nav.getByRole('button', { name: '日程', exact: true }).click();
  await sampleCompletedAgenda(page.locator('.schedule-page .daily-agenda'));
  await nav.getByRole('button', { name: '总览', exact: true }).click();
  assert(await completed.isChecked());
  await completed.uncheck();
  await nav.getByRole('button', { name: '日程', exact: true }).click();
  await nav.getByRole('button', { name: '总览', exact: true }).click();
  assert(!(await completed.isChecked()));
  await profile();
  await page.getByRole('button', { name: /^显示名称 / }).click();
  const nameEditor = page.getByRole('dialog', { name: '修改显示名称' });
  await nameEditor.getByLabel('显示名称').fill('离线测试账户');
  await nameEditor.getByRole('button', { name: '保存资料' }).click();
  await nameEditor.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: /^账户名称 / }).click();
  const usernameEditor = page.getByRole('dialog', { name: '修改账户名称' });
  await usernameEditor.getByLabel('账户名称', { exact: true }).fill('OwnerRenamed');
  await button('保存资料').click();
  await usernameEditor.waitFor({ state: 'hidden' });
  await page.locator('.sidebar-account-name').filter({ hasText: 'OwnerRenamed' }).waitFor();
  assert.equal((await invoke('auth_bootstrap')).login.profile.uid, ownerUid);
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 80;
    canvas.height = 40;
    const context = canvas.getContext('2d');
    context.fillStyle = '#3490ad';
    context.fillRect(0, 0, 80, 40);
    context.fillStyle = '#173456';
    context.fillRect(0, 0, 40, 40);
    return canvas.toDataURL().split(',')[1];
  });
  await page.getByLabel('头像图片').setInputFiles({
    name: 'fixture.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  });
  const avatarDialog = page.getByRole('dialog', { name: '调整头像' });
  await avatarDialog.waitFor();
  const slider = avatarDialog.getByRole('slider', { name: '缩放' });
  const preview = avatarDialog.locator('canvas');
  await slider.press('ArrowRight');
  assert(Number(await slider.inputValue()) > 1);
  await preview.hover();
  await page.mouse.wheel(0, -250);
  await page.waitForFunction(
    () => Number(document.querySelector('.avatar-slider input').value) > 1.2,
  );
  const beforeDrag = await preview.evaluate((element) => element.toDataURL());
  const avatarRect = await preview.boundingBox();
  const x = avatarRect.x + avatarRect.width / 2;
  const y = avatarRect.y + avatarRect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y, { steps: 4 });
  await page.mouse.up();
  assert.notEqual(await preview.evaluate((element) => element.toDataURL()), beforeDrag);
  await button('重置').click();
  await page.waitForFunction(() => document.querySelector('.avatar-slider input').value === '1');
  await avatarDialog
    .getByLabel('更换头像图片')
    .setInputFiles({
      name: 'replacement.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png, 'base64'),
    });
  await avatarDialog.locator('.modal-surface').screenshot({ path: `${output}/avatar-crop.png` });
  await button('保存头像').click();
  await avatarDialog.waitFor({ state: 'hidden' });
  await page.locator('.sidebar-account img').waitFor();
  assert((await readFile(join(originalDirectory, 'avatar.png'))).length > 0);
  assert.equal((await call('auth_avatar', { session: firstToken, data: 'aGVsbG8=' })).ok, false);
  const recoveryRow = page.locator('.profile-row').filter({ hasText: '账户恢复码' });
  await recoveryRow.hover();
  assert.equal(await recoveryRow.evaluate((row) => getComputedStyle(row).borderRadius), '10px');
  await page.screenshot({ path: `${output}/authenticated-profile.png` });
  await page.getByRole('button', { name: '登录密码 修改密码' }).click();
  const passwordEditor = page.getByRole('dialog', { name: '修改密码' });
  await passwordEditor.getByLabel('当前密码').fill(firstPassword);
  await passwordEditor.getByLabel('新密码', { exact: true }).fill(changedPassword);
  await passwordEditor.getByLabel('确认新密码').fill(changedPassword);
  await button('保存新密码').click();
  const savedPassword = page.getByText('密码已修改，已撤销记住的登录状态', { exact: true });
  const passwordError = passwordEditor.getByRole('alert');
  await savedPassword.or(passwordError).waitFor();
  assert.equal(await passwordError.count(), 0, await passwordError.allTextContents());
  await passwordEditor.waitFor({ state: 'hidden' });

  const jsonPath = join(sandbox, 'exported.json');
  await invoke('workspace_write_backup', { session: firstToken, path: jsonPath });
  const exported = JSON.parse(
    await invoke('workspace_read_backup', { session: firstToken, path: jsonPath }),
  );
  assert.equal(exported.version, 1);
  assert.equal(exported.tasks.length, snapshot.tasks.length);
  assert(!('accounts' in exported || 'assistant_messages' in exported));
  const invalid = structuredClone(exported);
  invalid.tasks[0].project_id = randomUUID();
  assert.equal(
    (await call('restore_snapshot', { session: firstToken, snapshot: invalid })).ok,
    false,
  );
  assert.deepEqual(
    await business(firstToken, 'tasks'),
    exported.tasks
      .slice()
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
  );
  await logout();
  assert.equal(
    (await call('workspace_read', { session: firstToken, operation: 'tasks', values: [] })).ok,
    false,
  );

  await button('注册').click();
  await fillAccount('ownerRenamed', secondPassword, true);
  await button('注册账户').click();
  await welcome().getByText('该用户名已被使用').waitFor();
  await fillAccount('SecondOwner', secondPassword, true);
  await button('注册账户').click();
  await codes();
  await waitForDashboard();
  const second = (await invoke('auth_bootstrap')).login;
  assert.notEqual(second.profile.uid, ownerUid);
  for (const operation of ['projects', 'tasks', 'schedules', 'theme', 'conversations']) {
    assert.equal((await business(second.token, operation)).length, 0);
  }
  assert.equal(second.profile.avatar, null);
  assert.equal(
    (await call('assistant_operations', { session: firstToken, conversationId: conversation })).ok,
    false,
  );
  assert.equal((await call('assistant_key_status', { session: second.token })).value, false);
  assert.equal((await call('restore_snapshot', { session: firstToken, snapshot })).ok, false);
  const backup = await invoke('restore_snapshot', { session: second.token, snapshot });
  const preRestore = JSON.parse(await readFile(backup, 'utf8'));
  assert.equal(preRestore.tasks.length, 0);
  assert.equal((await business(second.token, 'tasks')).length, snapshot.tasks.length);
  const renamedTask = { ...exported.tasks[0], title: '另一个账户的任务标题' };
  await invoke('workspace_save', { session: second.token, table: 'tasks', record: renamedTask });
  assert.equal(
    (await business(second.token, 'tasks')).find((task) => task.id === renamedTask.id).title,
    renamedTask.title,
  );
  assert.equal(
    JSON.parse(await invoke('workspace_read_backup', { session: second.token, path: backup })).tasks
      .length,
    0,
  );
  assert.equal(
    (await call('workspace_read_backup', { session: second.token, path: legacyJson })).ok,
    false,
  );
  await logout();

  await sampleFields(button('登录'), 0, true);
  await fillAccount('OwnerRenamed', firstPassword);
  await button('登录工作台').click();
  await welcome().getByText('账户名称或密码不正确').waitFor();
  const rememberBox = welcome().getByRole('checkbox', { name: /记住登录状态/ });
  assert(
    await rememberBox.evaluate((input) => {
      const box = input.getBoundingClientRect();
      const text = input.nextElementSibling.getBoundingClientRect();
      return (
        box.width === 15 && box.height === 15 && text.height <= 17 && text.left - box.right <= 8
      );
    }),
  );
  await sampleFields(button('忘记密码'), 2, true);
  await sampleFields(button('返回'), 2, false);
  await button('忘记密码').click();
  await welcome().getByLabel('账户名称', { exact: true }).fill('OwnerRenamed');
  await welcome().getByLabel('恢复码', { exact: true }).fill(originalCodes[0]);
  await welcome().getByLabel('新密码', { exact: true }).fill(recoveredPassword);
  await welcome().getByLabel('确认密码', { exact: true }).fill(recoveredPassword);
  await button('重设密码').click();
  const newCodes = await codes();
  assert.notDeepEqual(newCodes, originalCodes);
  assert.equal(
    (
      await call('auth_recover', {
        username: 'OwnerRenamed',
        code: originalCodes[0],
        password: randomUUID(),
      })
    ).ok,
    false,
  );
  await fillAccount('OwnerRenamed', recoveredPassword);
  await welcome()
    .getByRole('checkbox', { name: /记住登录状态/ })
    .check();
  await button('登录工作台').click();
  await waitForDashboard();
  await stop();
  await start();
  await waitForDashboard();
  const remembered = (await invoke('auth_bootstrap')).login;
  assert.equal(remembered.profile.uid, ownerUid);
  assert.equal((await business(remembered.token, 'conversations')).length, 1);
  assert.equal(
    (await business(remembered.token, 'tasks')).find((task) => task.id === renamedTask.id).title,
    exported.tasks[0].title,
  );
  await profile();
  await button('恢复默认头像').click();
  await page.locator('.sidebar-account img').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: '账户恢复码 查看与管理' }).click();
  await page.getByLabel('输入密码以生成恢复码').fill(recoveredPassword);
  await button('生成新的恢复码').click();
  const rotatedCodes = await codes();
  assert.notDeepEqual(rotatedCodes, newCodes);
  await logout();
  assert.equal(
    (
      await call('auth_recover', {
        username: 'OwnerRenamed',
        code: newCodes[0],
        password: randomUUID(),
      })
    ).ok,
    false,
  );
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal(
      (
        await call('auth_login', {
          username: 'MissingUser',
          password: randomUUID(),
          remember: false,
        })
      ).ok,
      false,
    );
  }
  assert.match(
    (await call('auth_login', { username: 'MissingUser', password: randomUUID(), remember: false }))
      .error,
    /尝试次数过多/,
  );
  await stop();
  await start();
  await button('登录').waitFor();
  assert.equal(await dashboard().count(), 0);
  await login('OwnerRenamed', recoveredPassword);
  const final = (await invoke('auth_bootstrap')).login;
  assert.equal((await business(final.token, 'projects')).length, exported.projects.length);
  await button('设置').click();
  const lessMotion = page.getByRole('switch', { name: '减少动画效果' });
  await lessMotion.scrollIntoViewIfNeeded();
  await page.locator('.account-workspace[data-entering]').waitFor({ state: 'detached' });
  const entranceCount = await page.evaluate(() => window.accountEntrances.length);
  await sampleMotionSwitch(lessMotion, true);
  await sampleMotionSwitch(lessMotion, false);
  assert.equal(await page.evaluate(() => window.accountEntrances.length), entranceCount);
  await lessMotion.focus();
  await page.keyboard.press('Space');
  assert.equal(await lessMotion.getAttribute('aria-checked'), 'true');
  const color = await lessMotion.evaluate((control) => getComputedStyle(control).getPropertyValue('--primary').trim());
  assert(color);
  await page.screenshot({ path: `${output}/motion-setting.png` });
  const reducedFrames = await button('总览').evaluate(async (navButton) => {
    const frames = [];
    navButton.click();
    await new Promise((done) => {
      const start = performance.now();
      const read = (now) => {
        const panel = document.querySelector('[data-page="dashboard"][data-present="true"]');
        if (panel) {
          const style = getComputedStyle(panel);
          frames.push({ transform: style.transform, opacity: Number(style.opacity), clip: style.clipPath });
        }
        if (now - start < 200) requestAnimationFrame(read);
        else done();
      };
      requestAnimationFrame(read);
    });
    return frames;
  });
  assert(reducedFrames.some((frame) => frame.opacity > 0 && frame.opacity < 1));
  assert(reducedFrames.every((frame) => frame.transform === 'none' && frame.clip === 'none'));
  assert.equal(reducedFrames.at(-1).opacity, 1);
  await page.emulateMedia({ colorScheme: 'dark' });
  await invoke('plugin:window|set_background_color', { label: 'main', value: '#101319' });
  await invoke('plugin:webview|set_webview_background_color', { label: 'main', value: '#101319' });
  await logout();
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--account-cover').trim()), '#101319');
  assert(await page.locator('html[data-reduce-motion]').count());
  assert.equal(
    createHash('sha256')
      .update(await readFile(join(dataDir, 'workbench.db')))
      .digest('hex'),
    originalHash,
  );
  assert.deepEqual(issues, []);
  assert.deepEqual([...external], []);
  await stop();
  await start();
  await button('登录').waitFor();
  assert.equal(await page.locator('html[data-reduce-motion]').count(), 1);
  console.log(
    'Windows Tauri offline: account setup, migrated scope, unrelated account isolation, credentials, remembered restart, recovery, avatars, JSON rollback, and login rate limit passed.',
  );
} catch (error) {
  console.error('Account smoke failed at', page?.url(), error.message);
  throw error;
} finally {
  if (browser) await stop().catch(() => {});
  if (child?.exitCode === null) child.kill();
}
