import { createServer } from 'vite';
import { webkit, chromium, devices } from 'playwright';
import assert from 'node:assert/strict';
process.env.VITE_SUPABASE_URL = '';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = '';
const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false } });
await server.listen();
try {
  for (const engine of [webkit, chromium]) {
    const browser = await engine.launch(engine === webkit ? {} : { channel: 'msedge' });
    try {
      const p = await browser.newPage({
        ...devices['iPhone 14'],
        deviceScaleFactor: 1,
        timezoneId: 'Asia/Shanghai',
      });
      p.setDefaultTimeout(10000);
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(server.resolvedUrls.local[0] + '#/growth');
      await p.getByText('登录云端账户后查看你的统计数据').waitFor();

      await p.evaluate(async () => {
        const { default: React } = await import('/node_modules/.vite/deps/react.js');
        const { default: dom } = await import('/node_modules/.vite/deps/react-dom_client.js');
        const { AgendaDetail } = await import('/src/AgendaDetail.tsx');
        const item = {
          id: 'a',
          title: '复习',
          period: 'exact',
          date: '2026-12-18',
          start_time: '09:00',
          end_time: '10:00',
          updated_at: '2026-12-17T00:00:00Z',
        };
        const data = {
          tasks: [],
          events: [],
          stages: [],
          projects: [],
          schedules: [item, { ...item, id: 'b', title: '会议', date: '2026-12-19' }],
        };
        window.writes = [];
        dom.createRoot(document.body.appendChild(document.createElement('div'))).render(
          React.createElement(AgendaDetail, {
            open: { kind: 'schedule', item },
            data,
            demo: false,
            commit: async (changes) => window.writes.push(changes),
            setNotice: () => {},
            onDismiss: () => {},
            onEdit: () => {},
            onPlans: () => {},
          }),
        );
      });
      const focus = p.getByRole('button', { name: '开始专注' });
      assert(await focus.isDisabled());
      await p.waitForTimeout(480);
      const state = await p.locator('.agenda-state').boundingBox();
      const time = await p.locator('.agenda-compact-time strong').boundingBox();
      assert(state.y >= time.y + time.height);
      if (process.env.WB_CAPTURE) await p.screenshot({ path: process.env.TEMP + '/wb-agenda.png' });
      const more = p.getByRole('combobox', { name: '更多操作' });
      assert((await more.locator('option').allTextContents()).includes('跳过此次'));
      await more.focus();
      await p.locator('dialog[open]').dispatchEvent('cancel', { cancelable: true });
      assert(await focus.isVisible());
      const trigger = p.getByRole('combobox', { name: '推迟' });
      const confirm = p.getByRole('button', { name: '仍然改期' });
      await trigger.selectOption({ index: 1 });
      await confirm.waitFor();
      assert.equal(await p.evaluate(() => window.writes.length), 0);
      await p
        .locator('.assistant-delete-panel')
        .getByRole('button', { name: '取消', exact: true })
        .tap();
      await confirm.waitFor({ state: 'detached' });
      assert.equal(await p.evaluate(() => window.writes.length), 0);
      await trigger.selectOption({ index: 1 });
      await confirm.tap();
      await p.waitForFunction(() => window.writes.length === 1);
      assert.equal(await p.evaluate(() => window.writes[0][0].record.date), '2026-12-19');
      await p.locator('.agenda-more[data-phase=drawing]').waitFor();
      assert((await more.boundingBox()).width > 75);
      await p.locator('.agenda-more:not([data-phase])').waitFor();
      assert.equal(Math.round((await more.boundingBox()).width), 36);
      await p.reload();
      await p.getByText('登录云端账户后查看你的统计数据').waitFor();
      await p.evaluate(async () => {
        const { default: React } = await import('/node_modules/.vite/deps/react.js');
        const { default: dom } = await import('/node_modules/.vite/deps/react-dom_client.js');
        const { AgendaDetail } = await import('/src/AgendaDetail.tsx');
        const item = {
          id: 'b',
          title: '金融学习',
          due_date: '2026-12-19',
          due_time: '20:30',
          status: 'doing',
          priority: 'medium',
        };
        const data = { tasks: [item], events: [], stages: [], projects: [], schedules: [] };
        dom.createRoot(document.body.appendChild(document.createElement('div'))).render(
          React.createElement(AgendaDetail, {
            open: { kind: 'deadline', item },
            data,
            demo: false,
            commit: async () => {},
            setNotice: () => {},
            onDismiss: () => {},
            onEdit: () => {},
            onPlans: () => (window.plans = true),
          }),
        );
      });
      await more.waitFor();
      const badge = p.locator('.agenda-state');
      assert.equal(await badge.getAttribute('data-tone'), 'work');
      assert.notEqual(
        await badge.evaluate((el) => getComputedStyle(el).color),
        await badge.evaluate((el) =>
          getComputedStyle(el).getPropertyValue('--text-secondary').trim(),
        ),
      );
      const choices = await more.locator('option').allTextContents();
      assert(choices.includes('归档任务') && choices.includes('完成任务'));
      await more.selectOption('完成任务');
      await p.locator('.agenda-more[data-phase=drawing]').waitFor();
      await p.locator('.agenda-more:not([data-phase])').waitFor();
      assert(!choices.some((v) => v.startsWith('关联日程')));
      await p.getByRole('button', { name: '关联日程' }).tap();
      await p.waitForFunction(() => window.plans);
      await p.evaluate(async () => {
        const { scopedDemoKey } = await import('/src/demo-storage.ts');
        const { deepSeekHistoryKey } = await import('/src/assistant-conversations.ts');
        localStorage.setItem(
          scopedDemoKey(deepSeekHistoryKey) + ':preferences',
          JSON.stringify({
            auto: false,
            items: Array.from({ length: 24 }, (_, i) => '客户资料' + i),
          }),
        );
        location.hash = '#/assistant/memory';
      });
      await p.locator('.ai-memory-row').nth(23).waitFor();
      await p.waitForTimeout(800);
      const list = p.locator('.ai-memory-list');
      assert(await list.evaluate((el) => el.scrollHeight > el.clientHeight && el.clientHeight > 0));
      const backup = p.locator('.ai-memory-backup');
      const pos = (await backup.boundingBox()).y;
      await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
      assert.equal((await backup.boundingBox()).y, pos);
      assert(pos > 400 && pos + (await backup.boundingBox()).height <= p.viewportSize().height);
      assert.deepEqual(errors, []);
      console.log(engine.name(), 'PASS');
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
