import assert from 'node:assert/strict';

const fixtureKey = 'sk-local-workbench-test-fixture';
const endpoint = 'https://api.deepseek.com/chat/completions';
const historyKey = 'workbench:mobile-assistant-deepseek:v1';
const demoKey = 'workbench:mobile-assistant-demo:v1';
const data = (value) => `data: ${JSON.stringify(value)}\r\n\r\n`;
const delta = (content) => data({ choices: [{ delta: { content } }] });
const stop = data({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\r\n\r\n';

export async function checkLiveAssistant(browser, origin, options) {
  const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
  const requests = [];
  let releaseHold;
  const heldReply = new Promise((resolve) => {
    releaseHold = resolve;
  });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.route(endpoint, async (route) => {
      const request = route.request();
      const headers = await request.allHeaders();
      const input = request.postDataJSON();
      requests.push({ input, authorized: headers.authorization === `Bearer ${fixtureKey}` });
      if (headers.authorization !== `Bearer ${fixtureKey}`) {
        await route.fulfill({ status: 401, json: { error: { message: 'upstream details' } } });
        return;
      }
      const prompt = input.messages.at(-1).content;
      if (prompt === '等待后停止') await heldReply;
      const body =
        prompt === '测试流中断'
          ? delta('已接收的部分')
          : delta('这是') + delta('真实链路测试回复。') + stop;
      await route
        .fulfill({ contentType: 'text/event-stream; charset=utf-8', body })
        .catch((error) => {
          if (prompt !== '等待后停止') throw error;
        });
    });
    const button = (name) => page.getByRole('button', { name, exact: true });
    const field = page.getByRole('textbox', { name: '输入消息' });
    const dialog = page.getByRole('dialog');
    const read = (name = historyKey) =>
      page.evaluate((name) => JSON.parse(localStorage.getItem(name)), name);
    async function send(prompt) {
      await field.fill(prompt);
      await button('发送消息').tap();
    }
    async function swipe(row) {
      await row.scrollIntoViewIfNeeded();
      const bounds = await row.boundingBox();
      const y = bounds.y + bounds.height / 2;
      await page.mouse.move(bounds.x + bounds.width - 24, y);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width - 168, y, { steps: 8 });
      await page.mouse.up();
      await row.locator('[inert]').waitFor({ state: 'detached' });
    }

    await page.goto(`${origin}/#/assistant`);
    await button('看看今天有哪些安排').tap();
    await page.getByRole('region', { name: '今天的安排' }).waitFor();
    assert.equal(requests.length, 0, 'demo queries stay local');
    await button('新建对话').tap();
    await page.getByRole('link', { name: '设置模型' }).tap();
    const settings = page.getByRole('heading', { name: 'AI 模型与 API' });
    await settings.waitFor();
    const key = page.getByLabel('API Key', { exact: true });
    const model = page.getByRole('combobox', { name: '模型' });
    await key.fill('sk-workbench-invalid-fixture');
    await button('测试并启用').tap();
    await page
      .getByRole('status')
      .getByText(/DeepSeek 拒绝了密钥/)
      .waitFor();
    assert.equal(await key.inputValue(), '');
    await model.selectOption('deepseek-v4-pro');
    await key.fill(fixtureKey);
    await button('测试并启用').tap();
    await page.getByText('DeepSeek 已启用').waitFor();
    assert.equal(await key.inputValue(), '');
    await page.getByRole('link', { name: 'AI 助手', exact: true }).tap();
    await page
      .locator('.assistant-model-status')
      .getByText(/DeepSeek Pro/)
      .waitFor();

    await send('第一条真实对话');
    await page
      .getByRole('article', { name: 'DeepSeek 回复' })
      .getByText('这是真实链路测试回复。')
      .waitFor();
    await button('发送消息').waitFor();
    const firstId = (await read()).activeId;
    await send('第二个问题');
    await page
      .getByRole('article', { name: 'DeepSeek 回复' })
      .last()
      .getByText('这是真实链路测试回复。')
      .waitFor();
    await button('发送消息').waitFor();
    assert.deepEqual(
      requests.at(-1).input.messages.map(({ content }) => content),
      ['第一条真实对话', '这是真实链路测试回复。', '第二个问题'],
    );
    assert.equal(requests.at(-1).input.model, 'deepseek-v4-pro');
    assert.equal(requests.at(-1).authorized, true);
    assert.equal(requests.at(-1).input.stream, true);
    assert.equal(await page.locator('.assistant-card').count(), 0);

    await send('等待后停止');
    await button('停止生成').tap();
    await page.getByText('已停止 · 回复未完成', { exact: true }).waitFor();
    releaseHold();
    await send('测试流中断');
    await page.getByText('已接收的部分').waitFor();
    await page.getByText('DeepSeek 连接提前结束，已保留收到的内容。').waitFor();
    await button('新建对话').tap();
    await page.getByRole('heading', { name: '今天想处理什么？' }).waitFor();
    await send('要删除的对话');
    await page
      .getByRole('article', { name: 'DeepSeek 回复' })
      .getByText('这是真实链路测试回复。')
      .waitFor();
    await button('发送消息').waitFor();
    const secondId = (await read()).activeId;
    await button('历史对话').tap();
    const row = (id) =>
      dialog
        .locator('.assistant-history-row')
        .filter({ has: page.locator(`[data-thread-id="${id}"]`) });
    await swipe(row(firstId));
    await row(firstId).getByRole('button', { name: '置顶', exact: true }).tap();
    await page.waitForFunction(
      ([key, id]) =>
        JSON.parse(localStorage.getItem(key)).threads.find((thread) => thread.id === id)?.pinnedAt,
      [historyKey, firstId],
    );
    await page.waitForFunction(
      (id) =>
        document.querySelector('dialog[open] .assistant-history [data-thread-id]')?.dataset
          .threadId === id,
      firstId,
    );

    await row(secondId).getByRole('button', { name: '对话操作' }).tap();
    await row(secondId).getByRole('button', { name: '删除', exact: true }).tap();
    await dialog.getByRole('button', { name: '取消', exact: true }).tap();
    assert.equal(await row(secondId).count(), 1);
    await row(secondId).getByRole('button', { name: '对话操作' }).tap();
    await row(secondId).getByRole('button', { name: '删除', exact: true }).tap();
    await dialog.getByRole('button', { name: '确认删除', exact: true }).tap();
    await row(secondId).waitFor({ state: 'detached' });
    assert.equal((await read()).activeId, null);
    assert.equal((await read(demoKey)).threads.length, 1);
    assert.equal(
      await page.evaluate(
        (secret) =>
          [localStorage, sessionStorage].some((storage) =>
            Object.values(storage).some((value) => value.includes(secret)),
          ),
        fixtureKey,
      ),
      false,
    );
    await button('关闭详情').tap();
    await page.reload();
    await page.getByText('模型未连接', { exact: false }).waitFor();
    await button('历史对话').tap();
    await row(firstId).waitFor();
    assert.equal((await read()).threads.length, 1);
    assert.deepEqual(errors, []);
  } finally {
    releaseHold();
    await context.close();
  }
}
