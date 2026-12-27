import { createServer } from 'vite';
import { chromium, webkit, devices } from 'playwright';
import assert from 'node:assert/strict';
process.env.VITE_SUPABASE_URL = '';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = '';
const server = await createServer({ server: { host: '127.0.0.1', port: 0,hmr:false } });
try {
  await server.listen();
  for (const engine of [webkit, chromium]) {
    const browser = await engine.launch(engine === webkit ? {} : { channel: 'msedge' });
    try {
      const page = await browser.newPage(devices['iPhone 14']);
      page.setDefaultTimeout(6000);
      await page.goto(server.resolvedUrls.local[0]);
      await page.evaluate(async () => {
        const { createElement: h } = (await import('/node_modules/.vite/deps/react.js')).default;
        const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js'))
          .default;
        const { default: Markdown } = await import('/src/AssistantMarkdown.tsx');
        const { ReplyLinks } = await import('/src/ReplyLinks.ts');
        const fixture = document.createElement('div');
        document.body.appendChild(fixture);
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (text) => {
              window.copied = text;
            },
          },
        });
        const value = {
          tasks: [{ title: '阅读论文', id: 'a', status: 'todo' }],
          schedules: [{ title: '项目评审', date: '2026-12-19', id: 'meeting' },
            {id:'run',title:'校园跑',date:'2026-12-17',start_time:'20:20',completed_at:'done'},
            {id:'older',title:'校园跑',date:'2026-12-16',start_time:'20:20'},
            {id:'day',title:'计算机网络复习—第二章',date:'2026-12-17',start_time:'14:00'},
            {id:'evening',title:'计算机网络复习—第三章',date:'2026-12-17',start_time:'21:30'}],
          existing: (t) => (window.last = t.id),
          task: (t) => (window.last = t.id),
          schedule: (d, t) => (window.last = [d, t]),
        };
        const text = [
          '## 计划',
          '我可以帮你看看今天的安排。已读取 2026-12-17 的日程。已安排 2026-12-19 08:30 项目评审。阅读论文，建议安排在 2026-12-19 09:30。',
          '- **校园跑** 20:20–21:20 已完成', '- 21:30 的计算机网络复习', '- 21:30 的计网复习', '', '## 详情',
          '正文'.repeat(320),
          '',
          '|项目|时长|',
          '|---|---|',
          '|**阅读论文**|30|',
          '|项目评审|60|',
          '|查看任务：阅读论文|详情|',
          '',
          '```js',
          'let n = 1',
          '```',
        ].join('\n');
        createRoot(fixture).render(h(ReplyLinks.Provider, { value }, h(Markdown, { text,sentAt:'2026-12-17T22:31:00' })));
      });
      const ui = page.locator('body > div > .assistant-markdown');
      await ui.locator('.reply-link').first().waitFor({ state: 'attached' });
      assert.equal(await ui.locator('details').count(), 0);
      assert.deepEqual(await ui.locator('.reply-link').allTextContents(), [
        '项目评审',
        '阅读论文',
        '2026-12-19 09:30',
        '校园跑','计算机网络复习','计网复习','查看任务：阅读论文',
      ]);
      const table=ui.locator('.assistant-markdown-table');
      assert.equal(await table.locator('button').count(),1);
      assert.equal(await table.locator('strong button').count(),0);
      assert.equal(await table.getAttribute('tabindex'),null);
      for (const [title, expected] of [
        ['项目评审', 'meeting'],['校园跑','run'],['计算机网络复习','evening'],['计网复习','evening'],
        ['阅读论文', 'a'],
        ['2026-12-19 09:30', ['2026-12-19', '09:30']],
      ]) {
        await ui
          .getByText(title, { exact: true })
          .first()
          .evaluate((e) => e.click());
        assert.deepEqual(await page.evaluate(() => window.last), expected);
      }
      for (const [name, value] of [
        ['复制表格', '项目\t时长\n阅读论文\t30\n项目评审\t60\n查看任务：阅读论文\t详情'],
        ['复制代码', 'let n = 1'],
      ]) {
        await ui.getByLabel(name).evaluate((e) => e.click());
        assert.equal(await page.evaluate(() => window.copied.trim()), value);
      }

      await page.evaluate(async () => {
        const { createElement: h } = (await import('/node_modules/.vite/deps/react.js')).default;
        const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js'))
          .default;
        const {FogSwap}=await import('/src/FogSwap.tsx')
        const sample=document.createElement('div')
        document.body.append(sample)
        sample.className='assistant-reply-text'
        const root=createRoot(sample)
        window.stageSample=label=>root.render(h('p',{className:'assistant-reply-status ai-thinking'},h(FogSwap,{inline:true,compact:true,view:label},label)))
        window.stageSample('正在准备操作预览')
      })
      for(const label of ['正在准备操作预览','正在核对调整结果…']){
        await page.evaluate(label=>window.stageSample(label), label)
        const status=page.locator('.ai-thinking .fog-swap-current').filter({hasText:label})
        await status.waitFor({state:'visible'})
        await page.waitForFunction(label=>{
          const el=[...document.querySelectorAll('.ai-thinking .fog-swap-current')].find(e=>e.textContent===label)
          if(!el)return false
          const style=getComputedStyle(el)
          return Number(style.opacity)>.8&&style.webkitTextFillColor!=='rgba(0, 0, 0, 0)'&&style.webkitTextFillColor!=='transparent'
        },label)
      }
      await page.evaluate(async () => {
        const {createElement:h}=(await import('/node_modules/.vite/deps/react.js')).default
        const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default
        const { useAssistantScroll } = await import('/src/assistant-scroll.ts');
        function Chat() {
          const ref = useAssistantScroll(true, 'a', true);
          return h(
            'div',
            {
              ref,
              id: 'stream-test',
              style: { height: 200, overflow: 'auto', position: 'fixed', top: 0, width: 210 },
            },
            h(
              'div',
              { className: 'assistant-pane' },
              h(
                'div',
                { className: 'content-fade-layer' },
                h(
                  'div',
                  { className: 'assistant-chat' },
                  h('div', { 'data-message-id': 'reply', style: { height: 700 } }),
                ),
              ),
            ),
          );
        }
        createRoot(document.body.appendChild(document.createElement('div'))).render(h(Chat));
      });
      const stream = page.locator('#stream-test');
      await stream.waitFor();
      const gap = () => stream.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
      await stream.evaluate(async (el) => {
        for (let i = 0; i < 15; i++) {
          el.querySelector('[data-message-id]').style.height = 720 + i * 24 + 'px';
          await new Promise((r) => setTimeout(r, 40));
        }
      });
      await page.waitForTimeout(650);
      assert((await gap()) <= 2, 'output keeps following');
      await stream.evaluate((el) => {
        el.scrollTop = 0;
      });
      await page.waitForTimeout(120);
      assert((await gap()) <= 2, 'ignore unsolicited jump');
      await stream.evaluate((el) => {
        el.dispatchEvent(new WheelEvent('wheel', { deltaY: -200 }));
        el.scrollTop -= 200;
      });
      await page.waitForTimeout(90);
      const position = await stream.evaluate((el) => el.scrollTop);
      await stream.evaluate((el) => {
        el.querySelector('[data-message-id]').style.height = '1400px';
      });
      await page.waitForTimeout(400);
      assert.equal(await stream.evaluate((el) => el.scrollTop), position);
      await stream.evaluate((el) => {
        el.dispatchEvent(new WheelEvent('wheel', { deltaY: 500 }));
        el.scrollTop = el.scrollHeight;
      });
      await page.waitForTimeout(90);
      await stream.evaluate((el) => {
        el.querySelector('[data-message-id]').style.height = '1600px';
      });
      await page.waitForTimeout(650);
      assert((await gap()) <= 2, 'manual return resumes following');
      await stream.evaluate(el=>el.dispatchEvent(new Event('touchstart')));
      await page.waitForTimeout(520);
      const dragged=await stream.evaluate(el=>{
        el.scrollTop-=180;
        el.querySelector('[data-message-id]').style.height='1850px';
        return el.scrollTop;
      });
      await page.waitForTimeout(500);
      assert.equal(await stream.evaluate(el=>el.scrollTop),dragged,'hold during streaming');
      await stream.evaluate(el=>el.dispatchEvent(Object.assign(new Event('touchend'),{touches:[]})));
      await page.waitForTimeout(340);
      assert.equal(await stream.evaluate(el=>el.scrollTop),dragged,'release keeps reading position');
      console.log(engine.name(), 'reply links and stream PASS');
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
