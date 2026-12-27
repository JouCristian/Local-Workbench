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
  let releaseBackground;const background=new Promise(resolve=>releaseBackground=resolve);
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
      if (prompt === '测试首包超时' && input.stream) {
        await route.fulfill({ status: 504, body: 'upstream timeout' });
        return;
      }
      if (!input.stream) {
        const content = prompt === '测试首包超时' ? '完整回复重试成功。' : 'OK';
        await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
        return;
      }
      if (prompt==='后台生成验证')await background;
      if (prompt === '等待后停止') await heldReply;
      const priorAttempts = requests.filter(({ input }) => input.messages.at(-1).content === prompt).length;
      const body =
        Array.isArray(prompt) ? delta('已收到附件。') + stop :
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
      assert.equal(await row.evaluate(el=>getComputedStyle(el).scrollSnapType),'x mandatory')
      if(browser.browserType().name==='chromium'){
 const session=await context.newCDPSession(page)
 const box=await row.boundingBox()
 for(const dx of [0,20,48,85,115]){
 await session.send('Input.dispatchTouchEvent',{type:dx?'touchMove':'touchStart',touchPoints:[{x:box.x+box.width*.75-dx,y:box.y+24}]})
 await page.waitForTimeout(32)
 }
 assert(await row.evaluate(el=>el.scrollLeft>0),'row tracks a finger before release')
 await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
 await session.detach()
 }else await row.evaluate(el=>el.scrollTo({left:el.scrollWidth,behavior:'smooth'}))
      await row.locator('[inert]').waitFor({state:'detached'})
      await page.waitForFunction(el => el.scrollLeft === 206, await row.elementHandle(), {timeout:2000});
      assert.equal(await row.evaluate(el=>el.scrollLeft),206)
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
    const noticeEntrance = page.waitForFunction(()=>document.querySelector('.me-ai-notice[data-success]')?.getAnimations().length>0);
    await key.fill(fixtureKey);
    await button('测试并启用').tap();
    await page.getByText('DeepSeek 已启用').waitFor();
    await page.locator('.me-ai-enable[data-feedback="drawing"]').waitFor();
    assert.equal(await button('移除密钥').count(), 0);
    await button('移除密钥').waitFor();
    const success = page.getByText('连接通过，可以返回 AI 助手开始对话。', { exact: true });
    await success.waitFor();
    await noticeEntrance;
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
    await Promise.all([
      page.locator('.screen-stack[data-transition="pop"]').waitFor(),
      page.getByRole('link', { name: 'AI 助手', exact: true }).tap(),
    ]);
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

    assert.equal(await button('开始语音输入').count(), 0);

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
    await field.fill('待发送草稿')
    await button('长期记忆').tap()
    await page.waitForURL('**/assistant/memory')
    await page.locator('main:not([data-transition])').waitFor()
    await button('新增记忆').tap()
    await page.getByLabel('记忆内容').fill('我喜欢简洁回复')
    const memoryFrame = page.locator('.app-frame[data-screen="assistant-memory"]')
    const resting = await memoryFrame.evaluate(el=>el.offsetHeight)
    await page.evaluate(()=>{
      const vv=visualViewport
      Object.defineProperties(vv,{height:{value:vv.height-320,configurable:true},offsetTop:{value:100,configurable:true}})
      vv.dispatchEvent(new Event('resize'))
    })
    await page.waitForTimeout(550)
    assert(await memoryFrame.evaluate((el,h)=>{
      const rect=el.getBoundingClientRect()
      const panel=document.querySelector('[data-kind="memory-editor"] .workbench-sheet-panel').getBoundingClientRect()
      return el.offsetHeight===h && Math.abs(rect.top-100)<2 && Math.abs(panel.bottom-100-h)<3 &&
        Math.abs(document.querySelector('[data-kind="memory-editor"] .workbench-sheet-content').getBoundingClientRect().bottom-100-visualViewport.height)<3
    },resting),'keyboard moves only the editor')
    await page.evaluate(()=>{
      delete visualViewport.height
      delete visualViewport.offsetTop
      visualViewport.dispatchEvent(new Event('resize'))
    })
    await page.waitForTimeout(380)
    await button('添加记忆').tap()
    await button('编辑记忆').tap()
    await page.getByLabel('记忆内容').fill('我喜欢表格')
    await button('保存记忆').tap()
    await button('删除记忆').tap()
    await page.getByRole('alertdialog').getByRole('button',{name:'取消'}).tap()
    await page.locator('.ai-fact').getByText('我喜欢表格').waitFor()
    await button('新增记忆').tap()
    await page.getByLabel('记忆内容').fill('临时测试')
    await button('添加记忆').tap()
    await button('删除记忆').first().tap()
    await page.getByRole('alertdialog').getByRole('button',{name:'确认删除'}).tap()
    await page.getByText('临时测试').first().waitFor({state:'detached'})
    await page.locator('.nav-back').tap()
    await page.waitForURL('**/assistant')
    await page.locator('main:not([data-transition])').waitFor()
    assert.equal(await field.inputValue(),'待发送草稿')
    await field.fill('')
    await button('搜索对话').tap()
    await page.waitForFunction(()=>Math.abs(document.querySelector('.ai-search-top')?.getBoundingClientRect().top-document.querySelector('.assistant-top-nav').getBoundingClientRect().bottom-10)<1)
    await page.getByLabel('搜索历史消息').fill('第一条')
    await page.locator('.ai-hit').first().waitFor()
    await page.waitForTimeout(450)
    assert(await page.locator('.ai-search-top').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight/2+1))
    assert(await page.evaluate(()=>getComputedStyle(document.querySelector('.assistant-top-nav')).filter==='none' && getComputedStyle(document.querySelector('.assistant-page')).filter.includes('blur')))
    await page.locator('.ai-hit').first().tap()
    await page.locator('.ai-library').waitFor({state:'detached'})
    await page.waitForFunction(()=>CSS.highlights?.has('assistant-match')||typeof Highlight==='undefined')
    await button('编辑重发').tap()
    assert.equal(await field.inputValue(),'第一条真实对话')
    await send('第二个问题');
    await page
      .getByRole('article', { name: 'DeepSeek 回复' })
      .last()
      .getByText('这是真实链路测试回复。')
      .waitFor();
    await button('发送消息').waitFor();
    assert(requests.at(-1).input.messages[0].content.includes("我喜欢表格"));
    assert.deepEqual(
      requests.at(-1).input.messages.filter(({ role }) => role !== 'system').map(({ content }) => content),
      ['第一条真实对话', '这是真实链路测试回复。', '第二个问题'],
    );
    assert.equal(requests.at(-1).input.model, 'deepseek-v4-pro');
    assert.equal(requests.at(-1).authorized, true);
    assert.equal(requests.at(-1).input.stream, true);
    assert.equal(await page.locator('.assistant-card').count(), 0);

    const answer=page.locator('.assistant-reply').nth(1)
    await answer.getByRole('button',{name:'重新生成'}).waitFor()
    assert.equal(await answer.locator('.ai-msg-tools button').count(),2)
    assert.equal(await answer.locator('.assistant-reply-bubble .ai-msg-tools').count(),0)
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.testCopy=text}}}))
    await answer.getByRole('button',{name:'复制回答'}).tap()
    await answer.locator('.auth-stroke-tick').waitFor()
    assert(await page.evaluate(()=>!!window.testCopy))
    assert.match(await answer.locator('.ai-msg-tools time').innerText(),/^\d{2}:\d{2}$/)
    const previousRequests=requests.length
    await answer.getByRole('button',{name:'重新生成'}).tap()
    await page.waitForFunction(()=>document.querySelectorAll('.assistant-reply')[1]?.getAnimations().length>0)
    await page.waitForTimeout(420)
    await answer.locator('.ai-msg-tools').waitFor()
    assert.equal(requests.length,previousRequests+1)
    assert.equal(await page.locator('.assistant-reply').count(),2)
    assert.equal(requests.at(-1).input.messages.at(-1).content,'第二个问题')
    await send('后台生成验证')
    await button('停止生成').waitFor()
    await page.locator('.tab-link[data-tab="today"]').tap()
    await page.locator('main:not([data-transition])').waitFor()
    await page.waitForTimeout(750)
    releaseBackground()
    await page.waitForTimeout(500)
    await page.locator('.tab-link[data-tab="assistant"]').tap()
    await page.locator('.assistant-reply').last().getByText('这是真实链路测试回复。').waitFor()
    assert.equal(requests.filter(({input})=>input.messages.at(-1).content==='后台生成验证').length,1)
    await page.locator('main:not([data-transition])').waitFor()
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
    await send('测试首包超时');
    await page.getByText('完整回复重试成功。', { exact: true }).waitFor();
    assert.deepEqual(requests.filter(({ input }) => input.messages.at(-1).content === '测试首包超时')
      .map(({ input }) => input.stream), [true, false]);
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
    const beforeFiles = requests.length;
    let uploads = 0;
    await page.route('https://api.deepseek.com/files', async (route) => {
      const request = route.request();
      uploads++;
      assert.equal((await request.allHeaders()).authorization, `Bearer ${fixtureKey}`);
      assert.match(request.postData(), /text_recognition/);
      assert.match(request.postData(), /3600/);
      await route.fulfill({ json: { id: 'file-api-fixture-document' } });
    });
    await headerModel.selectOption('deepseek-flash');
    await button('添加附件').tap();
    const attachmentSheet = page.getByRole('dialog', { name: '添加附件' });
    await attachmentSheet.getByRole('button', { name: '添加图片' }).waitFor();
    await attachmentSheet.locator('input[accept="image/*"]').setInputFiles({
      name: '截图.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8kQAAAAASUVORK5CYII=', 'base64'),
    });
    await attachmentSheet.waitFor({ state: 'detached' });
    await button('添加附件').tap();
    await attachmentSheet.getByRole('button', { name: '添加文件' }).waitFor();
    await attachmentSheet.locator('input:not([accept="image/*"])').setInputFiles([
      { name: '计划.txt', mimeType: 'text/plain', buffer: Buffer.from('工作台文件内容') },
      { name: '说明.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 fixture') },
    ]);
    await attachmentSheet.waitFor({ state: 'detached' });
    await button('截图.png').tap()
    await page.locator('dialog[open].ai-preview img').waitFor()
    await button('关闭预览').tap()
    await page.locator('dialog[open].ai-preview').waitFor({state:'detached'})
    await button('计划.txt').tap()
    await page.locator('dialog[open].ai-preview pre').getByText('工作台文件内容').waitFor()
    await button('关闭预览').tap()
    await page.locator('dialog[open].ai-preview').waitFor({state:'detached'})
    assert.equal(uploads, 0);
    assert.equal(requests.length, beforeFiles);
    await button('发送消息').tap();
    await page.waitForFunction(()=>document.querySelectorAll('.assistant-file-flight').length===3)
    await page.getByText('已收到附件。', { exact: true }).waitFor();
    const thumb=page.locator('.assistant-attachment-names img').last()
    const cachedThumb=await thumb.getAttribute('src')
    await page.locator('.tab-link[data-tab="today"]').tap()
    await page.locator('.assistant-page').waitFor({state:'detached'})
    await page.locator('.tab-link[data-tab="assistant"]').tap()
    await thumb.waitFor()
    assert.equal(await thumb.getAttribute('src'),cachedThumb)
    await page.locator('main:not([data-transition])').waitFor()
    assert.equal(uploads, 1);
    const content = requests.at(-1).input.messages.at(-1).content;
    assert(content.some((part) => part.type === 'image_url' && part.image_url.url.startsWith('data:image/png;base64,')));
    assert(content.some((part) => part.type === 'text' && part.text.includes('工作台文件内容')));
    assert(content.some((part) => part.type === 'file' && part.file_id === 'file-api-fixture-document'));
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
    await row(firstId).getByRole('button',{name:'重命名'}).tap()
    const rename=page.getByRole('dialog',{name:'重命名对话'})
    await rename.locator('input').fill('学习规划')
    await rename.getByRole('button',{name:'确认修改'}).tap()
    await rename.waitFor({state:'detached'})
    assert.equal((await read()).threads.find(t=>t.id===firstId).title,'学习规划')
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
          (button) => button.closest('li').scrollLeft,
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
      const followingTrack = track.parentElement.nextElementSibling.querySelector('.assistant-history-slide');
      const sample = {
        x: matrix.m41, y: matrix.m42, scale: matrix.a, filter: style.filter,
        divider: style.boxShadow, followingDivider: getComputedStyle(followingTrack).boxShadow,
      };
      animation.play();
      return sample;
    });
    assert(
      slide.x === 0 && slide.y > 0 && slide.y < 12 &&
        slide.scale < 1 && slide.scale > 0.94 && slide.filter.startsWith('blur('),
      'deleted row sinks, shrinks and blurs without horizontal movement',
    );
    assert.match(slide.divider, /0px -1px/);
    assert.match(slide.divider, /inset/);
    assert.equal(slide.followingDivider, 'none');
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
