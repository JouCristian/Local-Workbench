import assert from 'node:assert/strict';

const storeKey = 'workbench:mobile-assistant-deepseek:v1';
const keyboardGap = 8;
const near = (actual, expected, label) =>
  assert(Math.abs(actual - expected) < 1.5, `${label}: ${actual} instead of ${expected}`);

export async function checkAssistantKeyboard(browser, origin, options, standalone) {
  const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.addInitScript(
      ({ storeKey, standalone }) => {
        Object.defineProperty(navigator, 'standalone', { value: standalone });
        if (standalone) {
          document.addEventListener(
            'DOMContentLoaded',
            () => {
              document.documentElement.style.setProperty('--device-bottom', '34px');
            },
            { once: true },
          );
        }
        const getNativeHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')?.get?.bind(
          window,
        );
        const available = () => window.innerHeight - (standalone ? 59 : 24);
        const metrics = {
          height: null,
          offsetTop: 0,
          innerHeight: null,
          scrollY: 0,
          scale: 1,
          scrollCalls: 0,
        };
        window.assistantKeyboardTest = metrics;
        Object.defineProperties(window, {
          innerHeight: {
            get: () =>
              metrics.innerHeight ?? getNativeHeight?.() ?? document.documentElement.clientHeight,
          },
          scrollY: { get: () => metrics.scrollY },
        });
        Object.defineProperties(visualViewport, {
          height: { get: () => metrics.height ?? available() },
          offsetTop: { get: () => metrics.offsetTop },
          pageTop: { get: () => metrics.pageTop ?? metrics.offsetTop + metrics.scrollY },
          scale: { get: () => metrics.scale },
        });
        const scrollTo = window.scrollTo.bind(window);
        window.scrollTo = (...args) => {
          metrics.scrollCalls += 1;
          scrollTo(...args);
        };
        const at = '2026-11-30T09:52:00.000Z';
        const messages = Array.from({ length: 24 }, (_, index) => ({
          id: `message-${index}`,
          at,
          role: index % 2 ? 'assistant' : 'user',
          text: `第 ${index + 1} 条消息。${'用于复现长对话中的阅读位置。'.repeat(11)}`,
        }));
        localStorage.setItem(
          storeKey,
          JSON.stringify({
            exampleDate: '2026-11-30',
            activeId: 'keyboard-test-thread',
            deadlines: {},
            threads: [{ id: 'keyboard-test-thread', messages }],
          }),
        );
      },
      { storeKey, standalone },
    );
    await page.route('https://api.deepseek.com/chat/completions', (route) =>
      route.fulfill(route.request().postDataJSON().stream ? {
        contentType: 'text/event-stream',
        body: 'data: {"choices":[{"delta":{"content":"测试回复"}}]}\n\ndata: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      } : { json: { choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] } }),
    );
    await page.goto(`${origin}/#/me/ai?from=assistant`);
    const keyField = page.getByLabel('API Key', { exact: true });
    await keyField.waitFor();
    const settingsFrame = (changes) =>
      page.evaluate(async (changes) => {
        const metrics = Object.assign(window.assistantKeyboardTest, changes);
        visualViewport.dispatchEvent(new Event('resize'));
        const readHeader = () =>
          document.querySelector('.top-nav').getBoundingClientRect().top - metrics.offsetTop;
        const headerAtEvent = readHeader();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const field = document.querySelector('.me-key-field input');
        return {
          headerAtEvent,
          header: readHeader(),
          available: visualViewport.height,
          fieldBottom: field.getBoundingClientRect().bottom - metrics.offsetTop,
          cut: parseFloat(
            document.querySelector('.app-frame').style.getPropertyValue('--ai-settings-cut'),
          ),
          scrollCalls: metrics.scrollCalls,
        };
      }, changes);
    const settingsRest = await settingsFrame({});
    await keyField.tap();
    const settingsOpen = await settingsFrame({
      height: settingsRest.available - 270,
      offsetTop: 13,
    });
    near(
      settingsOpen.headerAtEvent,
      settingsRest.header,
      'settings header counters native pan immediately',
    );
    near(settingsOpen.header, settingsRest.header, 'settings header stays pinned while typing');
    assert(
      settingsOpen.fieldBottom <= settingsOpen.available - 12,
      'API key remains above the keyboard',
    );
    await keyField.blur();
    const settingsClosing = await settingsFrame({
      height: settingsRest.available - 110,
      offsetTop: 7,
    });
    near(
      settingsClosing.header,
      settingsRest.header,
      'settings header stays pinned on keyboard dismissal',
    );
    assert(
      settingsClosing.cut > 0,
      'settings retains its keyboard inset while the keyboard retracts',
    );
    const settingsClosed = await settingsFrame({ height: settingsRest.available, offsetTop: 0 });
    near(settingsClosed.header, settingsRest.header, 'settings header returns without pan');
    assert.equal(settingsClosed.cut, 0);
    assert.equal(settingsClosed.scrollCalls, 0);
    await keyField.fill('sk-local-workbench-keyboard-fixture');
    await page.getByRole('button', { name: '测试并启用' }).tap();
    await page.getByText('DeepSeek 已启用').waitFor();
    await page.getByRole('link', { name: 'AI 助手', exact: true }).tap();
    const field = page.getByRole('textbox', { name: '输入消息' });
    const area = page.locator('.assistant-reading');
    const dock = page.locator('.tab-bar');
    await field.waitFor();
    await page.getByRole('button', { name: '历史对话' }).tap();
    await page.getByRole('dialog').locator('[data-thread-id="keyboard-test-thread"]').tap();
    await area.locator('[data-message-id="message-23"]').waitFor();

    async function frame(changes = {}, event = 'resize') {
      return page.evaluate(
        async ({ changes, event }) => {
          const metrics = Object.assign(window.assistantKeyboardTest, changes);
          const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
          const visualTop =
            metrics.actualTop ??
            (metrics.offsetTop || Math.max(0, visualViewport.pageTop - window.scrollY));
          visualViewport.dispatchEvent(new Event(event));
          const headerAtEvent = rect('.assistant-top-nav').top - visualTop;
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
          const reading = document.querySelector('.assistant-reading');
          const composer = document.querySelector('.assistant-composer');
          const field = composer.querySelector('textarea');
          return {
            ...metrics,
            height: visualViewport.height,
            innerHeight: window.innerHeight,
            keyboard: document.querySelector('.app-frame').hasAttribute('data-assistant-keyboard'),
            header: rect('.assistant-top-nav').top - visualTop,
            headerAtEvent,
            composer: composer.getBoundingClientRect().bottom - visualTop,
            composerArea: rect('.assistant-composer-area').bottom - visualTop,
            readingHeight: reading.clientHeight,
            chatBottom: rect('.assistant-chat').bottom - visualTop,
            anchor:
              reading.querySelectorAll('article')[12].getBoundingClientRect().top -
              reading.getBoundingClientRect().top,
            bottomGap: reading.scrollHeight - reading.scrollTop - reading.clientHeight,
            fieldFocused: field === document.activeElement,
            fieldHeight: field.offsetHeight,
            fieldScrollHeight: field.scrollHeight,
            composerAnimations: composer.closest('.assistant-composer-area').getAnimations().length,
          };
        },
        { changes, event },
      );
    }

    async function growReply(index) {
      const marker = `模拟第${index}条已有回复逐步增长。`;
      await page.evaluate(
        ({ storeKey, index, marker }) => {
          const state = JSON.parse(localStorage.getItem(storeKey));
          const reply = state.threads[0].messages[index];
          reply.text += marker.repeat(30);
          const newValue = JSON.stringify(state);
          localStorage.setItem(storeKey, newValue);
          window.dispatchEvent(new StorageEvent('storage', { key: storeKey, newValue }));
        },
        { storeKey, index, marker },
      );
      await page.getByText(marker).last().waitFor();
    }

    const rest = await frame();
    const startHeight = rest.height;
    const startLayoutHeight = rest.innerHeight;
    near(rest.bottomGap, 0, 'initial conversation is pinned');
    assert(await dock.isVisible());
    assert.equal(
      await page.locator('[data-keyboard-debug]').count(),
      0,
      'diagnostics must be absent in production',
    );

    await field.evaluate((input) => {
      input.addEventListener(
        'focus',
        () => {
          input.dataset.protectedFocus = String(input.style.transform !== '');
          input.dataset.focusTop = String(input.getBoundingClientRect().top);
        },
        { once: true },
      );
    });
    await field.tap();
    assert.equal(await field.getAttribute('data-protected-focus'), 'true');
    near(
      Number(await field.getAttribute('data-focus-top')),
      80,
      'initial native caret stays in the visible viewport',
    );
    const focused = await frame();
    assert(
      focused.fieldFocused && !focused.keyboard,
      'hardware focus alone must leave the dock visible',
    );
    assert.equal(await field.evaluate((input) => input.style.transform), '');
    const pan = await frame({ offsetTop: 11, scrollY: 23, pageTop: 34 }, 'scroll');
    near(pan.headerAtEvent, rest.header, 'pan compensation runs before the next frame');
    near(pan.header, rest.header, 'header stays in place under native pan');
    near(pan.composer, rest.composer, 'pan alone leaves composer in place');
    assert(!pan.keyboard);

    const outOfOrder = await frame({ pageTop: 73 }, 'scroll');
    near(outOfOrder.header, rest.header, 'a stale pageTop cannot override an explicit offset');
    const returned = await frame({ offsetTop: 0, actualTop: 0 }, 'scroll');
    near(returned.headerAtEvent, rest.header, 'returning to zero must not replay a stale pageTop');
    near(returned.header, rest.header, 'the stale offset stays discarded on the next frame');

    const invalid = await frame({ height: 24, offsetTop: -7, actualTop: null });
    near(invalid.header, rest.header, 'signed pan is compensated even if the height is transient');
    near(invalid.composer, pan.composer, 'ignore a transient invalid viewport');
    await frame({ height: startHeight, offsetTop: 0, scrollY: 0, pageTop: null });
    if (!standalone) {
      const toolbar = await frame({ height: startHeight - 50 });
      assert(
        !toolbar.keyboard && (await dock.isVisible()),
        'Safari toolbar resize is not a keyboard',
      );
    }

    const partial = await frame({ height: startHeight - (standalone ? 54 : 92) });
    near(
      partial.composer,
      Math.min(rest.composer, partial.height - keyboardGap),
      'initial partial resize respects composer and keyboard edges',
    );
    assert(!partial.keyboard, 'a partial report is not enough to confirm a keyboard');

    function checkKeyboard(actual) {
      assert(actual.keyboard);
      near(actual.header, rest.header, 'header remains fixed');
      near(actual.composerArea, actual.height, 'composer layout ends at keyboard edge');
      near(
        actual.composer,
        actual.height - keyboardGap,
        'composer has only its regular keyboard padding',
      );
      assert.equal(actual.composerAnimations, 0);
    }

    const first = await frame({ height: startHeight - 144, offsetTop: 8 });
    checkKeyboard(first);
    assert(first.composer < partial.composer, 'the composer must not reverse when the dock hides');
    assert(
      first.readingHeight < rest.readingHeight,
      'keyboard shrinks the independent reading viewport',
    );
    near(first.bottomGap, 0, 'keyboard opening retains latest message');
    await dock.waitFor({ state: 'hidden' });

    const open = await frame(
      { height: startHeight - 290, offsetTop: 0, pageTop: 42, scrollY: 23 },
      'scroll',
    );
    checkKeyboard(open);
    await frame({ offsetTop: 19 }, 'scroll');
    const transientZero = await frame({ offsetTop: 0 }, 'scroll');
    checkKeyboard(transientZero);
    assert.equal(
      await area.evaluate((chat) => getComputedStyle(chat).touchAction),
      'auto',
      'long chats retain native scrolling',
    );
    near(open.bottomGap, 0, 'keyboard height changes retain latest message');
    const zoomed = await frame({ height: 340, scale: 1.3 });
    near(zoomed.composer, open.composer, 'pinch zoom must not change keyboard layout');
    await frame({ height: open.height, scale: 1 });

    await field.fill('第一行\n第二行\n');
    const multiline = await frame();
    checkKeyboard(multiline);
    near(multiline.fieldHeight, 72, 'multiline grows, including final empty line');
    near(multiline.bottomGap, 0, 'multiline preserves bottom pin');
    await field.fill('多行可滚动文本\n'.repeat(12));
    const capped = await frame();
    near(capped.fieldHeight, 110, 'long drafts cap their height');
    assert(capped.fieldScrollHeight > capped.fieldHeight, 'long drafts scroll inside the textarea');
    checkKeyboard(capped);
    await field.fill('中文输入法切换');
    await field.dispatchEvent('compositionstart', { data: '' });
    await field.dispatchEvent('keydown', { key: 'Enter', bubbles: true });
    const candidates = await frame({ height: open.height - 36, offsetTop: 4, pageTop: null });
    checkKeyboard(candidates);
    near(candidates.fieldHeight, 24, 'composer shrinks back to one line');
    assert.equal(await field.inputValue(), '中文输入法切换');
    const userMessages = area.getByRole('article', { name: '你的消息' });
    assert.equal(await userMessages.count(), 12, 'IME confirmation must not send');
    await field.dispatchEvent('compositionend', { data: '中文输入法切换' });
    await field.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true });
    assert.equal(await field.inputValue(), '中文输入法切换', 'Safari IME key code must not send');
    await page.getByRole('button', { name: '发送消息' }).tap();
    await userMessages.filter({ hasText: '中文输入法切换' }).waitFor();
    const sent = await frame();
    assert(sent.fieldFocused, 'send keeps textarea focus');
    checkKeyboard(sent);
    near(sent.bottomGap, 0, 'new reply stays pinned');

    await growReply(23);
    near((await frame()).bottomGap, 0, 'an existing reply can grow while pinned');
    await area.evaluate((reading) => {
      const older = reading.querySelectorAll('article')[12];
      reading.dispatchEvent(new WheelEvent('wheel',{deltaY:-240}));
      reading.scrollTop +=
        older.getBoundingClientRect().top - reading.getBoundingClientRect().top + 9;
    });
    const history = await frame();
    near(history.anchor, -9, 'history scroll fixture');
    const switched = await frame({ height: open.height + 22, offsetTop: 0, scrollY: 19 });
    checkKeyboard(switched);
    near(switched.anchor, history.anchor, 'keyboard updates preserve historical anchor');
    await growReply(3);
    near(
      (await frame()).anchor,
      history.anchor,
      'reply expansion above reading position keeps the same message',
    );
    await growReply(23);
    near(
      (await frame()).anchor,
      history.anchor,
      'reply growth below history does not force latest',
    );

    await field.blur();
    const blurred = await frame();
    checkKeyboard(blurred);
    near(blurred.anchor, history.anchor, 'blur waits for keyboard geometry');
    const retracting = await frame({ height: startHeight - 16 });
    near(
      retracting.composer,
      rest.composer,
      'composer stops at the resting dock height during retraction',
    );
    const closed = await frame({ height: startHeight });
    assert(!closed.keyboard && (await dock.isVisible()));
    near(closed.composer, rest.composer, 'dock restoration does not jump');
    near(closed.anchor, history.anchor, 'closing preserves historical anchor');
    assert.equal(closed.scrollCalls, 0, 'assistant must not reset document scroll');

    const moving = page.locator('[data-assistant-keyboard-motion]');
    await page.getByRole('button', { name: '发送消息' }).waitFor();
    async function sampleMotion(progress) {
      await moving.evaluate((stage, progress) => {
        const layers = stage.querySelectorAll('.assistant-composer-area, .assistant-reading');
        for (const layer of layers) {
          for (const motion of layer.getAnimations()) {
            if (progress === 1) motion.finish();
            else {
              motion.pause();
              motion.currentTime = motion.effect.getTiming().duration * progress;
            }
          }
        }
      }, progress);
      if (progress === 1) await moving.waitFor({ state: 'detached' });
      return frame();
    }

    await area.evaluate((reading) => {
      reading.dispatchEvent(new WheelEvent('wheel',{deltaY:300}));
      reading.scrollTop = reading.scrollHeight;
    });
    await field.tap();
    const beforeBatch = await frame();
    const batchHeight = startHeight - 290;
    await frame({ height: batchHeight, offsetTop: 8 });
    const openingMidpoint = await sampleMotion(0.35);
    assert(
      openingMidpoint.composer < beforeBatch.composer &&
        openingMidpoint.composer > batchHeight - keyboardGap,
      'a single opening report must move through an intermediate position',
    );
    near(openingMidpoint.header, rest.header, 'header does not animate with the keyboard');
    const orbBand = await page.locator('.assistant-orb-band').evaluate((band) => {
      const bounds = band.getBoundingClientRect();
      const viewport = document.querySelector('.assistant-reading-viewport');
      return {
        fill: getComputedStyle(band).backgroundColor,
        occludes: band.contains(document.elementFromPoint(bounds.left + 12, bounds.top + 20)),
        clip: getComputedStyle(viewport).overflowY,
        gap: viewport.getBoundingClientRect().top - bounds.bottom,
      };
    });
    assert.equal(orbBand.fill, 'rgb(0, 0, 0)', 'orb band stays opaque at the keyboard midpoint');
    assert(orbBand.occludes, 'moving messages cannot paint over the orb band');
    assert.equal(orbBand.clip, 'clip');
    near(orbBand.gap, 0, 'fixed clipping edge starts below the orb band');
    near(
      openingMidpoint.chatBottom - beforeBatch.chatBottom,
      openingMidpoint.composer - beforeBatch.composer,
      'pinned chat and composer move together',
    );
    const openBatch = await sampleMotion(1);
    checkKeyboard(openBatch);
    near(openBatch.bottomGap, 0, 'batched opening retains the latest message');

    await field.blur();
    await frame({ height: startHeight, offsetTop: 0 });
    const closingMidpoint = await sampleMotion(0.35);
    assert(
      closingMidpoint.composer < rest.composer && closingMidpoint.composer > openBatch.composer,
      'a single closing report must move through an intermediate position',
    );
    near(
      closingMidpoint.chatBottom - openBatch.chatBottom,
      closingMidpoint.composer - openBatch.composer,
      'pinned chat and composer move together during dismissal',
    );
    near((await sampleMotion(1)).composer, rest.composer, 'batched dismissal returns to rest');

    await field.tap();
    await frame({ height: batchHeight });
    const beforeCorrection = await sampleMotion(0.35);
    const corrected = await frame({ height: batchHeight - 24 });
    assert(corrected.composerAnimations > 0, 'a small keyboard correction continues the movement');
    assert(
      corrected.composer < beforeCorrection.composer + 1 &&
        corrected.composer > batchHeight - 24 - keyboardGap + 10,
      'a correction must not jump to the end',
    );
    near(
      corrected.chatBottom - beforeCorrection.chatBottom,
      corrected.composer - beforeCorrection.composer,
      'chat and composer remain synchronized during retarget',
    );
    checkKeyboard(await sampleMotion(1));

    // Candidate bar expansion (> 32px) during opening must continue animating smoothly.
    await field.blur();
    await frame({ height: startHeight, offsetTop: 0 });
    await sampleMotion(1);
    await field.tap();
    await frame({ height: batchHeight });
    const beforeCandidateBar = await sampleMotion(0.35);
    const candidateRetarget = await frame({ height: batchHeight - 48 });
    assert(
      candidateRetarget.composerAnimations > 0,
      'a 48px candidate bar update continues opening motion instead of snapping',
    );
    assert(
      candidateRetarget.composer < beforeCandidateBar.composer + 1 &&
        candidateRetarget.composer > batchHeight - 48 - keyboardGap + 10,
      'candidate bar retarget stays on an intermediate frame',
    );
    // Interrupting opening mid-flight reverses smoothly back to rest.
    await field.blur();
    const reversed = await frame({ height: startHeight, offsetTop: 0 });
    assert(reversed.composerAnimations > 0, 'interrupting opening reverses smoothly');
    const reverseMidpoint = await sampleMotion(0.35);
    assert(
      reverseMidpoint.composer < rest.composer &&
        reverseMidpoint.composer > candidateRetarget.composer,
      'reversed dismissal interpolates back toward rest',
    );
    near((await sampleMotion(1)).composer, rest.composer, 'reversed dismissal settles cleanly');

    // Touch scroll guard prevents viewport drag from chrome and overscroll boundaries.
    const guardChecks = await page.evaluate(() => {
      const dispatchDrag = (element, dy) => {
        const rect = element.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const makeTouchEvent = (type, touches, changedTouches) => {
          const event = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperties(event, {
            touches: { value: touches },
            targetTouches: { value: touches },
            changedTouches: { value: changedTouches },
          });
          return event;
        };
        const point = (cy) => ({ identifier: 1, target: element, clientX: x, clientY: cy });
        element.dispatchEvent(makeTouchEvent('touchstart', [point(y)], [point(y)]));
        const move = makeTouchEvent('touchmove', [point(y + dy)], [point(y + dy)]);
        element.dispatchEvent(move);
        element.dispatchEvent(makeTouchEvent('touchend', [], [point(y + dy)]));
        return move.defaultPrevented;
      };
      const reading = document.querySelector('.assistant-reading');
      const header = document.querySelector('.assistant-top-nav');
      const composerArea = document.querySelector('.assistant-composer-area');
      const headerBlocked = dispatchDrag(header, -24);
      const composerBlocked = dispatchDrag(composerArea, -24);
      reading.scrollTop = reading.scrollHeight;
      const bottomOverscrollBlocked = dispatchDrag(reading, -24);
      reading.scrollTop = 0;
      const topOverscrollBlocked = dispatchDrag(reading, 24);
      reading.scrollTop = 120;
      const midScrollAllowed = !dispatchDrag(reading, -24);
      reading.scrollTop = reading.scrollHeight;
      return {
        headerBlocked,
        composerBlocked,
        bottomOverscrollBlocked,
        topOverscrollBlocked,
        midScrollAllowed,
      };
    });
    assert(guardChecks.headerBlocked, 'dragging header must not scroll native viewport');
    assert(guardChecks.composerBlocked, 'dragging composer area must not scroll native viewport');
    assert(
      guardChecks.bottomOverscrollBlocked,
      'pushing past bottom of chat must not chain to native viewport',
    );
    assert(
      guardChecks.topOverscrollBlocked,
      'pulling past top of chat must not chain to native viewport',
    );
    assert(guardChecks.midScrollAllowed, 'normal scrolling inside chat remains native');

    // Tapping composer shell padding still triggers protected focus, and tapping reading blurs.
    await field.evaluate((input) => {
      input.dataset.protectedFocus = '';
      input.addEventListener(
        'focus',
        () => {
          input.dataset.protectedFocus = String(input.style.transform !== '');
        },
        { once: true },
      );
    });
    const composerBox = await page.locator('.assistant-composer').boundingBox();
    await page.touchscreen.tap(composerBox.x + 6, composerBox.y + 4);
    assert.equal(
      await field.getAttribute('data-protected-focus'),
      'true',
      'tapping composer padding still uses protected focus',
    );
    assert((await frame()).fieldFocused, 'tapping composer padding focuses the textarea');
    const readingBox = await area.boundingBox();
    await page.touchscreen.tap(readingBox.x + 12, readingBox.y + 12);
    assert(!(await frame()).fieldFocused, 'tapping reading area dismisses the keyboard');

    const outgoingMessage = await area.evaluate((reading) => {
      const viewport = reading.getBoundingClientRect();
      const visible = [...reading.querySelectorAll('article')].find((message) => {
        const top = message.getBoundingClientRect().top;
        return top > viewport.top + 10 && top < viewport.bottom - 20;
      });
      const message = visible.getBoundingClientRect();
      return {
        id: visible.dataset.messageId,
        top: message.top,
        left: message.left,
        width: message.width,
      };
    });
    const welcomeHeading = page.getByRole('heading', { name: '今天想安排什么？' });
    await page.getByRole('button', { name: '新建对话' }).tap();
    const departing = page.locator('.assistant-departing');
    const exit = await departing.evaluate((layer, id) => {
      const motion = layer.getAnimations().find(({ id }) => id === 'assistant-fog-exit');
      const duration = Number(motion.effect.getTiming().duration);
      motion.pause();
      motion.currentTime = 0;
      const old = layer.querySelector(`[data-message-id="${id}"]`).getBoundingClientRect();
      const start = layer.getBoundingClientRect();
      motion.currentTime = duration / 2;
      const middle = layer.getBoundingClientRect();
      const finish = motion.effect.getKeyframes().at(-1);
      motion.play();
      return {
        old: old.toJSON(),
        start: start.toJSON(),
        middle: middle.toJSON(),
        duration,
        finish,
      };
    }, outgoingMessage.id);
    near(exit.old.top, outgoingMessage.top, 'previous conversation starts from its visible row');
    near(
      exit.old.left,
      outgoingMessage.left,
      'previous conversation holds its x position on the first frame',
    );
    near(
      exit.old.width,
      outgoingMessage.width,
      'previous conversation keeps its original line wrapping',
    );
    near(
      exit.middle.x + exit.middle.width / 2,
      exit.start.x + exit.start.width / 2,
      'exit scaling stays centered',
    );
    assert(exit.middle.top > exit.start.top && exit.middle.top < exit.start.top + 24);
    assert(exit.middle.width < exit.start.width && exit.middle.width > exit.start.width * 0.96);
    assert.equal(exit.duration, 760);
    assert.equal(exit.finish.filter, 'blur(6px)');
    await welcomeHeading.waitFor();
    await page.locator('.assistant-orb').evaluate(async (orb) => {
      await Promise.allSettled(orb.getAnimations().map(({ finished }) => finished));
    });
    const welcomePose = () =>
      page.evaluate(() => {
        const orb = document.querySelector('.assistant-orb').getBoundingClientRect();
        const title = document
          .querySelector('.assistant-welcome-labels h2')
          .getBoundingClientRect();
        return { width: orb.width, top: title.top };
      });
    const beforeWelcomeKeyboard = await welcomePose();
    const refreshSuggestions = area.getByRole('button', { name: '换一批？' });
    await refreshSuggestions.tap();
    const refreshCount = await area.locator('.assistant-suggestions > button').evaluateAll((rows) => {
      const animations = rows.flatMap((row) =>
        row.getAnimations().filter(({ id }) => id === 'assistant-suggestion-refresh-out'),
      );
      animations.forEach((animation) => animation.pause());
      return animations.length;
    });
    assert.equal(refreshCount, 3);
    await field.tap();
    const resizeWelcome = (height) =>
      page.evaluate((height) => {
        window.assistantKeyboardTest.height = height;
        window.assistantKeyboardTest.offsetTop = 0;
        window.assistantKeyboardTest.pageTop = null;
        visualViewport.dispatchEvent(new Event('resize'));
      }, height);
    // Measure in the same browser task as the simulated resize. WebKit can finish its
    // transform before Playwright returns from inspecting the suggestion animations.
    const middle = await page.evaluate(async (height) => {
      const orb = document.querySelector('.assistant-orb');
      const labels = document.querySelector('.assistant-welcome-labels');
      const pending = new Set([orb, labels]);
      const samples = new Map();
      const nativeAnimate = Element.prototype.animate;
      for (const element of pending) {
        element.animate = function (frames, timing) {
          const motion = nativeAnimate.call(this, frames, timing);
          if (!Array.isArray(frames) || !frames.some(({ transform }) => transform)) return motion;
          pending.delete(this);
          samples.set(this, motion);
          return motion;
        };
      }
      try {
        Object.assign(window.assistantKeyboardTest, { height, offsetTop: 0, pageTop: null });
        visualViewport.dispatchEvent(new Event('resize'));
        const deadline = performance.now() + 2000;
        while (pending.size && performance.now() < deadline) {
          await new Promise(requestAnimationFrame);
        }
        if (pending.size) {
          const missing = [...pending].map((element) => element.className).join(', ');
          throw new Error(`Missing welcome keyboard animation on ${missing}`);
        }
        for (const motion of samples.values()) {
          motion.pause();
          motion.currentTime = Number(motion.effect.getTiming().duration) * 0.45;
        }
        return { width: orb.getBoundingClientRect().width, top: labels.getBoundingClientRect().top };
      } finally {
        delete orb.animate;
        delete labels.animate;
      }
    }, startHeight - 260);
    await area.locator('.assistant-suggestions[data-disappearing]').waitFor();
    assert.equal(await area.locator('.assistant-suggestions').evaluate((group) =>
      group.getAnimations({ subtree: true }).some(({ id }) => id.startsWith('assistant-suggestion-refresh-')),
    ), false, 'the keyboard dismissal takes over an interrupted suggestion refresh');
    const exitOrder = await area.locator('.assistant-suggestions > button').evaluateAll((buttons) =>
      buttons.map(
        (button) =>
          button
            .getAnimations()
            .find(({ animationName }) => animationName === 'assistant-suggestion-out')
            ?.effect.getTiming().delay,
      ),
    );
    assert.deepEqual(exitOrder, [140, 70, 0], 'suggestions evaporate from bottom to top');
    assert.equal(await area.evaluate((reading) => getComputedStyle(reading).overflowY), 'clip');
    assert(
      middle.width < beforeWelcomeKeyboard.width && middle.top < beforeWelcomeKeyboard.top,
      `welcome title and orb move during keyboard opening (${standalone ? 'standalone' : 'browser'}): ${JSON.stringify({ beforeWelcomeKeyboard, middle })}`,
    );
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('.assistant-orb, .assistant-welcome-labels'))
        el.getAnimations().forEach((motion) => motion.finish());
    });
    await page.locator('[data-assistant-keyboard-motion]').waitFor({ state: 'detached' });
    assert((await welcomePose()).width < middle.width, 'orb continues to the compact size');
    await field.blur();
    await resizeWelcome(startHeight);
    await dock.waitFor({ state: 'visible' });
    await area.locator('.assistant-suggestions button').first().waitFor({ state: 'hidden' });
    await area.getByRole('button', { name: '换一批？' }).waitFor({ state: 'hidden' });
    await page.getByRole('link', { name: '日程' }).tap();
    await page.locator('.app-frame[data-screen="schedule"]').waitFor();
    await page.getByRole('link', { name: 'AI 助手' }).tap();
    await welcomeHeading.waitFor();
    await area.getByRole('button', { name: '整理今天的待办' }).waitFor();
    assert.equal(await area.getAttribute('data-welcome-locked'), null);
    await page.getByRole('button', { name: '历史对话' }).tap();
    await page.getByRole('dialog').locator('[data-thread-id="keyboard-test-thread"]').tap();
    await page.locator('article[data-message-id="message-12"]').waitFor();

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await field.blur();
    await frame({ height: startHeight });
    await field.tap();
    const resized = await frame({
      height: startHeight - 240,
      innerHeight: startLayoutHeight - 240,
    });
    checkKeyboard(resized);
    const dismissed = await frame({ height: startHeight, innerHeight: startLayoutHeight });
    assert(
      dismissed.fieldFocused && !dismissed.keyboard && (await dock.isVisible()),
      'native dismissal can restore the dock while the textarea stays focused',
    );
    near(
      dismissed.composer,
      rest.composer,
      'dismissal with retention of focus restores the composer',
    );
    checkKeyboard(await frame({ height: startHeight - 240 }));
    await field.blur();
    await frame({ height: startHeight - (standalone ? 12 : 45), innerHeight: startLayoutHeight });
    await dock.waitFor({ state: 'visible' });
    assert(!(await frame()).keyboard, 'recover from a slightly different resting viewport');

    await area.evaluate((reading) => {
      const message = reading.querySelector('[data-message-id="message-12"]');
      reading.dispatchEvent(new WheelEvent('wheel',{deltaY:-240}));
      reading.scrollTop +=
        message.getBoundingClientRect().top - reading.getBoundingClientRect().top + 9;
    });
    near((await frame()).anchor, -9, 'record the reading position before switching threads');
    await page.getByRole('button', { name: '新建对话' }).tap();
    await welcomeHeading.waitFor();
    await field.tap();
    await page.evaluate((height) => {
      window.assistantKeyboardTest.height = height;
      visualViewport.dispatchEvent(new Event('resize'));
    }, startHeight - 240);
    await page.locator('[data-assistant-keyboard]').waitFor();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const message = '帮我梳理一个学习计划\n请把下周的待办逐项划入上午、下午和晚上的时间段，并保留休息间隔。';
    await field.fill(message);
    const beforeSend = await field.boundingBox();
    await page.getByRole('button', { name: '发送消息' }).tap();
    const flying = page.locator('.assistant-sent-morph');
    await flying.waitFor({ state: 'attached' });
    const shared = await flying.evaluate((bubble) => {
      const animation = bubble.getAnimations().find(({ id }) => id === 'assistant-send-shared-bubble');
      const { duration, easing } = animation.effect.getTiming();
      animation.pause();
      animation.currentTime = 0;
      const from = bubble.getBoundingClientRect().toJSON();
      animation.currentTime = 280;
      const middle = bubble.getBoundingClientRect().toJSON();
      const hiddenTarget = getComputedStyle(document.querySelector('.assistant-user[data-shared-message]')).visibility;
      const hiddenReply = getComputedStyle(document.querySelector('.assistant-reply[data-shared-reply]')).visibility;
      const composerMotion = document.querySelector('.assistant-composer').getAnimations().some(({ id }) => id === 'assistant-send-composer');
      animation.play();
      return { duration, easing, from, middle, hiddenTarget, hiddenReply, composerMotion };
    });
    near(shared.from.left, beforeSend.x, 'flight starts at the text field left edge');
    near(shared.from.top, beforeSend.y, 'flight starts at the text field top edge');
    assert(shared.middle.top < shared.from.top && shared.middle.width !== shared.from.width);
    assert.equal(shared.duration, 760);
    assert.equal(shared.easing, 'cubic-bezier(0.22, 1, 0.36, 1)');
    assert.equal(shared.hiddenTarget, 'hidden');
    assert.equal(shared.hiddenReply, 'hidden');
    assert(shared.composerMotion);
    await flying.waitFor({ state: 'detached' });
    const delivered = area.getByRole('article', { name: '你的消息' });
    assert.equal(await delivered.locator('p').textContent(), message);
    assert.equal(await delivered.getAttribute('data-enter'), null);
    await area.getByText('测试回复', { exact: true }).waitFor();
    const firstSend = await page.evaluate(() => ({
      focused: document.activeElement === document.querySelector('.assistant-composer textarea'),
      keyboard: document.querySelector('.app-frame').hasAttribute('data-assistant-keyboard'),
      bottom: document.querySelector('.assistant-composer').getBoundingClientRect().bottom,
      viewportBottom: visualViewport.height + visualViewport.offsetTop,
    }));
    assert(firstSend.focused && firstSend.keyboard, 'first send keeps the keyboard open');
    near(firstSend.viewportBottom - firstSend.bottom, keyboardGap, 'composer follows first send');

    await field.blur();
    await page.evaluate((height) => {
      window.assistantKeyboardTest.height = height;
      visualViewport.dispatchEvent(new Event('resize'));
    }, startHeight);
    await dock.waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '历史对话' }).tap();
    await page.getByRole('dialog').locator('[data-thread-id="keyboard-test-thread"]').tap();
    await page.locator('article[data-message-id="message-12"]').waitFor();
    near((await frame()).anchor, -9, 'returning to a thread restores its reading position');

    await page.getByRole('link', { name: '日程' }).tap();
    await page.locator('.app-frame[data-screen="schedule"]').waitFor();
    assert.equal(await page.locator('[data-assistant-viewport]').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
