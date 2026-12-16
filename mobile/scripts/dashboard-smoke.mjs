import { createServer } from 'vite';
import { webkit, chromium, devices } from 'playwright';
import assert from 'node:assert/strict';
process.env.VITE_SUPABASE_URL = '';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = '';
const server = await createServer({ server: { host: '127.0.0.1', port: 0 } });
try {
  await server.listen();
  for (const engine of [webkit, chromium]) {
    const browser = await engine.launch(engine === webkit ? {} : { channel: 'msedge' });
    try {
      const page = await browser.newPage({
        ...devices['iPhone 14'],
        viewport: { width: 375, height: 812 },
        deviceScaleFactor: 1,
        timezoneId: 'Asia/Shanghai',
        locale: 'zh-CN',
      });
      page.setDefaultTimeout(9000);
      page.on('pageerror', (e) => console.log(e));
      await page.clock.setFixedTime(new Date('2026-12-16T12:00:00Z'));
      const cur = page.locator('.screen[data-current]');
      await page.goto(server.resolvedUrls.local[0]);
      await cur.locator('.dash-tomorrow').waitFor();
      await page.waitForTimeout(1100);
      if (process.env.SCREEN_DIR)
        await page.screenshot({ path: process.env.SCREEN_DIR + '/dash.png' });
      await cur.locator('.dash-rings').click();
      await cur.getByText('计划时间利用率', { exact: true }).waitFor();
      await page.waitForTimeout(600);
      if (process.env.SCREEN_DIR)
        await page.screenshot({ path: process.env.SCREEN_DIR + '/stat.png' });
      await page.locator('.nav-back').last().click();
      await cur.locator('.dash-brief').waitFor();
      await page.waitForTimeout(700);
      const edit = page.getByRole('banner').getByRole('link', { name: '编辑首页' });
      await cur.locator('.dash-brief').click({ delay: 650 });
      await page.waitForTimeout(500);
      assert.equal(await cur.locator('.dash-stack').count(), 0);
      assert.equal(
        await cur
          .locator('.dash-brief p')
          .first()
          .evaluate(
            (el) => getComputedStyle(el).userSelect || getComputedStyle(el).webkitUserSelect,
          ),
        'none',
      );
      assert.equal(await cur.locator('.dash-toggle,.dash-close,.dash-edit').count(), 0);
      await edit.click();
      await cur.locator('.dash-stack').waitFor();
      await page.waitForTimeout(600);
      if (process.env.SCREEN_DIR)
        await page.screenshot({ path: process.env.SCREEN_DIR + '/layout.png' });
      await cur.getByLabel('上移每日简报').click();
      await cur.getByLabel('隐藏正在推进').click();
      assert.equal(await cur.getByText('默认展开').count(), 0);
      await page.locator('.nav-back').last().click();
      await cur.locator('.dash-brief').waitFor();
      assert.equal(await cur.locator('.dash-block h2').first().innerText(), '每日简报');
      assert.equal(await cur.getByText('正在推进', { exact: true }).count(), 0);
      await edit.click();
      await cur.getByLabel('隐藏每日简报').click();
      await page.locator('.nav-back').last().click();
      await cur.locator('.dash-rings').waitFor();
      await page.reload();
      await cur.locator('.dash-rings').waitFor();
      assert.equal(await cur.locator('.dash-brief').count(), 0);
      await edit.click();
      await cur.getByText('恢复默认布局').click();
      const dialog = page.getByRole('alertdialog');
      await dialog.getByText('取消').click();
      await dialog.waitFor({ state: 'hidden' });
      await cur.getByLabel('显示每日简报').waitFor();
      await cur.getByText('恢复默认布局').click();
      await dialog.getByText('确认恢复').click();
      await dialog.waitFor({ state: 'hidden' });
      await cur.getByLabel('隐藏每日简报').waitFor();
      assert.equal(await cur.locator('.me-switch').count(), 1);
      await page.locator('.nav-back').last().click();
      await cur.locator('.dash-brief').waitFor();
      await page.setViewportSize({ width: 320, height: 568 });
      assert(await cur.evaluate((el) => el.scrollWidth <= el.clientWidth));
      let requests = 0;
      await page.route('https://api.deepseek.com/**', async (route) => {
        if (route.request().method() !== 'POST')
          return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' } });
        requests++;
        assert(!route.request().postData().includes('整理活动素材'));
        const data = {
          choices: [{ delta: { content: '先做最重要的一件事' }, finish_reason: 'stop' }],
        };
        return route.fulfill({
          contentType: 'text/event-stream',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: 'data: ' + JSON.stringify(data) + '\n\n',
        });
      });
      await page.evaluate(async () => {
        const { writeDeepSeekCredential } = await import('/src/assistant-credential.ts');
        await writeDeepSeekCredential('demo', 'sk-local-workbench-dashboard-fixture');
      });
      await edit.click();
      await cur.getByRole('switch').click();
      await page.goto(server.resolvedUrls.local[0] + '#/');
      await page.reload();
      await cur.getByText('先做最重要的一件事').waitFor();
      await page.reload();
      await cur.getByText('先做最重要的一件事').waitFor();
      assert.equal(requests, 1);
      await page.clock.setFixedTime(new Date('2026-12-16T04:00:00Z'));
      await page.reload();
      await cur.locator('.dash-brief').waitFor();
      assert.equal(await cur.locator('.dash-tomorrow').count(), 0);
      await page.getByRole('link', { name: '我的', exact: true }).click();
      await cur.locator('.me-home').waitFor();
      assert.equal(await cur.getByRole('link', { name: '首页布局' }).count(), 0);
      assert.equal(requests, 1);
      await page.getByRole('link', { name: '日程', exact: true }).click();
      const axis = cur.locator('[data-agenda-committed] .agenda-axis');
      await axis.waitFor();
      await page.locator('main:not([data-transition])').waitFor();
      const delta = await axis.evaluate(async (el) => {
        const anchor = 420,
          before = el.getBoundingClientRect();
        function touch(type, d) {
          const event = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperty(event, 'touches', {
            value: d
              ? [
                  { clientX: 180, clientY: anchor - d },
                  { clientX: 180, clientY: anchor + d },
                ]
              : [],
          });
          el.dispatchEvent(event);
        }
        touch('touchstart', 50);
        touch('touchmove', 75);
        touch('touchend', 0);
        await new Promise((resolve) => setTimeout(resolve, 300));
        const after = el.getBoundingClientRect();
        return [after.height / before.height, after.top + (anchor - before.top) * 1.5 - anchor];
      });
      assert.equal(delta[0], 1.5);
      assert(Math.abs(delta[1]) < 2, JSON.stringify(delta));
      console.log(engine.name(), 'dashboard and pinch PASS');
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
