import assert from 'node:assert/strict';

const fixtureKey = 'sk-local-workbench-test-fixture';
const endpoint = 'https://api.deepseek.com/chat/completions';
const historyKey = 'workbench:mobile-assistant-deepseek:v1';
const demoKey = 'workbench:mobile-assistant-demo:v1';
const data = (value) => `data: ${JSON.stringify(value)}\r\n\r\n`;
const delta = (content) => data({ choices: [{ delta: { content } }] });
const stop = data({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\r\n\r\n';
const markdown = [
  '## Markdown 测试',
  '',
  '- **列表重点**',
  '- `内联代码`',
  '',
  '| 列名 | 值 |',
  '| --- | --- |',
  '| 数据 | 1 |',
  '',
  '```text',
  '代码块',
  '```',
  '',
  '[安全链接](https://example.com) [危险链接](javascript:alert)',
  '',
  '![远程图片](https://example.com/tracker.png)',
  '',
  '<img src="https://example.com/raw-tracker.png" />',
].join('\n');

export async function checkLiveAssistant(browser, origin, options) {
  const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
  const requests = [];
  const imageRequests = [];
  let releaseHold;
  const heldReply = new Promise((resolve) => {
    releaseHold = resolve;
  });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('request', (request) => {
      if (request.url().startsWith('https://example.com/')) imageRequests.push(request.url());
    });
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
      const priorAttempts = requests.filter(({ input }) => input.messages.at(-1).content === prompt).length;
      const body =
        prompt === '测试流中断'
          ? priorAttempts === 1 ? delta('已接收的部分') : delta('重试后完成回复') + stop
          : prompt === '输出 Markdown'
            ? delta(markdown) + stop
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
      const drag = await row.evaluate((element) => {
        const target = element.querySelector('[data-thread-id]');
        const bounds = target.getBoundingClientRect();
        const x = bounds.x + bounds.width / 2;
        const y = bounds.y + bounds.height / 2;
        const dispatch = (type, dx) => {
          const point = { identifier: 12, clientX: x + dx, clientY: y, target };
          const event = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperties(event, {
            touches: { value: type === 'touchend' ? [] : [point] },
            changedTouches: { value: [point] },
          });
          return !target.dispatchEvent(event);
        };
        dispatch('touchstart', 0);
        const claimed = dispatch('touchmove', -40);
        const track = element.querySelector('.assistant-history-slide');
        const offset = new DOMMatrixReadOnly(getComputedStyle(track).transform).m41;
        dispatch('touchend', -40);
        return { claimed, offset };
      });
      assert.deepEqual(
        drag,
        { claimed: true, offset: -40 },
        'native touch follows the finger before release',
      );
      await row.locator('[inert]').waitFor({ state: 'detached' });
      assert.equal(
        await row.locator('.assistant-history-slide').evaluate(
          (track) =>
            track
              .getAnimations()
              .find(({ effect }) => effect.getTiming().duration >= 570)
              ?.effect.getTiming().easing,
        ),
        'cubic-bezier(0.22, 1, 0.36, 1)',
      );
    }

    await page.addInitScript((key) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, 'legacy-demo-history');
    }, demoKey);
    await page.goto(`${origin}/#/assistant`);
    const headerModel = page.getByRole('combobox', { name: '切换 AI 模型' });
    assert.equal(await headerModel.inputValue(), 'deepseek-flash');
    assert.match(await headerModel.locator('option:checked').textContent(), /Flash · 可识别图片/);
    await headerModel.selectOption('deepseek-v4-pro');
    await send('检查未配置时的提示');
    await page.getByText('请先在「AI 模型与 API」中启用 DeepSeek。').waitFor();
    assert.equal(requests.length, 0);
    await page.getByRole('link', { name: '设置模型' }).tap();
    const stack = page.locator('.screen-stack');
    await page.locator('.screen-stack[data-transition="push"]').waitFor();
    assert.equal(
      await stack.locator('.screen-layer[inert] .assistant-toolbar-title h1').textContent(),
      'AI 助手',
    );
    assert.equal(
      await stack.locator('.screen-layer[inert] .tab-link[aria-current]').textContent(),
      'AI 助手',
    );
    const settings = page.getByRole('heading', { name: 'AI 模型与 API' });
    await settings.waitFor();
    const key = page.getByLabel('API Key', { exact: true });
    const model = page.getByRole('combobox', { name: '模型' });
    assert.equal(await model.inputValue(), 'deepseek-v4-pro');
    await model.focus();
    assert.equal(await model.evaluate((control) => getComputedStyle(control).outlineStyle), 'none');
    await key.focus();
    assert.equal(await key.evaluate((control) => getComputedStyle(control).outlineStyle), 'none');
    const actionWidth = await page
      .locator('.me-ai-enable')
      .evaluate(
        (action) =>
          action.getBoundingClientRect().width / action.parentElement.getBoundingClientRect().width,
      );
    assert(actionWidth > 0.98, 'primary action spans the whole column');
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
    await page.locator('.me-ai-enable[data-feedback="drawing"]').waitFor();
    assert.equal(await button('移除密钥').count(), 0);
    await button('移除密钥').waitFor();
    const success = page.getByText('连接通过，可以返回 AI 助手开始对话。', { exact: true });
    await success.waitFor();
    assert(await success.evaluate((element) => element.getAnimations().length > 0));
    await success.waitFor({ state: 'detached', timeout: 8000 });
    assert(
      await button('测试并启用').isDisabled(),
      'verified API setting cannot be submitted again',
    );
    const validationRequests = requests.length;
    await model.selectOption('deepseek-flash');
    await page.locator('.me-banner-copy').getByText('DeepSeek Flash', { exact: true }).waitFor();
    await model.selectOption('deepseek-v4-pro');
    assert.equal(requests.length, validationRequests, 'changing the model reuses the verified key');
    assert.equal(await key.inputValue(), '');
    await page.getByRole('link', { name: 'AI 助手', exact: true }).tap();
    await page.locator('.screen-stack[data-transition="pop"]').waitFor();
    assert.equal(await headerModel.inputValue(), 'deepseek-v4-pro');
    assert.equal(await page.locator('.assistant-model-status').count(), 0);
    await page.getByRole('link', { name: '我的', exact: true }).tap();
    const modelRow = page.getByRole('link', { name: 'AI 模型与 API DeepSeek Pro' });
    await modelRow.waitFor();
    assert.equal(await page.locator('.me-home .me-row-icon').count(), 5);
    assert(
      await page.locator('.me-home').evaluate((home) => {
        const accent = getComputedStyle(home.querySelector('.me-row-value.me-value-accent')).color;
        return [...home.querySelectorAll('.me-row-icon, .me-row-chevron, .me-avatar')]
          .every((icon) => getComputedStyle(icon).color === accent);
      }),
    );
    await page.getByRole('link', { name: 'AI 助手', exact: true }).tap();
    await headerModel.selectOption('deepseek-flash');
    assert.equal(requests.length, validationRequests, 'header picker does not start an API request');

    await page.evaluate(() => {
      class Recording {
        static isTypeSupported() { return true; }
        mimeType = 'audio/mp4';
        state = 'inactive';
        start() { this.state = 'recording'; }
        stop() {
          this.state = 'inactive';
          queueMicrotask(() => {
            this.ondataavailable?.({ data: new Blob(['fixture audio']) });
            this.onstop?.();
          });
        }
      }
      class CaptureContext {
        state = 'running';
        async resume() {}
        async close() { this.state = 'closed'; }
        createMediaStreamSource() { return { connect() {} }; }
        createAnalyser() { return { fftSize: 512, getFloatTimeDomainData: (samples) => samples.fill(0.1) }; }
        async decodeAudioData() {
          return { length: 16000, sampleRate: 16000, numberOfChannels: 1, duration: 1, getChannelData: () => new Float32Array(16000).fill(0.1) };
        }
      }
      window.MediaRecorder = Recording;
      window.AudioContext = CaptureContext;
      window.__voiceStops = 0;
      const permission = new Promise((resolve) => { window.__allowVoice = resolve; });
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: async () => {
          await permission;
          return { getTracks: () => [{ stop: () => window.__voiceStops++ }] };
        } },
      });
      const send = window.fetch.bind(window);
      window.fetch = async (url, options) => {
        if (String(url) === 'https://api.deepseek.com/v1/tools/asr') {
          const bytes = await options.body.get('file').arrayBuffer();
          window.__voiceFormat = {
            riff: String.fromCharCode(...new Uint8Array(bytes, 0, 4)),
            wave: String.fromCharCode(...new Uint8Array(bytes, 8, 4)),
            sampleRate: new DataView(bytes).getUint32(24, true),
          };
        }
        return send(url, options);
      };
    });
    let voicePosts = 0;
    await page.route('https://api.deepseek.com/v1/tools/asr', async (route) => {
      voicePosts++;
      const request = route.request();
      assert.equal((await request.allHeaders()).authorization, `Bearer ${fixtureKey}`);
      const body = request.postDataBuffer();
      assert(body.includes('filename="voice.wav"'));
      await route.fulfill({ json: { text: '语音转写结果', duration_ms: 1000 } });
    });
    await field.fill('前后');
    await field.evaluate((input) => input.setSelectionRange(1, 1));
    const beforeVoice = await button('发送消息').boundingBox();
    await button('开始语音输入').tap();
    const microphone = page.locator('.voice-pill-slot[data-voice-phase="starting"]');
    await microphone.waitFor();
    assert.equal(await microphone.locator('.voice-pill__time').textContent(), '');
    assert.equal(await microphone.getAttribute('data-expanded'), 'false');
    await page.evaluate(() => window.__allowVoice());
    const recordingPill = page.locator('.voice-pill-slot[data-voice-phase="recording"]');
    await recordingPill.waitFor();
    const openingVoice = await recordingPill.evaluate((pill) => {
      const motion = pill.getAnimations().find(({ transitionProperty }) => transitionProperty === 'width');
      if (!motion) return null;
      const frames = motion.effect.getKeyframes();
      return [parseFloat(frames[0].width), parseFloat(frames.at(-1).width)];
    });
    assert(openingVoice && openingVoice[0] < openingVoice[1], 'mobile capsule expands when recording begins');
    const duringVoice = await button('发送消息').boundingBox();
    assert(Math.abs(beforeVoice.x - duringVoice.x) < 1, 'the send button stays on the right');
    await button('停止录音并识别').waitFor();
    await button('取消语音输入').tap();
    assert.equal(await field.inputValue(), '前后');
    assert.equal(voicePosts, 0);
    await page.keyboard.press('Control+Shift+Space');
    await button('停止录音并识别').waitFor();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.assistant-composer textarea').value === '前语音转写结果后');
    assert.equal(voicePosts, 1);
    assert.deepEqual(await page.evaluate(() => window.__voiceFormat), { riff: 'RIFF', wave: 'WAVE', sampleRate: 16000 });
    assert((await page.evaluate(() => window.__voiceStops)) >= 2);
    assert.equal(requests.length, validationRequests, 'voice transcription never sends the draft automatically');

    await send('第一条真实对话');
    await page
      .getByRole('article', { name: 'DeepSeek 回复' })
      .getByText('这是真实链路测试回复。')
      .waitFor();
    await button('发送消息').waitFor();
    assert.equal(requests.at(-1).input.model, 'deepseek-flash');
    assert.equal(
      await page.locator('.assistant-reply-text > svg').first().evaluate((icon) => getComputedStyle(icon).color),
      'rgb(10, 132, 255)',
    );
    assert.deepEqual(await page.locator('.assistant-reading-viewport').evaluate((viewport) =>
      ['::before', '::after'].map((edge) => {
        const style = getComputedStyle(viewport, edge);
        return [style.height, style.pointerEvents, style.maskImage.startsWith('linear-gradient(')];
      }),
    ), [['13px', 'none', true], ['13px', 'none', true]]);
    await headerModel.selectOption('deepseek-v4-pro');
    const firstId = (await read()).activeId;
    await send('第二个问题');
    await page
      .getByRole('article', { name: 'DeepSeek 回复' })
      .last()
      .getByText('这是真实链路测试回复。')
      .waitFor();
    await button('发送消息').waitFor();
    assert.deepEqual(
      requests.at(-1).input.messages.filter(({ role }) => role !== 'system').map(({ content }) => content),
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
    await button('重试回复').tap();
    await page.getByText('重试后完成回复', { exact: true }).waitFor();
    assert.equal(await page.getByText('测试流中断', { exact: true }).count(), 1);
    assert.equal(await button('重试回复').count(), 0);
    await send('输出 Markdown');
    const bubble = page.locator('.assistant-reply-bubble').last();
    await bubble.getByRole('heading', { name: 'Markdown 测试' }).waitFor();
    assert.equal(await bubble.locator('li strong').textContent(), '列表重点');
    assert.equal(await bubble.getByRole('table').count(), 1);
    assert.equal(await bubble.locator('pre code').textContent(), '代码块\n');
    assert.equal(
      await bubble.getByRole('link', { name: '安全链接' }).getAttribute('rel'),
      'noopener noreferrer',
    );
    assert.equal(await bubble.getByRole('link', { name: '危险链接' }).count(), 0);
    assert.deepEqual(imageRequests, [], 'model content cannot load embedded remote images');
    await button('新建对话').tap();
    await page.getByRole('heading', { name: '今天想安排什么？' }).waitFor();
    await send('要删除的对话');
    await page
      .getByRole('article', { name: 'DeepSeek 回复' })
      .getByText('这是真实链路测试回复。')
      .waitFor();
    await button('发送消息').waitFor();
    const secondId = (await read()).activeId;
    await button('历史对话').tap();
    assert.equal(
      await page.locator('.tab-bar').evaluate((dock) => getComputedStyle(dock).visibility),
      'visible',
      'history uses its moving surface to cover the dock without hiding it',
    );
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
    const confirmation = page.getByRole('alertdialog');
    await confirmation.waitFor();
    assert.equal(
      await page
        .locator(`[data-thread-id="${secondId}"]`)
        .evaluate(
          (button) => new DOMMatrixReadOnly(getComputedStyle(button.parentElement).transform).m41,
        ),
      0,
      'swipe row is closed before the confirmation enters',
    );
    await page.waitForFunction(() =>
      ['.app-frame', '.workbench-sheet[data-kind="assistant-history"]'].every(
        (selector) => getComputedStyle(document.querySelector(selector)).filter === 'blur(8px)',
      ),
    );
    await confirmation.getByRole('button', { name: '取消', exact: true }).tap();
    await confirmation.waitFor({ state: 'hidden' });
    assert.equal(await dialog.evaluate((sheet) => getComputedStyle(sheet).filter), 'none');
    assert.equal(await row(secondId).count(), 1);
    await row(secondId).getByRole('button', { name: '对话操作' }).tap();
    await row(secondId).getByRole('button', { name: '置顶', exact: true }).tap();
    await page.waitForFunction(
      (id) =>
        document.querySelector('.assistant-history [data-thread-id]')?.dataset.threadId === id,
      secondId,
    );
    const beforeReplacement = await row(firstId).evaluate((element) => element.offsetTop);
    await row(secondId).getByRole('button', { name: '对话操作' }).tap();
    await row(secondId).getByRole('button', { name: '删除', exact: true }).tap();
    await confirmation.getByRole('button', { name: '确认删除', exact: true }).tap();
    const exitingRow = page.locator('.assistant-history-row[data-departing]');
    await exitingRow.waitFor({ state: 'attached' });
    const slide = await exitingRow.locator('.assistant-history-slide').evaluate((track) => {
      const animation = track.getAnimations().find(({ id }) => id === 'assistant-history-exit');
      animation.pause();
      animation.currentTime = Number(animation.effect.getTiming().duration) / 2;
      const style = getComputedStyle(track);
      const matrix = new DOMMatrixReadOnly(style.transform);
      const sample = { x: matrix.m41, y: matrix.m42, scale: matrix.a, filter: style.filter };
      animation.play();
      return sample;
    });
    assert(
      slide.x === 0 && slide.y > 0 && slide.y < 12 &&
        slide.scale < 1 && slide.scale > 0.94 && slide.filter.startsWith('blur('),
      'deleted row sinks, shrinks and blurs without horizontal movement',
    );
    await row(secondId).waitFor({ state: 'detached' });
    assert(
      (await row(firstId).evaluate((element) => element.offsetTop)) < beforeReplacement,
      'remaining history rows slide up to fill the removed row',
    );
    assert.equal((await read()).activeId, null);
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), demoKey),
      'legacy-demo-history',
    );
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
    const exitGeometry = await dialog.locator('.workbench-sheet-panel').evaluate((panel) => {
      const motion = panel.getAnimations().find(({ animationName }) => animationName === 'workbench-sheet-exit');
      motion.pause();
      motion.currentTime = Number(motion.effect.getTiming().duration) * 0.9;
      const dock = document.querySelector('.tab-bar');
      const result = {
        revealsDock: panel.getBoundingClientRect().top > dock.getBoundingClientRect().top,
        visibility: getComputedStyle(dock).visibility,
        opacity: getComputedStyle(dock).opacity,
      };
      motion.play();
      return result;
    });
    assert.deepEqual(exitGeometry, { revealsDock: true, visibility: 'visible', opacity: '1' });
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(
      await page.locator('.tab-bar').evaluate((dock) => getComputedStyle(dock).visibility),
      'visible',
    );
    await page.evaluate(([key, id]) => {
      const store = JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key, JSON.stringify({ ...store, activeId: id }));
    }, [historyKey, firstId]);
    await page.reload();
    await page.getByRole('heading', { name: '今天想安排什么？' }).waitFor();
    await page.goto(`${origin}/#/me/ai?from=assistant`);
    await page.getByText('DeepSeek 已启用', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'AI 助手', exact: true }).tap();
    assert.equal(await page.getByText('模型未连接', { exact: false }).count(), 0);
    await button('历史对话').tap();
    await row(firstId).waitFor();
    assert.equal((await read()).threads.length, 1);
    await page.evaluate((key) => {
      const store = JSON.parse(localStorage.getItem(key));
      for (let index = 1; index <= 7; index++) {
        store.threads.push({
          id: `history-${index}`,
          messages: [{ id: `history-message-${index}`, at: new Date().toISOString(), role: 'user', text: `对话 ${index}` }],
        });
      }
      localStorage.setItem(key, JSON.stringify(store));
    }, historyKey);
    await page.reload();
    await button('历史对话').tap();
    const history = dialog.locator('.assistant-history');
    assert.equal(await history.locator('li').count(), 8);
    assert.deepEqual(
      await history.evaluate((list) => [list.clientHeight, list.scrollHeight, list.firstElementChild.offsetHeight]),
      [6 * 52, 8 * 52, 52],
    );
    const last = row('history-7').getByRole('button', { name: /对话 7/ });
    await last.scrollIntoViewIfNeeded();
    assert(await history.evaluate((list) => list.scrollTop > 0 && list.parentElement.scrollTop === 0));
    await last.tap();
    await page.getByRole('article', { name: '你的消息' }).getByText('对话 7', { exact: true }).waitFor();
    await page.goto(`${origin}/#/me/ai?from=assistant`);
    await page.getByText('DeepSeek 已启用', { exact: true }).waitFor();
    await button('移除密钥').tap();
    await page.getByText('已移除此设备上的密钥。', { exact: true }).waitFor();
    await page.reload();
    await page.getByText('尚未连接 AI 服务', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    releaseHold();
    await context.close();
  }
}
