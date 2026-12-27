import { createServer } from 'vite';
import { chromium, webkit, devices } from 'playwright';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
      p.setDefaultTimeout(9000);
      p.on('pageerror', console.error);
      await p.clock.setFixedTime(new Date('2026-11-30T07:46:00Z'));
      await p.goto(server.resolvedUrls.local[0] + '#/me/stats?from=today');
      const swipe = async (sel, dx) =>
        p
          .locator(sel)
          .first()
          .evaluate((el, dx) => {
            for (const [type, x] of [
              ['touchstart', 200],
              ['touchmove', 200 + dx],
              ['touchend', 200 + dx],
            ]) {
              const e = new Event(type, { bubbles: true, cancelable: true }),
                f = { identifier: 4, clientX: x, clientY: 410 };
              Object.assign(e, { touches: type === 'touchend' ? [] : [f], changedTouches: [f] });
              el.dispatchEvent(e);
            }
          }, dx);
      await p.locator('.activity-hero').waitFor();
      await p.waitForTimeout(600);
      await p.screenshot({ path: join(tmpdir(), 'wb-activity-' + engine.name() + '.png') });
      assert.equal(await p.locator('.activity-week:not([inert]) button').count(), 7);
      assert.equal(await p.locator('.activity-bars>div').count(), 144);
      await p.locator('.activity-score').first().tap();
      await p.waitForURL(/#\/me\/stats\/detail\?.*kind=schedules/);
      await p.locator('.activity-subpage').waitFor();
      await p.waitForTimeout(450);
      assert(
        (await p.locator('.activity-subpage .activity-card').count()) > 0 ||
          (await p.locator('.activity-subpage .activity-empty-state').count()) === 1,
      );
      await p.getByRole('link', { name: '每日统计' }).tap();
      await p.waitForURL(/#\/me\/stats\?.*from=today/);
      await p.waitForTimeout(500);
      await swipe('.activity .calendar-pager-viewport', -140);
      await p.waitForFunction(
        () => document.querySelector('.activity-picker').dataset.day === '2026-12-07',
      );
      await p.waitForTimeout(780);
      await p.locator('.activity-picker').tap();
      await p.locator('.growth-cal-day-btn').first().waitFor();
      assert.equal(await p.locator('.growth-cal-day-btn').count(), 42);
      assert.equal(await p.locator('.growth-custom-toggle').count(), 0);
      const yearSelect=p.getByLabel('选择年份',{exact:true});
      const monthSelect=p.getByLabel('选择月份',{exact:true});
      await yearSelect.selectOption('2024');
      await monthSelect.selectOption('2');
      await p.locator('.fog-swap-current .growth-cal-day-btn[aria-label="2024-02-29"]').waitFor();
      assert.equal(await p.locator('.activity-picker').getAttribute('data-day'), '2026-12-07');
      await yearSelect.selectOption('2026');
      await monthSelect.selectOption('12');
      await p.waitForTimeout(560);
      await p.locator('.growth-picker-head button[aria-label="下个月"]').tap();
      await p.waitForTimeout(80);
      assert.equal(await p.locator('.growth-picker-title .fog-swap-previous').count(),2);
      await p.locator('.growth-picker-head button[aria-label="上个月"]').tap();
      await p.waitForTimeout(320);
      assert.equal(await p.locator('.activity-picker').getAttribute('data-day'), '2026-12-07');
      await p.locator('.fog-swap-current .growth-cal-day-btn[aria-label="2026-12-31"]').tap();
      await p.waitForFunction(() =>
        document
          .querySelector('.activity-week [aria-pressed=true]')
          .ariaLabel.startsWith('2026-12-31'),
      );
      assert(
        await p
          .locator('.activity .calendar-pager-track')
          .evaluate((el) => el.getAnimations().length > 0),
      );
      await p.waitForTimeout(760);
      await p.locator('.activity-score').first().tap();
      await p.waitForURL(/#\/me\/stats\/detail\?.*date=2026-12-31/);
      await p.locator('.activity-subpage .activity-empty-state').waitFor();
      await p.waitForTimeout(450);
      await p.getByRole('link', { name: '每日统计' }).tap();
      await p.waitForURL(/#\/me\/stats\?.*from=today/);
      await p.waitForTimeout(550);
      await p.locator('.screen[data-current]').evaluate((el) => (el.scrollTop = 150));
      await p.waitForTimeout(300);
      assert(
        await p.evaluate(
          () =>
            Math.abs(
              document.querySelector('.activity header').getBoundingClientRect().top -
                document.querySelector('.screen[data-current]').getBoundingClientRect().top,
            ) < 1,
        ),
      );
      await p.goto(server.resolvedUrls.local[0] + '#/schedule?date=2026-11-30');
      await p.locator('.agenda-axis').first().waitFor();
      await p.waitForTimeout(800);
      await p.getByRole('button', { name: /展开月历/ }).tap();
      await p.waitForTimeout(750);
      await swipe('.schedule-month-track', -150);
      await p.waitForFunction(() =>
        document.querySelector('.schedule-month-heading h2')?.textContent.includes('12月'),
      );
      await p.getByRole('button', { name: /收起月历/ }).tap();
      await p.waitForTimeout(750);
      await swipe('.agenda-week-viewport', -150);
      await p.waitForTimeout(660);
      assert(
        await p
          .locator('.schedule-week-grid:not([inert])')
          .innerText()
          .then((t) => t.includes('7')),
      );
      await swipe('.agenda-axis', -130);
      assert(p.url().includes('date=2026-11-30'));
      await p.waitForTimeout(650);
      await swipe('.agenda-axis', 130);
      await p.waitForURL(/date=2026-11-30/);
      await p.evaluate(async () => {
        const { createElement: h } = await import('/node_modules/.vite/deps/react.js').then(
          (m) => m.default,
        );
        const { createRoot } = await import('/node_modules/.vite/deps/react-dom_client.js').then(
          (m) => m.default,
        );
        const { Defaults, RuleReveal, AlertChoices } = await import('/src/Planning.tsx');
        const host = document.body.appendChild(document.createElement('div'));
        host.style = 'position:fixed;left:0;top:0;z-index:9999;width:350px';
        const root = createRoot(host);
        const render = (open) =>
          root.render(
            ['schedule-editor-form', 'ai'].map((key) =>
              h(
                'div',
                { key, className: key },
                h(
                  'div',
                  { className: key === 'ai' ? '' : 'schedule-editor-fields' },
                  h(
                    RuleReveal,
                    { open },
                    h(AlertChoices, { value: '15', set: () => {}, exact: true }),
                  ),
                ),
              ),
            ),
          );
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        render(false);
        await wait(100);
        render(true);
        await wait(140);
        render(false);
        await wait(90);
        render(true);
        await wait(550);
        for (const selector of ['.rule-reveal', '.rule-content']) {
          const nodes = [...host.querySelectorAll(selector)];
          const [a, b] = nodes.map((node) => getComputedStyle(node));
          if (
            nodes.length !== 2 ||
            !nodes[0].offsetHeight ||
            a.transitionDuration !== b.transitionDuration ||
            a.transitionTimingFunction !== b.transitionTimingFunction
          )
            throw Error('Reminder motion mismatch ' + selector);
        }
        render(false);
        await wait(530);
        if (host.querySelector('.rule-reveal').offsetHeight)
          throw Error(
            'Reminder did not collapse ' +
              [...host.querySelectorAll('.rule-reveal')].map((n) => [
                n.offsetHeight,
                getComputedStyle(n).gridTemplateRows,
                n.dataset.open,
              ]),
          );
        root.unmount();
        host.remove();
        const el = document.createElement('div');
        el.style = 'position:fixed;inset:0;z-index:9999;background:black';
        document.body.append(el);
        const { MobileSheet } = await import('/src/MobileSheet.tsx');
        createRoot(el).render(
          h(
            MobileSheet,
            { title: '提醒中心', kind: 'reminders', onDismiss: () => {} },
            h(
              'div',
              { className: 'rem-feed' },
              h('section', { className: 'rem-group' }, '一条提醒'),
            ),
            h(
              'div',
              { className: 'rem-footer' },
              h(
                'div',
                { className: 'rem-push' },
                h('div', { className: 'rem-push-row' }, '系统通知'),
              ),
              h(Defaults, { value: '15', uid: 'test', onSaved: () => {} }),
            ),
          ),
        );
      });
      const toggle = p.locator('.rule-heading');
      await toggle.waitFor();
      await p.waitForTimeout(700);
      const push = p.locator('.rem-push');
      const box = await push.boundingBox();
      assert(Math.abs((await toggle.boundingBox()).y - box.y - box.height) < 20);
      assert(
        await p.locator('.rem-feed').evaluate((feed) => {
          for (let i = 0; i < 40; i++) feed.append(feed.firstElementChild.cloneNode(true));
          feed.scrollTop = 200;
          return feed.scrollTop > 0;
        }),
      );
      assert(Math.abs((await push.boundingBox()).y - box.y) < 1);
      await toggle.evaluate((el) => {
        const root = document.documentElement,
          original = root.dataset.theme;
        for (const theme of ['light', 'dark']) {
          root.dataset.theme = theme;
          const css = getComputedStyle(el);
          const white = 'rgb(255, 255, 255)',
            black = 'rgb(0, 0, 0)';
          if (
            css.backgroundColor !== (theme === 'light' ? black : white) ||
            css.color !== (theme === 'light' ? white : black)
          )
            throw Error('Rule button contrast ' + theme);
        }
        root.dataset.theme = original;
      });
      await toggle.tap();
      await p.waitForTimeout(500);
      const choice = p.locator('.plan-default .plan-choices button').first();
      await choice.tap();
      assert.equal(await choice.getAttribute('aria-pressed'), 'true');
      await choice.tap();
      const select = p.locator('.plan-default select');
      await select.selectOption('30');
      assert.notEqual(await p.evaluate(() => localStorage.getItem('wb:plan-buffer')), '30');
      await p.locator('.plan-default .me-avatar-action').tap();
      await select.waitFor({ state: 'detached' });
      assert.equal(await p.evaluate(() => localStorage.getItem('wb:plan-buffer')), '30');
      assert(await toggle.isVisible());
      // Reset synthetic test roots before verifying About Contact Me & AI API guide.
      await p.goto('about:blank');
      await p.goto(server.resolvedUrls.local[0] + '#/me/about');
      await p.locator('.me-contact-card').waitFor();
      assert.equal(await p.locator('.me-contact-link').count(), 4);
      await p.waitForFunction(() => {
        const imgs = Array.from(document.querySelectorAll('.me-contact-link img'));
        return imgs.length === 4 && imgs.every((img) => img.complete && img.naturalWidth > 0);
      });
      // Verify AI API Guide drawer & dark/light CTA button colors.
      await p.goto(server.resolvedUrls.local[0] + '#/me/ai');
      await p.locator('.me-api-guide-trigger').tap();
      await p.locator('.me-api-guide-md h3').first().waitFor();
      await p.locator('.me-api-guide-cta').evaluate((el) => {
        const root = document.documentElement,
          original = root.dataset.theme;
        for (const theme of ['dark', 'light']) {
          root.dataset.theme = theme;
          const css = getComputedStyle(el);
          const white = 'rgb(255, 255, 255)',
            black = 'rgb(0, 0, 0)';
          if (
            css.backgroundColor !== (theme === 'light' ? black : white) ||
            css.color !== (theme === 'light' ? white : black)
          )
            throw Error('API guide CTA contrast ' + theme);
        }
        root.dataset.theme = original;
      });
      assert.equal(
        await p.locator('.me-api-guide-cta').getAttribute('href'),
        'https://platform.deepseek.com/api_keys',
      );
      console.log(engine.name(), 'PASS');
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
