import { createServer } from 'vite';
import { chromium, webkit, devices } from 'playwright';
import assert from 'node:assert/strict';
process.env.VITE_SUPABASE_URL = '';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = '';
const server = await createServer({ server: { host: '127.0.0.1', port: 0 } });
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
          tasks: [{ title: '阅读论文', id: 'a' }],
          task: (t) => (window.last = t.id),
          schedule: (d, t) => (window.last = [d, t]),
        };
        const text = [
          '## 计划',
          '阅读论文 2026-12-19 09:30',
          '## 详情',
          '正文'.repeat(320),
          '',
          '|项目|时长|',
          '|---|---|',
          '|阅读论文|30|',
          '',
          '```js',
          'let n = 1',
          '```',
        ].join('\n');
        createRoot(fixture).render(h(ReplyLinks.Provider, { value }, h(Markdown, { text })));
      });
      const ui = page.locator('body > div > .assistant-markdown');
      await ui.locator('details').waitFor({ state: 'attached' });
      assert.equal(await ui.locator('details button').count(), 2);
      for (const [title, expected] of [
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
        ['复制表格', '项目\t时长\n阅读论文\t30'],
        ['复制代码', 'let n = 1'],
      ]) {
        await ui.getByLabel(name).evaluate((e) => e.click());
        assert.equal(await page.evaluate(() => window.copied.trim()), value);
      }
      console.log(engine.name(), 'PASS');
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
