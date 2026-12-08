import assert from 'node:assert/strict';

export async function checkAssistant(browser, origin, options) {
  const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
  let releaseShader;
  const shaderGate = new Promise((resolve) => {
    releaseShader = resolve;
  });
  try {
    const page = await context.newPage();
    await page.route(/\/assets\/Strands-[^/]+\.js$/, async (route) => {
      await shaderGate;
      await route.continue();
    });
    await page.goto(`${origin}/#/assistant`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: '今天想处理什么？' }).waitFor();
    const orb = page.locator('.assistant-orb');
    assert.equal(
      await orb.getAttribute('data-visible'),
      null,
      'no fallback flash before the shader loads',
    );
    releaseShader();
    await page.locator('.assistant-orb[data-visible]').waitFor();
    assert.equal(await page.getByRole('button', { name: '打开演示操作' }).count(), 0);
    await page.getByRole('button', { name: '历史对话' }).tap();
    await page.getByText('发送第一条消息后，对话会显示在这里。', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '演示', exact: true }).count(), 0);
    await page.getByRole('button', { name: '关闭详情' }).tap();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.getByRole('link', { name: '设置模型', exact: true }).tap();
    await page.getByRole('heading', { name: 'AI 模型与 API' }).waitFor();
    await page.getByRole('link', { name: 'AI 助手', exact: true }).tap();
    await page.getByRole('heading', { name: '今天想处理什么？' }).waitFor();
  } finally {
    releaseShader();
    await context.close();
  }
}
