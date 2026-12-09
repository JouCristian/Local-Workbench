import assert from 'node:assert/strict';

export async function checkAssistant(browser, origin, options) {
  const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
  let releaseShader;
  const shaderGate = new Promise((resolve) => {
    releaseShader = resolve;
  });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      localStorage.setItem('workbench:mobile-preferences:v1', JSON.stringify({ accent: 'orange' }));
    });
    await page.route(/\/assets\/Strands-[^/]+\.js$/, async (route) => {
      await shaderGate;
      await route.continue();
    });
    await page.goto(`${origin}/#/assistant`, { waitUntil: 'domcontentloaded' });
    const welcome = page.getByRole('heading', { name: '今天想安排什么？' });
    await welcome.waitFor();
    const picker = page.getByRole('combobox', { name: '切换 AI 模型' });
    const pickerColor = await picker.evaluate((select) => getComputedStyle(select.parentElement).color);
    await picker.focus();
    assert.deepEqual(
      await picker.evaluate((select) => [select, select.parentElement].map((element) => getComputedStyle(element).outlineStyle)),
      ['none', 'none'],
    );
    assert.equal(await picker.evaluate((select) => getComputedStyle(select.parentElement).color), pickerColor);
    const orb = page.locator('.assistant-orb');
    assert.equal(
      await orb.getAttribute('data-visible'),
      null,
      'no fallback flash before the shader loads',
    );
    releaseShader();
    await page.locator('.assistant-orb[data-visible]').waitFor();
    const refresh = page.getByRole('button', { name: '换一批？' });
    const suggestions = page.locator('.assistant-suggestions > button');
    assert.deepEqual(
      await suggestions.evaluateAll((buttons) => buttons.map((button) => getComputedStyle(button.querySelector('svg')).color)),
      ['rgb(255, 159, 26)', 'rgb(255, 159, 26)', 'rgb(255, 159, 26)'],
    );
    const viewport = page.viewportSize();
    await page.setViewportSize({ ...viewport, width: 320 });
    await refresh.scrollIntoViewIfNeeded();
    const iconCenters = () => suggestions.evaluateAll((buttons) => buttons.flatMap((button) =>
      Array.from(button.querySelectorAll('svg'), (icon) => {
        const { x, y, width, height } = icon.getBoundingClientRect();
        const group = button.parentElement.getBoundingClientRect();
        return [x + width / 2 - group.left, y + height / 2 - group.top];
      }),
    ));
    const initialCenters = await iconCenters();
    await refresh.tap();
    const readMotion = (phase) => suggestions.evaluateAll((buttons, phase) => buttons.map((button) => {
      const motion = button.getAnimations().find(({ id }) => id === `assistant-suggestion-refresh-${phase}`);
      if (!motion) return null;
      const { delay, duration } = motion.effect.getTiming();
      const fog = motion.effect.getKeyframes().find(({ opacity }) => Number(opacity) === 0);
      const surface = button.querySelector('.assistant-suggestion-surface').getAnimations()[0];
      const scale = surface.effect.getKeyframes().find(({ transform }) => transform !== 'scale(1)');
      motion.finish();
      surface.finish();
      return [delay, duration, scale.transform, fog.filter];
    }), phase);
    assert.deepEqual(
      await readMotion('out'),
      Array.from({ length: 3 }, () => [0, 650, 'scale(0.95)', 'blur(7px)']),
    );
    await page.getByRole('button', { name: '梳理临近截止的任务' }).waitFor();
    assert.deepEqual(
      await readMotion('in'),
      [0, 65, 130].map((delay) => [delay, 460, 'scale(0.95)', 'blur(3px)']),
    );
    await page.waitForFunction(() => !document.querySelector('.assistant-suggestions-refresh').hasAttribute('aria-disabled'));
    assert.deepEqual(await iconCenters(), initialCenters, 'the suggestion icons stay centered across batches');
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await refresh.tap();
    await page.getByRole('button', { name: '把零散笔记整理成待办' }).waitFor();
    assert.deepEqual(await readMotion('in'), [null, null, null]);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    assert.equal(await page.getByRole('button', { name: '打开演示操作' }).count(), 0);
    await page.getByRole('button', { name: '历史对话' }).tap();
    await page.getByText('发送第一条消息后，对话会显示在这里。', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '演示', exact: true }).count(), 0);
    await page.getByRole('button', { name: '关闭详情' }).tap();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.getByRole('link', { name: '设置模型', exact: true }).tap();
    await page.getByRole('heading', { name: 'AI 模型与 API' }).waitFor();
    await page.getByRole('link', { name: 'AI 助手', exact: true }).tap();
    await welcome.waitFor();
  } finally {
    releaseShader();
    await context.close();
  }
}
