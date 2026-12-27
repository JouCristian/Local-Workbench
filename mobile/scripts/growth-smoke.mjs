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
      assert.equal(await p.locator('.growth-heat').count(), 0);
      assert.equal(await p.locator('.top-nav').count(), 0);

      // Verify zero vertical shift when switching growth <-> today
      const growthTopBefore = await p.locator('.screen[data-current]').evaluate((el) => el.getBoundingClientRect().top);
      await p.evaluate(() => {
        window.__shiftLog = [];
        const sample = () => {
          const layers = [...document.querySelectorAll('.screen-layer')];
          if (layers.length > 1) {
            window.__shiftLog.push(
              layers.map((l) => ({
                cur: l.hasAttribute('data-current'),
                screenTop: l.querySelector('.screen')?.getBoundingClientRect().top,
              })),
            );
          }
        };
        location.hash = '#/';
        setTimeout(sample, 40);
        setTimeout(sample, 120);
      });
      await p.waitForFunction(
        () =>
          document.querySelector('.app-frame')?.getAttribute('data-screen') === 'today' &&
          document.querySelectorAll('.screen-layer').length === 1,
      );
      const shiftOut = await p.evaluate(() => window.__shiftLog);
      for (const frame of shiftOut) {
        const outgoing = frame.find((x) => !x.cur);
        if (outgoing) {
          assert(
            Math.abs(outgoing.screenTop - growthTopBefore) < 1,
            `Outgoing growth screen shifted vertically: ${outgoing.screenTop} vs ${growthTopBefore}`,
          );
        }
      }
      const todayTopBefore = await p.locator('.screen[data-current]').evaluate((el) => el.getBoundingClientRect().top);
      await p.evaluate(() => {
        window.__shiftIn = [];
        const sample = () => {
          const layers = [...document.querySelectorAll('.screen-layer')];
          if (layers.length > 1) {
            window.__shiftIn.push(
              layers.map((l) => ({
                cur: l.hasAttribute('data-current'),
                screenTop: l.querySelector('.screen')?.getBoundingClientRect().top,
              })),
            );
          }
        };
        location.hash = '#/growth';
        setTimeout(sample, 40);
        setTimeout(sample, 120);
      });
      await p.waitForFunction(
        () =>
          document.querySelector('.app-frame')?.getAttribute('data-screen') === 'growth' &&
          document.querySelectorAll('.screen-layer').length === 1,
      );
      const shiftIn = await p.evaluate(() => window.__shiftIn);
      for (const frame of shiftIn) {
        const outgoing = frame.find((x) => !x.cur);
        if (outgoing) {
          assert(
            Math.abs(outgoing.screenTop - todayTopBefore) < 1,
            `Outgoing today screen shifted vertically: ${outgoing.screenTop} vs ${todayTopBefore}`,
          );
        }
      }
      await p.evaluate(() => (location.hash = '#/me/appearance'));
      const fraction = await p.locator('.me-accent-swatches').evaluate((el) => {
        const b = el.children[5].getBoundingClientRect();
        return (el.getBoundingClientRect().right - b.x) / b.width;
      });
      assert(fraction > 0.38 && fraction < 0.62, 'visible swatch fraction: ' + fraction);
      await p.getByRole('radio', { name: '粗', exact: true }).tap();
      await p.waitForFunction(() => document.documentElement.dataset.weight === 'bold');
      const color = p.locator('input[type=color]');
      await color.fill('#ad2851');
      await p.reload();
      await p.waitForFunction(
        () => document.documentElement.style.getPropertyValue('--accent') === '#ad2851',
      );
      await p.evaluate(() => (location.hash = '#/schedule'));
      await p.getByLabel('管理任务与项目').tap();
      await p.locator('.agenda-collection').waitFor();
      assert.equal(await p.getByText(/任务收件箱/).count(), 0);
      await p.getByRole('button', { name: '关闭详情' }).tap();
      await p.locator('dialog').waitFor({ state: 'detached' });
      await p.evaluate(async () => {
        const { default: React } = await import('/node_modules/.vite/deps/react.js');
        const { default: dom } = await import('/node_modules/.vite/deps/react-dom_client.js');
        const { Growth } = await import('/src/Growth.tsx');
        const panel = document.body.appendChild(document.createElement('div'));
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: async (value) => (window.lastCopy = value) },
        });
        panel.id = 'report-fixture';
        panel.style = 'position:fixed;inset:0;z-index:9999;overflow:auto;background:black';
        const real = window.fetch;
        window.fetch = async (url, opts) => {
          if (!String(url).includes('deepseek')) return real(url, opts);
          const prompt = JSON.parse(opts.body).messages.at(-1).content;
          if (prompt.includes('私密任务')) throw Error('title leaked');
          const text = prompt.includes('周报')
            ? '本周回顾'
            : prompt.includes('年报')
              ? '本年回顾'
              : '本月回顾';
          return new Response(
            'data: ' +
              JSON.stringify({ choices: [{ delta: { content: text } }] }) +
              '\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
            { headers: { 'Content-Type': 'text/event-stream' } },
          );
        };
        dom.createRoot(panel).render(
          React.createElement(Growth, {
            today: '2026-12-18',
            uid: 'mock',
            session: { key: 'fixture', model: 'deepseek-v4-flash' },
            data: {
              projects: [],
              schedules: [
                { id: 's1', title: '复习', date: '2026-12-18', period: 'exact', start_time: '09:00', end_time: '11:30', completed_at: null, task_id: null, notes: '', created_at: '2026-12-18T00:00:00Z', updated_at: '2026-12-18T00:00:00Z' },
                { id: 's2', title: '旧记录', date: '2025-12-10', period: 'exact', start_time: '10:00', end_time: '11:00', completed_at: '2025-12-10T11:00:00Z', task_id: null, notes: '', created_at: '2025-12-10T00:00:00Z', updated_at: '2025-12-10T11:00:00Z' },
              ],
              tasks: [
                { id: 'a', title: '私密任务', due_date: '2026-12-18', status: 'done' },
                { id: 'b', title: '连续1', due_date: '2026-12-01', status: 'done' },
                { id: 'c', title: '连续2', due_date: '2026-12-02', status: 'done' },
                { id: 'd', title: '连续3', due_date: '2026-12-03', status: 'done' },
                { id: 'e', title: '连续4', due_date: '2026-12-04', status: 'done' },
                { id: 'f', title: '连续5', due_date: '2026-12-05', status: 'done' },
                { id: 'g', title: '连续6', due_date: '2026-12-06', status: 'done' },
                { id: 'h', title: '连续7', due_date: '2026-12-07', status: 'done' },
                { id: 'i', title: '连续8', due_date: '2026-12-08', status: 'done' },
                { id: 'j', title: '连续9', due_date: '2026-12-09', status: 'done' },
                { id: 'k', title: '连续10', due_date: '2026-12-10', status: 'done' },
              ],
            },
          }),
        );
      });
      const fixture = p.locator('#report-fixture');
      const ring = await fixture.locator('.activity-arc').first().elementHandle();
      for (const [i, period] of [
        [0, '周'],
        [1, '月'],
        [2, '年'],
      ]) {
        await fixture.locator('.growth-tabs button').nth(i).tap();
        assert(await ring.evaluate((node) => node.isConnected));
        assert.equal(await fixture.locator('.growth-heat').count(), i === 2 ? 1 : 0);
        await p.waitForTimeout(550);
        await fixture.getByText('生成' + period + '报', { exact: true }).tap();
        await fixture.getByText('本' + period + '回顾', { exact: true }).waitFor();
      }
      assert.equal(await fixture.locator('.growth-tabs button').count(), 3);
      await fixture.locator('.growth-tabs button').first().tap();
      await fixture.getByText('本周回顾').waitFor();
      await p.waitForTimeout(550);
      const copy = fixture.locator('.report-copy');
      const width = (await copy.boundingBox()).width;
      await copy.tap();
      await copy.locator('.auth-stroke').waitFor();
      await p.waitForTimeout(550);
      assert((await copy.boundingBox()).width > width + 12);
      assert.equal(await p.evaluate(() => window.lastCopy), '本周回顾');
      await copy.getByText('复制', { exact: true }).waitFor();
      await p.waitForTimeout(580);
      assert(Math.abs((await copy.boundingBox()).width - width) < 1);
      // Verify 周 -> 年 date label fog-swap stays dead-center (no horizontal offset on wide -> narrow)
      const dateTrigger = fixture.locator('.growth-date-trigger');
      assert.equal(await dateTrigger.locator('svg').count(), 0, 'Date trigger should have no chevron icon');
      const triggerBox = await dateTrigger.boundingBox();
      const triggerCenter = triggerBox.x + triggerBox.width / 2;
      await fixture.locator('.growth-tabs button').nth(2).tap(); // 周 -> 年
      await p.waitForTimeout(80);
      const prevDateBox = await dateTrigger.locator('.fog-swap-previous').boundingBox();
      if (prevDateBox) {
        const prevCenter = prevDateBox.x + prevDateBox.width / 2;
        assert(
          Math.abs(prevCenter - triggerCenter) < 2,
          `周 -> 年 previous date misaligned: ${prevCenter} vs ${triggerCenter}`,
        );
      }
      await p.waitForTimeout(550);
      await fixture.locator('.growth-tabs button').first().tap();
      await p.waitForTimeout(550);

      // Verify zero horizontal jump on "未完成" label and "最长连续完成" value when switching 周 -> 月 -> 周
      const unfinLabel = fixture.locator('.growth-time-stats > div').nth(1).locator('small');
      const streakCur = () => fixture.locator('.growth-pair section').first().locator('strong .fog-swap-current');
      const unfinX0 = (await unfinLabel.boundingBox()).x;
      const streakX0 = (await streakCur().boundingBox()).x;
      await fixture.locator('.growth-tabs button').nth(1).tap(); // 月 (10 天 vs 1 天)
      await p.waitForTimeout(160); // mid-transition while previous is mounted
      const unfinXMid = (await unfinLabel.boundingBox()).x;
      const streakXMid = (await streakCur().boundingBox()).x;
      assert(Math.abs(unfinXMid - unfinX0) < 0.5, `未完成 label shifted mid-swap: ${unfinXMid} vs ${unfinX0}`);
      assert(Math.abs(streakXMid - streakX0) < 1.5, `最长连续完成 shifted mid-swap: ${streakXMid} vs ${streakX0}`);
      await p.waitForTimeout(550);
      const unfinXEnd = (await unfinLabel.boundingBox()).x;
      const streakXEnd = (await streakCur().boundingBox()).x;
      assert(Math.abs(unfinXEnd - unfinX0) < 0.5, `未完成 label shifted after swap: ${unfinXEnd} vs ${unfinX0}`);
      assert(Math.abs(streakXEnd - streakX0) < 0.5, `最长连续完成 snapped after swap: ${streakXEnd} vs ${streakX0}`);
      await fixture.locator('.growth-tabs button').first().tap();
      await p.waitForTimeout(550);

      // Test smart Week picker (presets + calendar week + custom 7 days)
      const week = fixture.getByLabel('选择统计周');
      await week.tap();
      await p.getByRole('button', { name: '上周', exact: true }).tap();
      await p.locator('.growth-picker-sheet').waitFor({ state: 'detached' });
      await fixture.getByText('2026-12-07 至 12-13').waitFor();
      await week.tap();
      await p.getByRole('button', { name: '自定义连续 7 天' }).tap();
      const controls=p.locator('.growth-week-sheet > *');
      await controls.first().waitFor();
      await p.waitForFunction(()=> {
        const rows=[...document.querySelectorAll('.growth-week-sheet > *')];
        return rows.length===3 && rows.every(el=>{
          const r=el.getBoundingClientRect();
          return Number(getComputedStyle(el).opacity)>0.99 && r.top>0 && r.bottom<=innerHeight &&
            el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
        });
      });
      await p.getByLabel('开始日期').fill('2026-11-28');
      assert.equal(await p.getByLabel('结束日期').inputValue(), '2026-12-04');
      assert.equal(await p.locator('.growth-custom-toggle').count(),0);
      await p.getByLabel('结束日期').fill('2026-12-06');
      assert.equal(await p.getByLabel('开始日期').inputValue(),'2026-11-30');
      await fixture.getByText('2026-12-07 至 12-13').waitFor();
      await p.getByRole('button', { name: '确认', exact: true }).tap();
      await fixture.getByText('生成周报', { exact: true }).waitFor();
      await week.tap();
      await p.getByRole('button', { name: '本周', exact: true }).tap();
      await fixture.getByText('本周回顾').waitFor();

      // Test smart Month picker (cross-year selection to 2025-12)
      await fixture.locator('.growth-tabs button').nth(1).tap();
      await p.waitForTimeout(550);
      await fixture.getByLabel('选择统计月').tap();
      await p.getByLabel('上一年').tap();
      await p.getByRole('button', { name: '12 月' }).tap();
      await fixture.getByText('2025 年 12 月').waitFor();
      await fixture.getByLabel('选择统计月').tap();
      await p.getByRole('button', { name: '回到本月' }).tap();
      await fixture.getByText('2026 年 12 月').waitFor();

      // Test smart Year picker
      await fixture.locator('.growth-tabs button').nth(2).tap();
      await p.waitForTimeout(550);
      await fixture.getByLabel('选择统计年').tap();
      await p.getByRole('button', { name: '2025 年' }).tap();
      await fixture.getByText('2025 年活动').waitFor();
      await fixture.getByLabel('选择统计年').tap();
      await p.getByRole('button', { name: '回到今年' }).tap();
      await fixture.getByText('2026 年活动').waitFor();

      // Return to week and click trend bar to drill into daily activity
      await fixture.locator('.growth-tabs button').first().tap();
      await p.waitForTimeout(550);
      await fixture.locator('.fog-swap-current .growth-trend button').first().tap();
      await p.waitForURL(/me\/stats.*date=2026-12-14/);
      await p.waitForFunction(
        () => document.querySelector('.activity-picker')?.dataset.day === '2026-12-14',
      );
      assert.deepEqual(errors, []);
      console.log(engine.name(), 'PASS');
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
