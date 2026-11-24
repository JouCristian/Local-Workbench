import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, devices, webkit } from 'playwright';

const useWebKit = process.argv.includes('--webkit');
const server = process.env.WORKBENCH_TEST_ORIGIN
  ? undefined
  : await preview({ preview: { host: '127.0.0.1', port: 4179 } });
const origin =
  process.env.WORKBENCH_TEST_ORIGIN ?? `http://127.0.0.1:${server.httpServer.address().port}`;
let browser;

try {
  browser = useWebKit ? await webkit.launch() : await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext({
    ...devices[useWebKit ? 'iPhone 14' : 'Pixel 7'],
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  });
  if (useWebKit)
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'standalone', { value: true });
      Object.defineProperty(window, 'requestIdleCallback', { value: undefined });
    });
  // WebKit does not route fetches issued by a service-worker-controlled page through Playwright.
  await context.addInitScript(() => {
    const fetchNetwork = window.fetch.bind(window);
    window.fetch = async (url, options) => {
      if (url !== 'https://api.deepseek.com/chat/completions') return fetchNetwork(url, options);
      return new Response(await window.mockDeepSeek(options.body), {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.clock.setFixedTime(new Date('2026-11-24T08:15:00+08:00'));
  const nav = page.locator('.mobile-tab-bar');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const tab = (name) => nav.getByRole('button', { name, exact: true });
  const active = (name) =>
    page.locator(`.route-switch > [data-present="true"][data-page="${name}"]`);
  const go = async (tabName, routeName) => {
    await tab(tabName).tap();
    await active(routeName).waitFor();
  };
  const openIndependent = async () => {
    await active('dashboard').getByRole('button', { name: '任务与项目', exact: true }).tap();
    await active('library')
      .getByRole('button', { name: /^独立任务/ })
      .tap();
    await active('independent').waitFor();
  };
  const signIn = () => button('登录演示账户').tap();
  const signOut = async () => {
    await page.locator('.account-handoff').waitFor({ state: 'hidden' });
    await go('我的', 'profile');
    await button('退出登录').tap();
    await button('确认退出').tap();
    await button('登录演示账户').waitFor();
  };

  await page.goto(origin);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  assert(await page.evaluate(async () => (await caches.match('/'))?.redirected === false));
  assert.equal(
    await page.locator('html').getAttribute('data-mobile-mode'),
    useWebKit ? 'standalone' : 'browser',
  );
  const manifest = await (await context.request.get(`${origin}/manifest.webmanifest`)).json();
  assert.equal(manifest.display, 'standalone');
  const png = await (await context.request.get(`${origin}/icons/apple-touch-icon.png`)).body();
  assert.equal(png.readUInt32BE(16), 180);
  assert.equal(png.readUInt32BE(20), 180);

  await signIn();
  await active('dashboard').waitFor();
  await page.locator('.account-handoff').waitFor({ state: 'hidden' });
  await active('dashboard')
    .getByRole('button', { name: /^今日安排/ })
    .waitFor();
  assert.equal(await active('dashboard').getByText('移动端交互测试', { exact: true }).count(), 0);
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(
      () =>
        Math.abs(
          document.querySelector('.mobile-tab-bar').getBoundingClientRect().bottom -
            visualViewport.height,
        ) < 2,
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
    assert((await tab('日程').boundingBox()).height >= 44);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await go('日程', 'schedule');
  await active('schedule').getByText('当天安排', { exact: true }).waitFor();
  assert.equal(await active('schedule').getByText('底栏第一轮体验', { exact: true }).count(), 0);
  await active('schedule')
    .getByRole('button', { name: /^已完成/ })
    .tap();
  await active('schedule').getByText('底栏第一轮体验', { exact: true }).waitFor();
  await active('schedule').getByText('复测主屏幕模式', { exact: true }).waitFor();
  await active('schedule').getByRole('button', { name: '查看当天时间轴' }).tap();
  await active('timeline').locator('.hour-timeline').waitFor();
  await active('timeline').getByRole('button', { name: '返回日程' }).tap();
  await active('schedule')
    .getByRole('button', { name: /^当天截止/ })
    .tap();
  await active('day-deadlines').getByText('检查主屏幕底栏', { exact: true }).waitFor();
  await active('day-deadlines').getByRole('button', { name: '返回日程' }).tap();
  await active('schedule').getByRole('button', { name: '查看月历', exact: true }).tap();
  await active('calendar').locator('.month-calendar').waitFor();
  await active('calendar').getByRole('button', { name: '查看年份' }).tap();
  await active('calendar').locator('.year-calendar').waitFor();

  await go('工作台', 'dashboard');
  await active('dashboard')
    .getByRole('button', { name: /^进行中的项目/ })
    .tap();
  await active('projects')
    .getByRole('button', { name: /^移动端交互测试/ })
    .tap();
  const stage = active('project').getByRole('button', { name: /第一轮体验/ });
  assert.equal(await stage.getAttribute('aria-expanded'), 'false');
  await stage.tap();
  await active('project').getByText('检查主屏幕底栏', { exact: true }).waitFor();
  await active('project').getByRole('button', { name: '返回项目' }).tap();
  await active('projects').getByRole('button', { name: '返回工作台' }).tap();
  await openIndependent();
  await active('independent').getByRole('button', { name: '新建任务', exact: true }).tap();
  let editor = page.getByRole('dialog');
  await editor.getByLabel('任务标题', { exact: true }).fill('手机验收新增任务');
  assert.equal(
    await editor.getByRole('button', { name: '任务属性' }).getAttribute('aria-expanded'),
    'false',
  );
  await editor.getByRole('button', { name: '保存任务', exact: true }).tap();
  await editor.waitFor({ state: 'hidden' });
  await active('independent').getByText('手机验收新增任务', { exact: true }).waitFor();

  await go('我的', 'profile');
  await active('profile').getByRole('button', { name: '设置', exact: true }).tap();
  assert.equal(
    await active('settings')
      .getByText(/IndexedDB/)
      .count(),
    0,
  );
  await active('settings').getByRole('button', { name: '关于与离线' }).tap();
  await active('about')
    .getByText(/IndexedDB/)
    .waitFor();
  await active('about').getByText('离线缓存：已就绪', { exact: true }).waitFor();
  assert(
    await active('about')
      .getByText(useWebKit ? '启动方式：独立 WebApp' : '启动方式：浏览器', { exact: true })
      .isVisible(),
  );

  await go('AI 助手', 'assistant');
  await active('assistant').getByRole('button', { name: '查看历史对话' }).tap();
  await active('assistant')
    .getByRole('button', { name: /^安排今天的复习/ })
    .waitFor();
  assert.equal(
    await active('assistant').getByRole('textbox', { name: '给 AI 助手的消息' }).count(),
    0,
  );
  await active('assistant').getByRole('button', { name: '返回当前对话' }).tap();
  await active('assistant')
    .getByRole('button', { name: /连接你的 DeepSeek/ })
    .tap();
  const apiKey = 'sk-mobile-test-fixture';
  await active('assistant').getByLabel('DeepSeek API Key', { exact: true }).fill(apiKey);
  await active('assistant').getByRole('button', { name: '保存密钥', exact: true }).tap();
  await active('assistant').getByText('已保存密钥', { exact: true }).waitFor();
  await active('assistant').getByRole('button', { name: '回到对话', exact: true }).tap();
  let createCalls = 0;
  let readCalls = 0;
  let receiptCalls = 0;
  await context.exposeFunction('mockDeepSeek', (body) => {
    const input = JSON.parse(body);
    const last = input.messages.at(-1);
    const user = input.messages.findLast((entry) => entry.role === 'user');
    const prompt = JSON.stringify(user?.content);
    const toolCall = (name, args) => ({
      tool_calls: [
        { index: 0, id: `test_${name}`, function: { name, arguments: JSON.stringify(args) } },
      ],
    });
    let delta;
    if (last.role === 'tool') {
      const result = JSON.parse(last.content);
      assert.equal(result.ok, true, result.error);
      if (last.tool_call_id === 'test_query_records') {
        assert.equal(result.data.records[0]?.title, '检查主屏幕底栏');
        assert.equal(result.data.records[0]?.facts.schedule_total, 3);
        delta = { content: '检查主屏幕底栏共有三次安排。' };
      } else {
        delta = { content: '已生成预览，请核对并确认。' };
      }
    } else if (prompt.includes('为我创建一个任务')) {
      createCalls++;
      delta = toolCall('prepare_operation', {
        title: '创建验收计划',
        actions: [
          {
            key: 'new-task',
            table: 'tasks',
            action: 'create',
            fields: { title: '助手确认后新增任务' },
          },
        ],
      });
    } else if (prompt.includes('这项任务安排了几次')) {
      assert(input.tools.some((entry) => entry.function.name === 'query_records'));
      readCalls++;
      delta = toolCall('query_records', { table: 'tasks', search: '检查主屏幕底栏' });
    } else {
      assert(
        input.messages.some(
          (entry) => entry.role === 'system' && entry.content.includes('"receipt":{"count":1'),
        ),
      );
      receiptCalls++;
      delta = { content: '已收到确认。' };
    }
    return `data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`;
  });
  const composer = active('assistant').getByRole('textbox', { name: '给 AI 助手的消息' });
  if (useWebKit) {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.waitForFunction(() => {
      const field = document.querySelector('textarea[aria-label="给 AI 助手的消息"]');
      const rect = field?.getBoundingClientRect();
      return rect && rect.right <= visualViewport.width && rect.bottom <= visualViewport.height;
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await composer.focus();
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', {
        configurable: true,
        get: () => innerHeight - 290,
      });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await nav.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => {
      const field = document.querySelector('textarea[aria-label="给 AI 助手的消息"]');
      return field?.getBoundingClientRect().bottom <= visualViewport.height + 1;
    });
    await page.evaluate(() => {
      delete visualViewport.height;
      document.activeElement.blur();
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await nav.waitFor();
  }
  await composer.fill('为我创建一个任务');
  await active('assistant').getByRole('button', { name: '发送消息', exact: true }).tap();
  const confirm = active('assistant').getByRole('button', { name: '确认并保存 1 项', exact: true });
  await confirm.waitFor().catch(async (error) => {
    console.error(
      'AI output:',
      await active('assistant').innerText(),
      'tool requests:',
      createCalls,
    );
    throw error;
  });
  await active('assistant').getByText('已生成预览，请核对并确认。', { exact: true }).waitFor();
  assert.equal(createCalls, 1);
  await confirm.tap();
  await active('assistant')
    .getByText(/已执行 1 项操作/)
    .waitFor();
  await active('assistant').getByText('已收到确认。', { exact: true }).waitFor();
  assert.equal(receiptCalls, 1);
  const read = active('assistant').locator('.assistant-context-toggle');
  if ((await read.getAttribute('aria-checked')) !== 'true') await read.tap();
  await composer.fill('这项任务安排了几次？');
  await active('assistant').getByRole('button', { name: '发送消息', exact: true }).tap();
  await active('assistant').getByText('检查主屏幕底栏共有三次安排。', { exact: true }).waitFor();
  assert.equal(readCalls, 1);
  await go('工作台', 'dashboard');
  await openIndependent();
  await active('independent').getByText('助手确认后新增任务', { exact: true }).waitFor();

  await signOut();
  await button('注册').tap();
  await page.getByLabel('账户名称', { exact: true }).fill('mobile-tester');
  await page.getByLabel('密码', { exact: true }).fill('Local-test-48');
  await page.getByLabel('确认密码', { exact: true }).fill('Local-test-48');
  await button('注册账户').tap();
  await button('我已保存恢复码').waitFor();
  assert.equal(await page.locator('.recovery-codes code').count(), 8);
  await button('我已保存恢复码').tap();
  await active('dashboard').waitFor();
  await page.locator('.account-handoff').waitFor({ state: 'hidden' });
  assert.equal(
    await active('dashboard').getByRole('button', { name: '移动端交互测试', exact: true }).count(),
    0,
  );
  await openIndependent();
  assert.equal(
    await active('independent').getByText('助手确认后新增任务', { exact: true }).count(),
    0,
  );
  await signOut();
  await signIn();
  await active('dashboard').waitFor();

  await context.setOffline(true);
  await page.reload();
  await active('dashboard').waitFor();
  await signOut();
  await signIn();
  await active('dashboard').waitFor();
  await page.locator('.account-handoff').waitFor({ state: 'hidden' });
  await openIndependent();
  await active('independent').getByText('手机验收新增任务', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    `PASS ${useWebKit ? 'WebKit / standalone' : 'Chromium / browser'}: viewport, drill-downs, demo login, account isolation, task persistence, AI history/query/confirmation, offline restart`,
  );
} finally {
  await browser?.close();
  if (server) await new Promise((resolve) => server.httpServer.close(resolve));
}
