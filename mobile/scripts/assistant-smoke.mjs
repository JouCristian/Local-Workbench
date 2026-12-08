import assert from 'node:assert/strict';

const key = 'workbench:mobile-assistant-demo:v1';
const request = '把宣讲会 PPT 和数据库实验报告的截止时间都推迟两天。';

export async function checkAssistant(browser, origin, options) {
  const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.clock.setFixedTime(new Date('2026-11-30T09:52:00Z'));
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    let releaseShader;
    const shaderGate = new Promise((resolve) => {
      releaseShader = resolve;
    });
    await page.route(/\/assets\/Strands-[^/]+\.js$/, async (route) => {
      await shaderGate;
      await route.continue();
    });
    await page.goto(`${origin}/#/assistant`, { waitUntil: 'domcontentloaded' });
    const welcome = page.getByRole('heading', { name: '今天想处理什么？' });
    const field = page.getByRole('textbox', { name: '输入消息' });
    const button = (name) => page.getByRole('button', { name, exact: true });
    const dialog = page.getByRole('dialog');
    const store = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), key);
    const cards = page.getByRole('region', { name: '修改任务截止时间' });
    const orb = page.locator('.assistant-orb');

    async function createConversation() {
      await button('新建对话').tap();
      await welcome.waitFor();
    }

    async function send(text, withEnter = false) {
      await field.fill(text);
      if (withEnter) await field.press('Enter');
      else await button('发送消息').tap();
    }

    async function openExample() {
      await button('打开演示操作').tap();
      await dialog.getByRole('button', { name: '演示批量推迟截止日期' }).tap();
      await dialog.waitFor({ state: 'hidden' });
      await cards.getByText('待确认', { exact: true }).waitFor();
    }

    await welcome.waitFor();
    assert.equal(
      await orb.getAttribute('data-visible'),
      null,
      'no fallback flash before the shader loads',
    );
    releaseShader();
    await page.locator('.assistant-orb[data-visible]').waitFor();
    const originalOrb = await orb.elementHandle();
    await orb.evaluate((element) => {
      if (element.style.visibility !== 'visible') throw new Error('Welcome orb is not positioned');
      const animate = element.animate.bind(element);
      element.animate = (frames, options) => {
        element.dataset.testTravel ??= String(options.duration);
        return animate(frames, options);
      };
    });
    assert(await button('发送消息').isDisabled());
    await button('历史对话').tap();
    await dialog.getByText('发送第一条消息后，对话会显示在这里。').waitFor();
    await button('关闭详情').tap();
    await dialog.waitFor({ state: 'hidden' });

    await page.getByRole('link', { name: '设置模型', exact: true }).tap();
    await page.getByRole('heading', { name: 'AI 模型与 API' }).waitFor();
    await page.getByRole('link', { name: 'AI 助手', exact: true }).tap();
    await welcome.waitFor();

    await button('看看今天有哪些安排').tap();
    await button('停止生成').waitFor();
    assert.equal(
      await orb.getAttribute('data-test-travel'),
      '960',
      'the shared orb uses the slower conversation timing',
    );
    assert(await orb.evaluate((element, original) => element === original, originalOrb));
    const query = page.getByRole('region', { name: '今天的安排' });
    await query.getByText('整理宣讲会资料', { exact: true }).waitFor();
    assert.equal(await query.getByRole('listitem').count(), 3);
    assert(await page.getByText('演示对话', { exact: true }).isVisible());
    assert.deepEqual((await store()).deadlines, {});

    await createConversation();
    await openExample();
    const firstCard = cards.filter({ hasText: '待确认' });
    assert.equal(await firstCard.locator('time[datetime="2026-12-01T23:59"]').count(), 2);
    assert.equal(await firstCard.locator('time[datetime="2026-12-03T23:59"]').count(), 2);
    assert.deepEqual((await store()).deadlines, {});
    await firstCard.getByRole('button', { name: '取消', exact: true }).tap();
    await cards.getByText('已取消', { exact: true }).waitFor();
    assert.deepEqual((await store()).deadlines, {});

    await createConversation();
    await openExample();
    const olderId = (await store()).activeId;
    await createConversation();
    await send(request, true);
    await cards.getByText('待确认', { exact: true }).waitFor();
    const newerId = (await store()).activeId;
    await field.fill('对话草稿');
    await button('历史对话').tap();
    await dialog.locator(`button[data-thread-id="${olderId}"]`).tap();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await field.inputValue(), '');
    await button('历史对话').tap();
    await dialog.locator(`button[data-thread-id="${newerId}"]`).tap();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await field.inputValue(), '对话草稿');
    await send('改成推迟三天');
    await cards.getByText('已替换', { exact: true }).waitFor();
    const pending = cards.filter({ hasText: '待确认' });
    assert.equal(await pending.locator('time[datetime="2026-12-04T23:59"]').count(), 2);
    assert.deepEqual((await store()).deadlines, {});
    await page.evaluate((key) => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (name === key) throw new DOMException('Storage is full', 'QuotaExceededError');
        return write.call(this, name, value);
      };
      window.addEventListener(
        'restore-demo-storage',
        () => {
          Storage.prototype.setItem = write;
        },
        { once: true },
      );
    }, key);
    await pending.getByRole('button', { name: '确认修改' }).tap();
    await page.getByText('本机存储不可用，演示任务未更新。', { exact: true }).waitFor();
    assert.deepEqual((await store()).deadlines, {});
    await page.evaluate(() => window.dispatchEvent(new Event('restore-demo-storage')));
    await pending.getByRole('button', { name: '确认修改' }).tap();
    await page.getByText('已保存至本机演示数据。', { exact: true }).waitFor();
    assert.deepEqual(Object.values((await store()).deadlines), ['2026-12-04', '2026-12-04']);
    await send('最近有哪些任务即将截止？');
    await page.getByRole('region', { name: '即将截止' }).getByText('宣讲会团队介绍 PPT').waitFor();
    assert.equal(
      await page
        .getByRole('region', { name: '即将截止' })
        .getByText('12月4日 · 23:59', { exact: true })
        .count(),
      2,
    );

    await button('历史对话').tap();
    await dialog.locator(`button[data-thread-id="${olderId}"]`).tap();
    await dialog.waitFor({ state: 'hidden' });
    await cards.getByText('待确认', { exact: true }).waitFor();
    await cards.getByRole('button', { name: '确认修改' }).tap();
    await cards.getByText('已失效', { exact: true }).waitFor();
    assert.deepEqual(Object.values((await store()).deadlines), ['2026-12-04', '2026-12-04']);

    await page.reload();
    await cards.getByText('已失效', { exact: true }).waitFor();
    await button('历史对话').tap();
    await dialog.locator(`button[data-thread-id="${newerId}"]`).tap();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByText('已保存至本机演示数据。', { exact: true }).waitFor();

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await createConversation();
    await send('请帮我修改桌面上的真实任务');
    await page.getByText(/模型未连接，目前只能运行内置演示/).waitFor();
    assert.equal(await cards.count(), 0);
    assert.equal(
      await page
        .locator('.assistant-reply')
        .evaluate((reply) => getComputedStyle(reply).animationName),
      'none',
    );
    assert.deepEqual(Object.values((await store()).deadlines), ['2026-12-04', '2026-12-04']);

    await createConversation();
    await send(request);
    await button('停止生成').tap();
    await page.getByText('已停止 · 回复未完成', { exact: true }).waitFor();
    assert.equal(await cards.count(), 0, 'a stopped reply cannot reveal an operation');
    assert.equal((await store()).threads[0].messages.at(-1).incomplete, 'stopped');
    assert((await orb.getAttribute('data-static')) !== null);
    assert.equal(await orb.evaluate((element) => element.getAnimations().length), 0);

    await createConversation();
    await button('打开演示操作').tap();
    await dialog.getByRole('button', { name: '体验回复中断' }).tap();
    await page.getByText('演示连接失败 · 回复未完成', { exact: true }).waitFor();
    const failed = (await store()).threads[0].messages.at(-1);
    assert.equal(failed.incomplete, 'failed');
    assert(failed.text.length > 0);

    await createConversation();
    await send('看看今天有哪些安排');
    await button('停止生成').waitFor();
    const backgroundThread = (await store()).activeId;
    await createConversation();
    await page.waitForFunction(
      ({ key, backgroundThread }) => {
        const state = JSON.parse(localStorage.getItem(key));
        return state.threads.find(({ id }) => id === backgroundThread)?.messages.at(-1).result;
      },
      { key, backgroundThread },
    );
    assert(await welcome.isVisible(), 'reply in the previous thread cannot activate it');
    assert.equal(await orb.getAttribute('data-phase'), 'idle');

    await send('看看今天有哪些安排');
    await page.waitForFunction(
      () => document.querySelector('.assistant-orb')?.dataset.phase === 'output',
    );
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.getByText('已中断 · 回复未完成', { exact: true }).waitFor();
    const interrupted = (await store()).threads[0].messages.at(-1);
    assert(interrupted.text.length > 0 && !interrupted.result);
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(
      await button('停止生成').count(),
      0,
      'returning to foreground cannot replay a request',
    );
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
