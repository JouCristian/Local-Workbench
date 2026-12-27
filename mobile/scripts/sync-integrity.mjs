import { createServer } from 'vite';
import { webkit, chromium } from 'playwright';
import assert from 'node:assert/strict';
process.env.VITE_SUPABASE_URL = '';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = '';
const server = await createServer({
  plugins: [
    {
      name: 'sync-test',
      enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/assistant-sync.ts'))
          return code.replace(
            "import('./cloud-auth')",
            'Promise.resolve({requireClient:()=>window.fakeCloud})',
          );
      },
    },
  ],
  server: { host: '127.0.0.1', port: 0, hmr: false },
});
await server.listen();
try {
  for (const engine of [webkit, chromium]) {
    const browser = await engine.launch(engine === webkit ? {} : { channel: 'msedge' });
    try {
      const context = await browser.newContext();
      const pages = await Promise.all([context.newPage(), context.newPage()]);
      await Promise.all(pages.map((p) => p.goto(server.resolvedUrls.local[0])));
      await Promise.all(
        pages.map((p, index) =>
          p.evaluate(async (i) => {
            const q = await import('/src/offline-queue.ts');
            for (let n = 0; n < 10; n++)
              q.enqueueWorkspaceOp('u', {
                id: i + '-' + n,
                createdAt: new Date().toISOString(),
                changes: [],
              });
          }, index),
        ),
      );
      const results = await pages[0].evaluate(async () => {
        const q = await import('/src/offline-queue.ts');
        const f = await import('/src/focus-records.ts');
        const g = await import('/src/growth-data.ts');
        const { nextFreeSlot } = await import('/src/live-schedule.ts');
        const { writeAssistantStore } = await import('/src/assistant-conversations.ts');
        const first = q.readWorkspaceOutbox('u');
        q.finishOp('u', first[0], 'changed');
        const orig = Storage.prototype.setItem;
        let blocked = false;
        localStorage.setItem('history', 'old');
        Storage.prototype.setItem = () => {
          throw Error('quota');
        };
        try {
          q.enqueueWorkspaceOp('u', first[0]);
        } catch {
          blocked = true;
        }
        const saved = writeAssistantStore('history', { threads: [] });
        Storage.prototype.setItem = orig;
        const d = '2026-01-01';
        const now = new Date(d + 'T23:45:00');
        const a = { date: d, start_time: '11:00', leave_minutes: '20' };
        const slot = (t) => nextFreeSlot([a], d, new Date(d + 'T' + t + ':00'));
        const entry = {
          id: 'focus',
          started: 10000,
          ended: 130000,
          duration: 120000,
          minutes: [{ day: d, minutes: 2 }],
          projectId: 'p',
        };
        q.enqueueFocusOp('u', { id: entry.id, action: 'save', entry, queuedAt: '1' });
        const report = g.analyze(
          { projects: [{ id: 'p', title: 'Study' }], tasks: [], schedules: [] },
          {},
          'u',
          d,
          0,
          d,
        );
        q.enqueueFocusOp('u', { id: entry.id, action: 'delete', entry, queuedAt: '2' });
        q.finishOp('u', q.readFocusOutbox('u')[0]);
        return [
          first.length,
          q.readWorkspaceOutbox('u').length,
          blocked,
          saved,
          localStorage.getItem('history'),
          nextFreeSlot([], d, now),
          slot('10:00').end,
          slot('11:15').start,
          report.actual,
          report.projects,
          f.readFocusRecords('u').length,
          q.readFocusOutbox('u').length,
        ];
      });
      assert.deepEqual(results, [
        20,
        19,
        true,
        false,
        'old',
        { start: '23:45', end: '24:00', minutes: 15 },
        '10:30',
        '11:40',
        2,
        [['Study', 2]],
        0,
        1,
      ]);
      const ai = await pages[0].evaluate(async () => {
        const a = await import('/src/assistant-sync.ts');
        const k = 'workbench:mobile-assistant-deepseek:v1:cloud:u:preferences';
        const initial = { items: ['测试记忆'], auto: true };
        localStorage.setItem(k, JSON.stringify(initial));
        let value = null,
          version = null;
        window.fakeCloud = {
          rpc: async (name, args) => {
            if (args.payload) {
              if (args.known !== version) throw Error();
              value = args.payload;
              version = 'one';
            }
            return { data: { epoch: 0, version, value: version === args.known ? null : value } };
          },
        };
        await a.syncAssistant('u', 'memory');
        const uploaded = value?.items[0];
        version = 'two';
        value = { items: ['移入记忆'], auto: true };
        await a.syncAssistant('u', 'memory');
        const pulled = JSON.parse(localStorage.getItem(k)).items[0];
        version = 'three';
        value = { items: ['远端更新'], auto: true };
        localStorage.setItem(k, JSON.stringify(initial));
        await a.syncAssistant('u', 'memory');
        return [
          uploaded,
          pulled,
          a.status('u', 'memory'),
          value.items[0],
          JSON.parse(localStorage.getItem(k)).items[0],
        ];
      });
      assert.deepEqual(ai, ['测试记忆', '移入记忆', '需要核对', '远端更新', '测试记忆']);
      console.log(engine.name(), 'sync PASS');
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
