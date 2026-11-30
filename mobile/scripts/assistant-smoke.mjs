import assert from 'node:assert/strict';

const key = 'workbench:mobile-assistant-demo:v1';
const request = '把宣讲会 PPT 和数据库实验报告的截止时间都推迟两天。';

export async function checkAssistant(browser, origin, options) {
  const context = await browser.newContext(options);
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.clock.setFixedTime(new Date('2026-11-30T09:52:00Z'));
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    await page.goto(`${origin}/#/assistant`);
    const welcome = page.getByRole('heading', { name: '今天想处理什么？' });
    const field = page.getByRole('textbox', { name: '输入消息' });
    const button = (name) => page.getByRole('button', { name, exact: true });
    const dialog = page.getByRole('dialog');
    const store = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), key);
    const cards = page.getByRole('region', { name: '修改任务截止时间' });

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
    assert(await button('发送消息').isDisabled());
    await button('历史对话').tap();
    await dialog.getByText('发送第一条消息后，对话会显示在这里。').waitFor();
    await button('关闭详情').tap();
    await dialog.waitFor({ state: 'hidden' });

    await button('前往设置').tap();
    await dialog.getByText('模型未连接', { exact: true }).waitFor();
    await button('关闭详情').tap();
    await dialog.waitFor({ state: 'hidden' });

    await button('看看今天有哪些安排').tap();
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

    await page
      .locator('.assistant-pane > .content-fade-layer[inert]')
      .waitFor({ state: 'detached' });
    await page.locator('.assistant-reading').evaluate((area) => {
      area.scrollTop = area.scrollHeight;
    });
    async function keyboardFrame(lift, top) {
      return page.evaluate(
        async ({ lift, top }) => {
          Object.defineProperties(visualViewport, {
            height: { configurable: true, get: () => innerHeight - 59 - lift },
            offsetTop: { configurable: true, value: top },
          });
          visualViewport.dispatchEvent(new Event('resize'));
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
          const reading = document.querySelector('.assistant-reading');
          const form = document.querySelector('.assistant-composer');
          const chat = document.querySelector('.assistant-chat');
          const shell = document.querySelector('.app-frame');
          return {
            header: document.querySelector('.assistant-top-nav').getBoundingClientRect().top - top,
            composer: form.getBoundingClientRect().bottom - top,
            chatBottom: chat.getBoundingClientRect().bottom - top,
            readingHeight: reading.clientHeight,
            bottomGap: reading.scrollHeight - reading.scrollTop - reading.clientHeight,
            framePosition: getComputedStyle(shell).position,
            frameHeight: shell.offsetHeight,
            frameTop: shell.offsetTop,
          };
        },
        { lift, top },
      );
    }
    const resting = await keyboardFrame(0, 0);
    assert(Math.abs(resting.bottomGap) < 2);
    await field.evaluate((textarea) => {
      textarea.addEventListener(
        'focus',
        () => {
          textarea.dataset.protectedFocus = String(textarea.style.transform !== '');
        },
        { once: true },
      );
    });
    await field.tap();
    assert.equal(await field.getAttribute('data-protected-focus'), 'true');
    await page.waitForFunction(() => {
      const field = document.querySelector('.assistant-composer textarea');
      return field === document.activeElement && field.style.transform === '';
    });
    const panFirst = await keyboardFrame(0, 6);
    assert(Math.abs(panFirst.header - resting.header) < 1);
    assert(Math.abs(panFirst.composer - resting.composer) < 1);
    const incomplete = await keyboardFrame(await page.evaluate(() => innerHeight - 59 - 24), 6);
    assert(Math.abs(incomplete.header - resting.header) < 1);
    assert(Math.abs(incomplete.composer - resting.composer) < 1);
    let lastBottom = resting.composer;
    for (const [lift, top] of [
      [28, 0],
      [74, 9],
      [128, 17],
      [240, 21],
    ]) {
      const frame = await keyboardFrame(lift, top);
      assert.equal(frame.framePosition, 'fixed');
      assert.equal(frame.frameHeight, resting.frameHeight);
      assert.equal(frame.frameTop, resting.frameTop);
      assert.equal(
        frame.readingHeight,
        resting.readingHeight,
        'the chat viewport must not reflow mid-animation',
      );
      assert(Math.abs(frame.header - resting.header) < 1);
      assert(frame.composer < lastBottom, 'composer must rise throughout keyboard opening');
      assert(
        lastBottom - frame.composer < 86,
        'a large native report must not snap to its endpoint',
      );
      assert(
        Math.abs(frame.bottomGap) < 2,
        `chat must keep its bottom pinned during resize (${lift}px, gap ${frame.bottomGap}px)`,
      );
      assert(
        Math.abs(resting.composer - frame.composer - (resting.chatBottom - frame.chatBottom)) < 2,
        'latest message and composer must travel together',
      );
      lastBottom = frame.composer;
    }
    await page.locator('.tab-bar').waitFor({ state: 'hidden' });
    await page.waitForFunction(
      () =>
        Math.abs(
          document.querySelector('.assistant-composer-area').getBoundingClientRect().bottom -
            visualViewport.height -
            visualViewport.offsetTop,
        ) < 1,
    );
    lastBottom = (await keyboardFrame(240, 21)).composer;
    await field.blur();
    const beforeClose = await keyboardFrame(240, 21);
    assert(
      Math.abs(beforeClose.composer - lastBottom) < 1,
      'blur must wait for the keyboard to move',
    );
    for (const [lift, top] of [
      [128, 17],
      [62, 8],
      [21, 0],
      [0, 0],
    ]) {
      const frame = await keyboardFrame(lift, top);
      assert(Math.abs(frame.header - resting.header) < 1);
      assert(frame.composer > lastBottom, 'composer must descend throughout keyboard closing');
      assert(Math.abs(frame.bottomGap) < 2);
      lastBottom = frame.composer;
    }
    await page.locator('.tab-bar').waitFor({ state: 'visible' });
    await page.locator('html[data-assistant-keyboard]').waitFor({ state: 'detached' });
    assert(Math.abs((await keyboardFrame(0, 0)).composer - resting.composer) < 1);
    await createConversation();
    await page.emulateMedia({ reducedMotion: 'reduce' });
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
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
