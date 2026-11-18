import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';

const output = 'artifacts/account-ui';
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), 'workbench-account-webview-'));
const databasePath = join(profile, 'fixture.db');
const migrations = resolve('src-tauri/migrations');
const fixture = new DatabaseSync(databasePath);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) {
  fixture.exec(await readFile(join(migrations, name), 'utf8'));
}
fixture.close();
const child = spawn(resolve('src-tauri/target/debug/local-workbench.exe'), [], {
  windowsHide: true,
  stdio: 'ignore',
  env: {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19383',
  },
});
let browser, page;
try {
  for (let attempt = 0; attempt < 35; attempt++) {
    try {
      browser = await chromium.connectOverCDP('http://127.0.0.1:19383', { timeout: 800 });
      break;
    } catch {
      if (child.exitCode !== null) throw new Error('Native window exited before startup.');
      await new Promise((done) => setTimeout(done, 350));
    }
  }
  assert(browser, 'Native WebView2 did not become available.');
  page = browser.contexts()[0].pages()[0];
  const issues = [];
  const external = new Set();
  page.on('pageerror', (error) => issues.push(error.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'ipc.localhost', 'tauri.localhost'].includes(url.hostname)) {
      external.add(url.origin);
      return route.abort();
    }
    return route.continue();
  });
  // Keep theme writes in the migrated fixture. The app still uses the native Tauri SQL plugin.
  let fixtureIntercepts = 0;
  await page.route(/\/src\/data\/repository\.ts(?:\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const database = /Database\.load\(["']sqlite:workbench\.db["']\)/;
    assert(database.test(source), 'The fixture could not replace the live database path.');
    const connection = `sqlite:${databasePath.replaceAll('\\', '/')}`;
    fixtureIntercepts++;
    await route.fulfill({
      response,
      body: source.replace(database, `Database.load(${JSON.stringify(connection)})`),
    });
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.reload();
  const welcome = page.locator('.workbench-welcome');
  const canvas = welcome.locator('canvas');
  const next = welcome.getByRole('button', { name: '继续使用本地模式' });
  const continueLocal = async () => {
    await next.click();
    await welcome.waitFor({ state: 'detached' });
    const notice = page.getByRole('dialog', { name: '日程时间已过' });
    await notice.waitFor({ timeout: 1800 }).catch(() => {});
    if (await notice.isVisible()) await notice.getByRole('button', { name: '暂不处理' }).click();
  };
  await welcome.getByRole('heading', { name: '欢迎回来', exact: true }).waitFor();
  assert(fixtureIntercepts > 0, 'The test must use its own database before editing appearance.');
  const themeToggle = welcome.locator('.welcome-theme-toggle');
  const waitForTheme = (theme) =>
    page.waitForFunction((value) => document.documentElement.dataset.theme === value, theme);
  const themeFade = async (button, scheme) => {
    await button.click();
    await waitForTheme(scheme);
    await page.waitForFunction(() => {
      const oldPage = getComputedStyle(document.documentElement, '::view-transition-old(root)');
      return oldPage.animationName === 'theme-crossfade' && Number(oldPage.opacity) < 0.95;
    });
    const timing = await page.evaluate(async () => {
      const animation = document
        .getAnimations()
        .find((item) => item.animationName === 'theme-crossfade');
      const root = document.documentElement;
      const { animationDuration: duration, animationTimingFunction: easing } = getComputedStyle(
        root,
        '::view-transition-old(root)',
      );
      const { animationName: geometry } = getComputedStyle(root, '::view-transition-group(root)');
      await animation.finished;
      return { duration, easing, geometry };
    });
    assert.deepEqual(timing, {
      duration: '0.48s',
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      geometry: 'none',
    });
  };
  const savedTheme = () => {
    const connection = new DatabaseSync(databasePath, { readOnly: true });
    try {
      return connection.prepare("SELECT value FROM settings WHERE key='theme'").get()?.value;
    } finally {
      connection.close();
    }
  };
  await waitForTheme('light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await waitForTheme('dark');
  assert.equal(savedTheme(), undefined, 'Following the system should not write a preference.');
  await page.emulateMedia({ colorScheme: 'light' });
  await waitForTheme('light');
  const titlebar = page.getByRole('banner', { name: '窗口标题栏' });
  const minimize = titlebar.getByRole('button', { name: '最小化窗口' });
  const maximize = titlebar.getByRole('button', { name: '最大化窗口' });
  const restoreWindow = titlebar.getByRole('button', { name: '还原窗口' });
  const close = titlebar.getByRole('button', { name: '关闭窗口' });
  await Promise.all([minimize.waitFor(), maximize.waitFor(), close.waitFor()]);
  await maximize.click();
  await restoreWindow.waitFor();
  await restoreWindow.click();
  await maximize.waitFor();
  assert(await page.locator('.app-shell').evaluate((element) => element.inert));
  await page.keyboard.press('Control+n');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  const initial = await canvas.evaluate((element) => ({
    width: element.width,
    height: element.height,
  }));
  assert(initial.width > 300 && initial.height > 200 && initial.width * initial.height < 1_424_000);
  const view = { width: 1380, height: 920 };
  await page.setViewportSize(view);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${output}/welcome.png` });
  const frameA = await canvas.screenshot();
  const intervals = await page.evaluate(
    () =>
      new Promise((done) => {
        const samples = [];
        let last;
        function sample(now) {
          if (last !== undefined) samples.push(now - last);
          last = now;
          if (samples.length < 120) requestAnimationFrame(sample);
          else done(samples.sort((a, b) => a - b));
        }
        requestAnimationFrame(sample);
      }),
  );
  const frameB = await canvas.screenshot();
  assert(!frameA.equals(frameB), 'The particle background did not change.');
  assert(intervals[114] < 50, 'WebView2 frame callbacks show sustained gaps.');
  const name = welcome.getByRole('textbox', { name: '账户名称' });
  assert.equal(await name.count(), 0);
  const logo = welcome.locator('.welcome-mark');
  const logoBrightness = () =>
    logo.evaluate(async (image) => {
      await image.decode();
      const surface = document.createElement('canvas');
      surface.width = surface.height = 64;
      const context = surface.getContext('2d');
      context.drawImage(image, 0, 0, 64, 64);
      return context.getImageData(2, 30, 1, 1).data[0];
    });
  assert((await logoBrightness()) < 80, 'Welcome mark should use the dark outline on white.');
  const beforeLogo = (await logo.boundingBox()).y;
  const beforeButton = (await welcome.locator('.welcome-submit').boundingBox()).y;
  await welcome.getByRole('button', { name: '登录', exact: true }).click();
  await name.waitFor();
  await page.waitForTimeout(650);
  assert((await logo.boundingBox()).y < beforeLogo - 30, 'Logo did not move up');
  assert(
    (await welcome.locator('.welcome-submit').boundingBox()).y > beforeButton,
    'Login button did not move down',
  );
  await page.screenshot({ path: `${output}/login.png` });
  assert(!(await name.evaluate((element) => element === document.activeElement)));
  await name.click();
  await page.waitForTimeout(230);
  const focus = await name.evaluate((element) => {
    const style = getComputedStyle(element);
    return { outline: style.outlineStyle, glow: style.boxShadow };
  });
  assert.equal(focus.outline, 'none');
  assert.notEqual(focus.glow, 'none');
  await name.fill('示例账户');
  await themeFade(themeToggle, 'dark');
  assert.equal(await themeToggle.getAttribute('aria-label'), '切换到浅色模式');
  assert.equal(await name.inputValue(), '示例账户', 'Changing theme erased the form.');
  assert((await logoBrightness()) > 180, 'Welcome mark should use a light outline in dark mode.');
  assert.equal(savedTheme(), 'dark');
  assert.equal(
    await welcome.evaluate((element) => getComputedStyle(element).backgroundColor),
    'rgb(16, 19, 25)',
  );
  await page.screenshot({ path: `${output}/login-dark.png` });
  const password = welcome.getByLabel('密码', { exact: true });
  await password.fill('fixture-only');
  await welcome.getByRole('button', { name: '显示密码' }).click();
  assert.equal(await password.getAttribute('type'), 'text');
  await welcome.getByRole('button', { name: '隐藏密码' }).click();
  assert.equal(await password.getAttribute('type'), 'password');
  await password.press('Enter');
  assert.match(await welcome.getByRole('status').innerText(), /登录暂未开放/);
  const copyFrames = await welcome.evaluate(async (element) => {
    const register = element.querySelector('.welcome-switch');
    const title = element.querySelector('#welcome-title');
    const samples = [];
    const start = performance.now();
    register.click();
    await new Promise((done) => {
      const record = (now) => {
        const nodes = [...title.querySelectorAll('[data-welcome-text]')];
        samples.push({
          text: nodes[0]?.textContent,
          opacity: nodes[0] ? Number(getComputedStyle(nodes[0]).opacity) : null,
          count: nodes.length,
          height: title.offsetHeight,
        });
        if (now - start < 780) requestAnimationFrame(record);
        else done();
      };
      requestAnimationFrame(record);
    });
    return samples;
  });
  assert(
    copyFrames.every(({ count }) => count <= 1),
    'Titles overlapped during the handoff.',
  );
  assert.equal(new Set(copyFrames.map(({ height }) => height)).size, 1, 'Title height shifted.');
  for (const text of ['欢迎回来', '创建账户']) {
    assert(
      copyFrames.some(
        (frame) => frame.text === text && frame.opacity > 0.03 && frame.opacity < 0.97,
      ),
      `${text} switched without an opacity transition.`,
    );
  }
  assert.equal(copyFrames.at(-1).text, '创建账户');
  const confirmation = welcome.getByLabel('确认密码', { exact: true });
  await confirmation.waitFor();
  assert.equal(await name.inputValue(), '');
  assert.equal(await password.inputValue(), '');
  await name.fill('注册示例');
  await password.fill('fixture-only');
  await confirmation.fill('fixture-only');
  await welcome.getByRole('button', { name: '注册账户' }).click();
  assert.match(await welcome.getByRole('status').innerText(), /注册暂未开放/);
  await page.waitForTimeout(550);
  await page.screenshot({ path: `${output}/register.png` });
  const sampleFields = (action) =>
    welcome.evaluate(async (element, action) => {
      const rows = [...element.querySelectorAll('.welcome-fields .welcome-row')];
      const inputs = rows.map((row) => row.querySelector('input'));
      const clip = rows.map((row) => row.querySelector('.welcome-row-clip'));
      const content = rows.map((row) => row.querySelector('.welcome-row-content'));
      const measure = () =>
        inputs.map((input, index) => {
          const { x, y, width } = input.getBoundingClientRect();
          return {
            x,
            y,
            width,
            mounted: input.isConnected,
            height: clip[index].getBoundingClientRect().height,
            opacity: Number(getComputedStyle(content[index]).opacity),
          };
        });
      const before = measure();
      const frames = [];
      const start = performance.now();
      element.querySelector(action).click();
      await new Promise((done) => {
        const capture = (now) => {
          frames.push(measure());
          if (now - start < 590) requestAnimationFrame(capture);
          else done();
        };
        requestAnimationFrame(capture);
      });
      return { before, frames };
    }, action);
  for (const [from, to, action] of [
    ['register', 'login', '.welcome-switch'],
    ['login', 'register', '.welcome-switch'],
    ['register', 'intro', '.welcome-helper button'],
    ['login', 'intro', '.welcome-helper button'],
  ]) {
    const label = `${from} → ${to}`;
    if (from === 'login' && to === 'intro') {
      await welcome.getByRole('button', { name: '登录', exact: true }).click();
      await page.waitForTimeout(550);
    }
    const { before, frames } = await sampleFields(action);
    assert.equal(await welcome.locator('.welcome-content').getAttribute('data-mode'), to);
    for (const [index, first] of before.entries()) {
      const poses = frames.map((frame) => frame[index]);
      assert(
        poses.every(
          (pose) =>
            pose.mounted &&
            Math.abs(pose.x - first.x) < 1 &&
            Math.abs(pose.width - first.width) < 1,
        ),
        `${label}: input ${index} was remounted or jumped horizontally`,
      );
      const last = poses.at(-1);
      if (first.height > 0 && last.height === 0) {
        assert(
          poses.some(({ height }) => height > 1 && height < first.height - 1),
          `${label}: input ${index} collapsed in one frame`,
        );
        assert(
          poses.some(({ opacity }) => opacity > 0.03 && opacity < 0.97),
          `${label}: input ${index} did not fade out`,
        );
      } else if (first.height > 0 && last.height > 0) {
        assert(
          poses.every(({ opacity }) => opacity === 1),
          `${label}: shared input ${index} blinked`,
        );
        assert(
          poses.every(
            ({ y }) => y >= Math.min(first.y, last.y) - 1 && y <= Math.max(first.y, last.y) + 1,
          ),
          `${label}: shared input ${index} overshot its vertical path`,
        );
      }
    }
  }
  await welcome.getByRole('button', { name: '登录', exact: true }).click();
  await welcome.getByRole('button', { name: '返回', exact: true }).click();
  await welcome.getByRole('button', { name: '注册', exact: true }).click();
  await confirmation.waitFor();
  await page.waitForTimeout(550);
  assert.equal(await confirmation.count(), 1);
  assert.equal(
    await page.evaluate(() => localStorage.getItem('local-workbench:continue-locally')),
    null,
  );
  await page.setViewportSize({ width: 360, height: 480 });
  await next.scrollIntoViewIfNeeded();
  assert(await welcome.evaluate((element) => element.scrollWidth <= element.clientWidth));
  await page.screenshot({ path: `${output}/welcome-narrow.png` });
  await page.setViewportSize(view);
  await continueLocal();
  await page.locator('.dashboard-page').waitFor();
  await waitForTheme('dark');
  assert.equal(
    await page.evaluate(() => localStorage.getItem('local-workbench:continue-locally')),
    '1',
  );
  const account = page.getByRole('button', { name: '个人资料', exact: true });
  const nameLabel = account.locator('.sidebar-account-name');
  const expand = page.getByRole('button', { name: '展开侧边栏' });
  if (await expand.isVisible()) await expand.click();
  await nameLabel.waitFor();
  await account.click();
  await page.getByRole('heading', { name: '个人资料' }).waitFor();
  assert.equal(await account.getAttribute('aria-current'), 'page');
  await page.waitForTimeout(480);
  await page.screenshot({
    path: `${output}/profile.png`,
    style: '.sidebar-project, .nav-count { visibility: hidden !important; }',
  });
  await page.getByRole('button', { name: '收起侧边栏' }).click();
  await nameLabel.waitFor({ state: 'hidden' });
  await page.waitForTimeout(430);
  const centerOffset = await account.evaluate((element) => {
    const avatar = element.querySelector('.account-avatar').getBoundingClientRect();
    const button = element.getBoundingClientRect();
    return Math.abs(avatar.x + avatar.width / 2 - button.x - button.width / 2);
  });
  assert(centerOffset < 2, 'Collapsed profile avatar is not centered.');
  await page.setViewportSize({ width: 360, height: 480 });
  await page.waitForTimeout(460);
  assert(await account.isVisible());
  assert(!(await nameLabel.isVisible()));
  assert(
    await account.evaluate((element) => {
      const avatar = element.querySelector('.account-avatar').getBoundingClientRect();
      const sidebar = element.closest('.sidebar').getBoundingClientRect();
      return Math.abs(avatar.x + avatar.width / 2 - sidebar.x - sidebar.width / 2) < 2;
    }),
  );
  await page.setViewportSize(view);
  await page.getByRole('button', { name: /外观设置/ }).click();
  await page.getByRole('heading', { name: '外观', exact: true }).waitFor();
  const darkOption = page.getByRole('button', { name: '深色', exact: true });
  const lightOption = page.getByRole('button', { name: '浅色', exact: true });
  const systemOption = page.getByRole('button', { name: '跟随系统', exact: true });
  assert.equal(await darkOption.getAttribute('aria-pressed'), 'true');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => {
    const root = document.documentElement;
    const options = [...document.querySelectorAll('.theme-option')];
    const samples = { themeWrites: 0, frames: 0, dimmed: false, animated: false };
    const observer = new MutationObserver((records) => (samples.themeWrites += records.length));
    observer.observe(root, { attributeFilter: ['data-theme'] });
    let frame;
    const read = () => {
      samples.frames++;
      samples.dimmed ||= options.some(
        (option) => option.disabled || getComputedStyle(option).opacity !== '1',
      );
      samples.animated ||= root.matches(':active-view-transition-type(color-scheme)');
      frame = requestAnimationFrame(read);
    };
    frame = requestAnimationFrame(read);
    window.finishThemeAudit = () => {
      samples.themeWrites += observer.takeRecords().length;
      observer.disconnect();
      cancelAnimationFrame(frame);
      return samples;
    };
  });
  for (const [button, preference] of [
    [systemOption, 'system'],
    [darkOption, 'dark'],
    [systemOption, 'system'],
    [darkOption, 'dark'],
  ]) {
    await button.click();
    await page
      .locator(`.theme-option[aria-pressed="true"]`)
      .filter({ hasText: preference === 'dark' ? '深色' : '跟随系统' })
      .waitFor();
    assert.equal(savedTheme(), preference);
  }
  const { frames, ...unchanged } = await page.evaluate(() => window.finishThemeAudit());
  assert(frames > 0);
  assert.deepEqual(unchanged, { themeWrites: 0, dimmed: false, animated: false });
  await page.screenshot({ path: `${output}/settings-dark.png` });
  await themeFade(lightOption, 'light');
  assert.equal(savedTheme(), 'light');
  const nav = page.getByRole('navigation', { name: '主要导航' });
  for (const [label, locator] of [
    ['任务与项目', '.tasks-page'],
    ['日程', '.schedule-page'],
    ['工作台助手', '.assistant-main'],
    ['总览', '.dashboard-page'],
  ]) {
    await nav.getByRole('button', { name: label, exact: true }).click();
    await page.locator(locator).waitFor();
  }
  await account.click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: '查看登录界面' }).click();
  await welcome.waitFor();
  await canvas.waitFor();
  assert.equal(await themeToggle.getAttribute('aria-label'), '切换到深色模式');
  assert(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
  await welcome.getByRole('button', { name: '注册', exact: true }).click();
  assert.equal(await welcome.locator('#welcome-title').innerText(), '创建账户');
  assert.equal(await welcome.locator('[data-welcome-text]').count(), 0);
  await page.waitForTimeout(120);
  const canvasPixels = () => canvas.evaluate((element) => element.toDataURL());
  const stillFrame = await canvasPixels();
  await page.waitForTimeout(250);
  assert(stillFrame === (await canvasPixels()), 'Reduced motion should keep particles static.');
  await themeToggle.click();
  await waitForTheme('dark');
  assert(
    !(await page.evaluate(() =>
      document.documentElement.matches(':active-view-transition-type(color-scheme)'),
    )),
  );
  const darkStillFrame = await canvasPixels();
  assert.notEqual(darkStillFrame, stillFrame, 'Theme changing did not repaint the canvas.');
  await page.waitForTimeout(250);
  assert.equal(await canvasPixels(), darkStillFrame, 'Dark particles should remain static.');
  await continueLocal();
  assert(await page.getByRole('heading', { name: '个人资料' }).isVisible());
  await page.reload();
  await page.locator('.dashboard-page').waitFor();
  await waitForTheme('dark');
  assert.equal(savedTheme(), 'dark');
  assert.equal(await welcome.count(), 0, 'Local choice did not survive reload.');
  await account.click();
  await page.getByRole('button', { name: '查看登录界面' }).click();
  await welcome.waitFor();
  await minimize.click();
  await page.waitForFunction(
    () => window.__TAURI_INTERNALS__.invoke('plugin:window|is_minimized', { label: 'main' }),
    null,
    { polling: 100, timeout: 5000 },
  );
  const exited = once(child, 'exit', { signal: AbortSignal.timeout(9000) });
  // The minimized WebView still accepts DOM evaluation, even though pointer input is hidden.
  const [exitCode] = await Promise.all([
    exited.then(([code]) => code),
    close.evaluate((button) => {
      setTimeout(() => button.click(), 0);
    }),
  ]);
  assert.equal(exitCode, 0, 'The welcome close button did not exit the native app.');
  assert.deepEqual(issues, []);
  assert.deepEqual([...external], []);
  const metrics = { medianFrameMs: intervals[60], p95FrameMs: intervals[114] };
  await writeFile(`${output}/result.json`, JSON.stringify(metrics, null, 2));
  console.log(
    'Windows WebView2: theme fade, same-color preferences, welcome window controls, account transitions, and core pages passed.',
    metrics,
  );
} finally {
  if (page && !page.isClosed()) {
    await page
      .getByRole('button', { name: '关闭窗口' })
      .click({ noWaitAfter: true })
      .catch(() => {});
  }
  if (child.exitCode === null) child.kill();
  await browser?.close().catch(() => {});
}
