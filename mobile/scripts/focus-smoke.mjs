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
        const { FocusProvider } = await import('/src/FocusMode.tsx');
        const item = {
          id: 's',
          title: '测试日程',
          place: '图书馆',
          period: 'exact',
          date: '2026-12-19',
          start_time: '15:00',
          end_time: '15:30',
        };
        const data = { tasks: [], events: [], projects: [], stages: [], schedules: [item] };
        const original = Date.now.bind(Date);
        window.offset = 0;
        Date.now = () => original() + window.offset;
        window.locks = 0;
        Object.defineProperty(navigator, 'wakeLock', {
          value: {
            request: async () => {
              window.locks++;
              return {
                release: async () => {
                  window.locks--;
                },
              };
            },
          },
        });
        const root = dom.createRoot(document.body.appendChild(document.createElement('div')));
        function render(open) {
          root.render(
            React.createElement(
              FocusProvider,
              { theme: 'dark', workspace: { phase: 'demo' } },
              open
                ? React.createElement(AgendaDetail, {
                    open: { kind: 'schedule', item },
                    data,
                    demo: true,
                    onDismiss: () => render(false),
                    onEdit: () => {},
                    onPlans: () => {},
                    setNotice: () => {},
                    toggleDemoSchedule: (s) => (window.completed = s.completed_at),
                  })
                : React.createElement(
                    'button',
                    {
                      style: { position: 'fixed', top: 220, left: 90, zIndex: 999 },
                      onClick: () => render(true),
                    },
                    '再次打开',
                  ),
            ),
          );
        }
        render(true);
      });
      const tap = (name) => p.getByRole('button', { name, exact: true }).tap();
      await tap('开始专注');
      await p.locator('.focus-mode[data-open]').waitFor();
      await p.waitForTimeout(1650);
      assert.equal(await p.evaluate(() => window.locks), 1);
      await p.locator('.focus-sky img:not(.focus-sky-prev)').waitFor();
      // Immersive check: full-bleed overlay, theme-color tinted to wallpaper sky when safeTop=0, plain non-clickable title, centered clock.
      const layout = await p.evaluate(() => {
        const overlay = document.querySelector('.focus-mode[data-open]').getBoundingClientRect();
        const title = document.querySelector('.focus-title');
        const time = document.querySelector('.focus-time').getBoundingClientRect();
        const titleBox = title.getBoundingClientRect();
        const meta = document.querySelector('meta[name="theme-color"]');
        return {
          themeColor: meta?.content ?? null,
          dialogTop: Math.round(overlay.top),
          dialogHeight: Math.round(overlay.height),
          vh: window.innerHeight,
          hasChip: Boolean(document.querySelector('.focus-chip, .focus-info')),
          titleTag: title.tagName,
          titleText: title.textContent,
          titleAboveClock: titleBox.bottom < time.top,
          clockCenterDeltaY: Math.abs(time.top + time.height / 2 - window.innerHeight / 2),
          clockCenterDeltaX: Math.abs(time.left + time.width / 2 - window.innerWidth / 2),
        };
      });
      assert(
        layout.themeColor && /^#[0-9a-f]{6}$/i.test(layout.themeColor),
        `Unexpected themeColor: ${layout.themeColor}`,
      );
      assert.equal(layout.dialogTop, 0);
      assert.equal(layout.dialogHeight, layout.vh);
      assert.equal(layout.hasChip, false);
      assert.equal(layout.titleTag, 'DIV');
      assert(layout.titleText.includes('测试日程'));
      assert.equal(layout.titleAboveClock, true);
      assert(layout.clockCenterDeltaY <= 2, `Clock Y drift: ${layout.clockCenterDeltaY}`);
      assert(layout.clockCenterDeltaX <= 2, `Clock X drift: ${layout.clockCenterDeltaX}`);
      if (process.env.WB_CAPTURE) await p.screenshot({ path: process.env.TEMP + '/wb-focus.png' });
      await tap('长按结束专注');
      assert.equal(await p.locator('.assistant-delete-dialog').count(), 0);
      await tap('壁纸与设置');
      await p.locator('.focus-settings section img').first().waitFor();
      const reminder = p.getByLabel('暂停提醒', { exact: true });
      await reminder.focus();
      assert.deepEqual(
        await reminder.evaluate((el) => [
          getComputedStyle(el).outlineStyle,
          getComputedStyle(el).boxShadow,
        ]),
        ['none', 'none'],
      );
      await reminder.blur();
      await p.waitForFunction(() => {
        const imgs = Array.from(document.querySelectorAll('.focus-settings section img'));
        return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
      });
      await p.getByRole('switch', { name: '屏幕常亮' }).tap();
      await p.waitForFunction(() => window.locks === 0);
      await p.getByText('极夜', { exact: true }).tap();
      assert.equal(
        await p.getByRole('switch', { name: '随主题随机' }).getAttribute('aria-checked'),
        'false',
      );
      await p
        .locator('.focus-settings input')
        .setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: await p.screenshot() });
      await p.getByText('更换相册照片').waitFor();
      assert(
        (await p.locator('.focus-sky img:not(.focus-sky-prev)').getAttribute('src')).startsWith(
          'blob:',
        ),
      );
      assert.equal(
        await p.evaluate(async () => {
          const w = await import('/src/focus-wallpapers.ts');
          return (await w.photoStore('demo:dark')).blob.type;
        }),
        'image/webp',
      );
      await tap('关闭详情');
      await p.locator('.focus-settings').waitFor({ state: 'detached' });
      await tap('暂停');
      await tap('结束专注');
      await tap('放弃记录');
      await tap('再次打开');
      await tap('开始专注');
      await p.locator('.focus-sky img:not(.focus-sky-prev)').waitFor();
      await tap('最小化专注');
      await p.locator('.focus-mini').waitFor();
      const miniState = await p.evaluate(() => {
        const face =
          document.querySelector('.focus-mini-face') || document.querySelector('.focus-mini');
        const style = getComputedStyle(face);
        return {
          themeMetaRestored: Boolean(document.querySelector('meta[name="theme-color"]')),
          backdrop: style.backdropFilter || style.webkitBackdropFilter || '',
        };
      });
      assert.equal(miniState.themeMetaRestored, true);
      assert(
        miniState.backdrop.includes('blur'),
        `Expected frosted mini orb: ${miniState.backdrop}`,
      );
      // Drag mini orb across to the right side and verify it snaps cleanly to the right edge.
      const orbBox = await p.locator('.focus-mini').boundingBox();
      await p.mouse.move(orbBox.x + orbBox.width / 2, orbBox.y + orbBox.height / 2);
      await p.mouse.down();
      await p.mouse.move(320, 260, { steps: 6 });
      await p.mouse.up();
      await p.waitForTimeout(450);
      const snappedBox = await p.locator('.focus-mini').boundingBox();
      assert(snappedBox.x > 280, `Expected orb snapped right, got x=${snappedBox.x}`);
      assert(
        Math.abs(snappedBox.y - 230) < 60,
        `Expected orb stayed near drag Y, got y=${snappedBox.y}`,
      );
      await p.evaluate(() => (window.offset = 3661000));
      await p.locator('.focus-mini').tap();
      await p.waitForTimeout(1600);
      await p.waitForFunction(() =>
        document.querySelector('.focus-time').innerText.startsWith('01:01:'),
      );
      await p.setViewportSize({ width: 844, height: 390 });
      await p.waitForTimeout(700);
      if (process.env.WB_CAPTURE)
        await p.screenshot({ path: process.env.TEMP + '/wb-horizontal.png' });
      await p.locator('.focus-mode[data-quiet=true]').waitFor();
      await p.locator('.focus-mode').tap();
      const stop = p.locator('.focus-stop');
      const box = await stop.boundingBox();
      await p.mouse.move(box.x + 20, box.y + 20);
      await p.mouse.down();
      await p.waitForTimeout(1050);
      await p.mouse.up();
      await p.locator('.focus-summary').waitFor();
      await p.locator('.fe-review button').tap();
      await tap('应用调整');
      await p.locator('.fe-panel').waitFor({ state: 'detached' });
      await tap('放弃本次专注时长');
      await tap('取消');
      await tap('保存记录并标记日程已完成');
      await p.locator('.focus-mode').waitFor({ state: 'detached' });
      assert(await p.evaluate(() => window.completed));
      assert.equal(
        await p.evaluate(
          () => Object.keys(JSON.parse(localStorage.getItem('wb:focus-records:demo'))).length,
        ),
        1,
      );
      await tap('再次打开');
      await tap('开始专注');
      await p.locator('.focus-mode[data-open]').waitFor();
      await p.waitForTimeout(1600);
      await p.evaluate(() => (window.offset += 120000));
      await tap('暂停');
      await tap('结束专注');
      await tap('放弃本次专注时长');
      await tap('放弃记录');
      await p.locator('.focus-mode').waitFor({ state: 'detached' });
      assert.equal(
        await p.evaluate(
          () => Object.keys(JSON.parse(localStorage.getItem('wb:focus-records:demo'))).length,
        ),
        1,
      );
      await tap('再次打开');
      await tap('开始专注');
      await p.locator('.focus-mode[data-open]').waitFor();
      await p.evaluate(() => (window.offset += 120000));
      await tap('暂停');
      await p.evaluate(() => {
        window.offset += 900000;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await p.locator('.fe-nudge').tap();
      await tap('5 分钟前');
      await p.waitForFunction(() =>
        document.querySelector('.focus-time').innerText.startsWith('07:'),
      );
      await p.evaluate(() => {
        window.offset += 10800000;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await p.locator('.fe-nudge').tap();
      await p.getByRole('button',{name:/现在结算/}).tap();
      await p.locator('.focus-summary').waitFor();
      await tap('放弃本次专注时长');
      await tap('放弃记录');
      await p.locator('.focus-mode').waitFor({ state: 'detached' });
      assert.deepEqual(errors, []);
      console.log(engine.name(), 'PASS');
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
