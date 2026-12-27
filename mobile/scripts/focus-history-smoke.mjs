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

        const { ActivityDetailPage } = await import('/src/Activity.tsx');
        const F = await import('/src/focus-records.ts');
        const day = '2025-01-12',
          base = F.parseLocalDateTime(day, '21:15');
        const m = 60000;
        const row = F.withSpans(
          {
            ...F.manual(day),
            started: base,
            ended: base + 114 * m,
            scheduleId: 'gone',
            scheduleTitle: '校园跑',
            title: '校园跑',
          },
          [
            [base, base + 30 * m],
            [base + 91 * m, base + 114 * m],
          ],
        );
        if (
          row.duration !== 53 * m ||
          row.pausedMs !== 61 * m ||
          F.resize(row, base - m, row.ended).duration !== 54 * m
        )
          throw Error('duration');
        if (F.overlaps(row, { ...row, id: 'gap', segments: [[base + 30 * m, base + 91 * m]] }))
          throw Error('gap');
        await F.persist('demo', undefined, row);
        const overnight = F.withSpans(
          { ...F.manual(day), started: base + 135 * m, ended: base + 195 * m },
          [[base + 135 * m, base + 195 * m]],
        );
        if (overnight.minutes.map((x) => x.minutes).join() !== '30,30') throw Error('overnight');
        await F.persist('night', undefined, overnight);
        const next = F.focusRecordsForDay('night', '2025-01-13')[0];
        if (next.startTime !== '23:30' || next.dayMinutes !== 30) throw Error('night display');
        const shorter = F.resize(next.record, next.record.started, next.record.ended - 10 * m);
        if (shorter.minutes.map((x) => x.minutes).join() !== '30,20') throw Error('night edit');
        const legacy = { ...row, segments: undefined, source: undefined };
        let rejected = false;
        try {
          F.resize(legacy, base - m, row.ended);
        } catch {
          rejected = true;
        }
        if (!rejected) throw Error('lost pause');
        const root = dom.createRoot(document.body.appendChild(document.createElement('div')));
        root.render(
          React.createElement(ActivityDetailPage, {
            kind: 'focus',
            day,
            today: day,
            records: { events: [], tasks: [] },
            allData: { tasks: [{ id: 't', title: '学习' }], schedules: [], projects: [] },
          }),
        );
      });
      await p.addStyleTag({
        content:
          '.activity-subpage{position:fixed!important;inset:0!important;background:var(--bg-canvas);z-index:200!important;overflow:auto}',
      });
      const tap = (name) => p.getByRole('button', { name, exact: true }).tap();
      const top = await p.locator('.activity-subpage-summary').first().boundingBox();
      const bottom = await p.locator('.fe-add').boundingBox();
      assert.equal(top.width, bottom.width);
      assert(Math.abs(top.height - bottom.height) < 0.01);
      assert(bottom.y + bottom.height > p.viewportSize().height - 12);
      await p.locator('.activity-focus-card').first().tap();
      await p.getByText('53 分钟', { exact: true }).waitFor();
      await tap('调整专注记录');
      await p.getByText('53:00', { exact: true }).waitFor();
      await p.waitForTimeout(450);
      if (process.env.WB_CAPTURE) await p.screenshot({ path: process.env.TEMP + '/wb-editor.png' });
      const editor = p.locator('.workbench-sheet-panel:has(.fe-meter)');
      const measure = async () => Math.round((await editor.boundingBox()).height);
      const before = await measure();
      await p.getByLabel('结束时间',{exact:true}).fill('20:10');
      await p.locator('.fe-panel button[data-invalid]').waitFor();
      await p.waitForTimeout(540);
      assert.equal(await measure(), before);
      await p.getByLabel('结束时间',{exact:true}).fill('23:09');
      await p.waitForTimeout(550);
      assert.equal(await measure(), before);
      const gap = p.locator('.fe-action').filter({ hasText: '暂停 21:' });
      const x = async () => {
        const b = await gap.locator('svg').last().boundingBox();
        return b.x + b.width / 2;
      };
      const initialX = await x();
      await gap.tap();
      await p.waitForTimeout(560);
      assert(Math.abs((await x()) - initialX) < 0.6);
      const range = p.getByRole('slider');
      await range.focus();
      await range.press('ArrowLeft');
      assert.equal(await range.inputValue(), '3659');
      await range.scrollIntoViewIfNeeded();
      await p.waitForTimeout(300);
      const bounds = await range.boundingBox();

      await p.mouse.move(bounds.x + bounds.width - 2, bounds.y + 24);
      await p.mouse.down();
      await p.mouse.move(bounds.x + bounds.width * 0.4, bounds.y + 24, { steps: 14 });
      await p.mouse.up();
      await p.waitForTimeout(200);
      assert(Math.abs(Number(await range.inputValue()) / 3660 - 0.4) < 0.04);
      await p.waitForTimeout(380);
      assert(await p.locator('.amount-handle').isVisible());
      const clickAt = async (fraction) =>
        p.mouse.click(bounds.x + bounds.width * fraction, bounds.y + 24);
      await clickAt(0.8);
      await p.waitForTimeout(400);
      assert(Math.abs(Number(await range.inputValue()) / 3660 - 0.8) < 0.01);
      await p.mouse.move(bounds.x + bounds.width * 0.8, bounds.y + 24);
      await p.mouse.down();
      await p.mouse.move(bounds.x - 34, bounds.y + 24, { steps: 8 });
      await p.waitForTimeout(220);
      assert.equal(await range.inputValue(), '1');
      await p.waitForTimeout(100);
      assert((await p.locator('.amount-handle>div').boundingBox()).width > 53);
      await p.mouse.move(bounds.x + bounds.width + 38, bounds.y + 24, { steps: 8 });
      await p.mouse.up();
      await p.waitForTimeout(480);
      assert.equal(await range.inputValue(), '3660');
      assert(Math.abs((await p.locator('.amount-handle>div').boundingBox()).width - 48) < 0.5);
      await clickAt(0.4);
      await p.waitForTimeout(400);
      if (process.env.WB_CAPTURE) await p.screenshot({ path: process.env.TEMP + '/wb-wave.png' });
      await gap.tap();
      await p.waitForTimeout(500);
      assert.equal(await measure(), before);
      await p.getByRole('button', { name: /补回全部暂停.*61 分钟/ }).evaluate((el) => el.click());
      await p.waitForTimeout(110);
      const mid = await measure();
      await p.waitForTimeout(430);
      const after = await measure();
      console.log(engine.name(), { before, mid, after, initialX });
      // The editor now pins the header and footer while the inner list scrolls.
      assert.equal(mid,before);assert.equal(after,before);

      await p.getByText('01:54:00', { exact: true }).waitFor();
      await tap('恢复原始计时');
      await p.getByText('53:00', { exact: true }).waitFor();
      await p.getByLabel('关联对象').selectOption('tt');
      await tap('保存专注记录');
      await p.locator('.focus-slot-sheet').waitFor({ state: 'detached' });
      await p.locator('.activity-focus-card').filter({ hasText: '学习' }).waitFor();
      await tap('＋ 补录专注');
      await tap('保存专注记录');
      await p.locator('.fe-panel').waitFor({ state: 'detached' });
      assert.equal(await p.locator('.activity-focus-card').count(), 2);
      await tap('＋ 补录专注');
      await tap('保存专注记录');
      await p.getByText(/与「自由专注」重叠/).waitFor();
      const h = await measure();
      await p.getByLabel('开始时间',{exact:true}).fill('23:59');
      await p.waitForTimeout(520);
      assert.equal(await measure(), h);
      await p.getByLabel('开始时间',{exact:true}).fill('23:40');
      await p.getByRole('button', { name: '保存专注记录', exact: true }).waitFor();
      assert.equal(await measure(), h);
      assert.deepEqual(errors, []);
      console.log(engine.name(), 'PASS');
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
