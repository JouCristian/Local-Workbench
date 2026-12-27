import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { build, preview } from 'vite';
import { chromium, devices, webkit } from 'playwright';
import { checkAssistant } from './assistant-smoke.mjs';
import { checkAssistantKeyboard } from './assistant-keyboard-smoke.mjs';
import { checkLiveAssistant } from './assistant-live-smoke.mjs';
import { writeServiceWorker } from './build-sw.mjs';

const useWebKit = process.argv.includes('--webkit');
let demoBuildDir, tempRoot;
if (!process.env.WORKBENCH_TEST_ORIGIN) {
  process.env.VITE_SUPABASE_URL = '';
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = '';
  tempRoot = await realpath(tmpdir());
  demoBuildDir = await mkdtemp(join(tempRoot, 'workbench-pwa-demo-'));
  await build({ build: { outDir: demoBuildDir, emptyOutDir: false } });
  await writeServiceWorker(demoBuildDir);
}
const server = process.env.WORKBENCH_TEST_ORIGIN
  ? undefined
  : await preview({
      build: { outDir: demoBuildDir },
      preview: { host: '127.0.0.1', port: 0 },
    });
const origin =
  process.env.WORKBENCH_TEST_ORIGIN ?? `http://127.0.0.1:${server.httpServer.address().port}`;
let browser;

const checkDock = (page) =>
  page.waitForFunction(() => {
    const bar = document.querySelector('.tab-bar');
    const viewport = window.visualViewport;
    return (
      bar &&
      viewport &&
      Math.abs(bar.getBoundingClientRect().bottom - viewport.offsetTop - viewport.height) < 1 &&
      window.scrollY === 0
    );
  });

const checkStandaloneDock = (page) =>
  page.waitForFunction(() => {
    const bar = document.querySelector('.tab-bar');
    return bar && Math.abs(bar.getBoundingClientRect().bottom - innerHeight) < 1 && scrollY === 0;
  });

const checkTabSelection = (page, label) =>
  page.waitForFunction((label) => {
    const active = document.querySelector('.tab-link[aria-current="page"]');
    const indicator = document.querySelector('.tab-indicator');
    const center = (element) => {
      const { x, width } = element.getBoundingClientRect();
      return x + width / 2;
    };
    return (
      active?.textContent.trim() === label &&
      indicator &&
      Math.abs(center(active) - center(indicator)) < 1
    );
  }, label);

try {
  browser = useWebKit ? await webkit.launch() : await chromium.launch({ channel: 'msedge' });
  const contextOptions = {
    ...devices[useWebKit ? 'iPhone 14' : 'Pixel 7'],
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'no-preference',
  };
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const sampleTime = new Date('2026-11-30T07:46:00Z');
  await page.clock.setFixedTime(sampleTime);
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const currentScreen = page.locator('.screen[data-current]');
  const screenStack = page.locator('.screen-stack');
  const tab = (name) =>
    page.getByRole('navigation', { name: '主要导航' }).getByRole('link', { name, exact: true });
  const heading = (name) => page.getByRole('heading', { name, exact: true, level: 1 });
  await page.goto(origin);
  await heading('今天').waitFor();
  await checkDock(page);
  assert.equal(await page.locator('html').getAttribute('data-mobile-mode'), 'browser');
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#000000');
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor),
    'rgb(0, 0, 0)',
  );
  assert.equal(await page.locator('.tab-indicator').getAttribute('aria-hidden'), 'true');
  await checkTabSelection(page, '工作台');
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', {
      configurable: true,
      get: () => innerHeight - 100,
    });
    Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, value: 12 });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await checkDock(page);
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'text';
    document.body.append(input);
    input.focus();
    Object.defineProperty(visualViewport, 'height', {
      configurable: true,
      get: () => innerHeight - 300,
    });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-mobile-keyboard'));
  assert.equal(
    await page.locator('.tab-bar').evaluate((bar) => getComputedStyle(bar).display),
    'none',
  );
  await page.evaluate(() => {
    const input = document.querySelector('body > input');
    input?.blur();
    input?.remove();
    delete visualViewport.height;
    delete visualViewport.offsetTop;
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-mobile-keyboard'));
  await checkDock(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  assert(await page.evaluate(async () => (await caches.match('/'))?.redirected === false));

  const manifest = await (await context.request.get(`${origin}/manifest.webmanifest`)).json();
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.theme_color, undefined);
  assert.equal(
    await page.locator('meta[name="apple-mobile-web-app-capable"]').getAttribute('content'),
    'yes',
  );
  assert.equal(await page.locator('meta[name="apple-mobile-web-app-status-bar-style"]').count(), 0);
  assert(
    !/viewport-fit=cover/.test(await page.locator('meta[name="viewport"]').getAttribute('content')),
  );
  const touchIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
  const icons = [
    { src: touchIcon, width: 180 },
    ...manifest.icons.map(({ src, sizes }) => ({ src, width: Number(sizes.split('x')[0]) })),
  ];
  for (const { src, width } of icons) {
    const response = await context.request.get(new URL(src, origin).href);
    assert(response.ok());
    const png = await response.body();
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), width);
  }
  assert(await page.locator('link[rel="apple-touch-startup-image"]').count());

  await page.getByRole('link', { name: '安装到主屏幕', exact: true }).tap();
  await heading('安装到主屏幕').waitFor();
  await page.getByRole('link', { name: '返回', exact: true }).tap();
  await heading('今天').waitFor();

  for (const name of ['接下来', '今日待办', '即将截止', '正在推进']) {
    await page.getByRole('heading', { name, exact: true, level: 2 }).waitFor();
  }
  assert(await page.getByText('演示数据', { exact: true }).isVisible());
  assert(await page.getByText('2 / 5 已完成', { exact: true }).isVisible());

  const sheet = page.getByRole('dialog');
  const openSchedule = page.getByRole('button', { name: /整理活动素材/ });
  await page.locator('main:not([data-transition])').waitFor();
  assert.equal(await tab('工作台').locator('.tab-icon-interior').evaluate((line) => getComputedStyle(line).stroke), 'rgb(255, 255, 255)');
  const scheduleColor = await openSchedule.evaluate(
    (button) => getComputedStyle(button).backgroundColor,
  );
  const pressBounds = await openSchedule.boundingBox();
  await page.mouse.move(
    pressBounds.x + pressBounds.width / 2,
    pressBounds.y + pressBounds.height / 2,
  );
  await page.mouse.down();
  await page.waitForFunction((original) => {
    const style = getComputedStyle(document.querySelector('.workbench-next'));
    return style.backgroundColor !== original && style.opacity === '1';
  }, scheduleColor);
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await openSchedule.tap();
  await sheet.getByRole('heading', { name: '整理活动素材' }).waitFor();
  assert.equal(await page.locator('.app-frame').getAttribute('data-screen'), 'today');
  assert.equal(await sheet.getAttribute('data-kind'), 'agenda-detail');
  assert.equal(await page.locator('main[data-transition]').count(), 0);
  assert.match(await sheet.textContent(), /15:00.*16:00/);
  await page.locator('.workbench-sheet').tap({ position: { x: 16, y: 16 } });
  await sheet.waitFor({ state: 'hidden' });
  await tab('工作台').tap();
  await heading('今天').waitFor();

  const taskCheck = page.getByRole('button', { name: '标记完成：完成宣讲会新闻稿' });
  await page.getByRole('button', { name: /完成宣讲会新闻稿 学生活动/ }).tap();
  await sheet.getByRole('heading', { name: '完成宣讲会新闻稿' }).waitFor();
  await sheet.getByRole('button', { name: '标记为完成' }).tap();
  await sheet.getByRole('button', { name: '标记为待办' }).waitFor();
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  assert.equal(await taskCheck.getAttribute('aria-pressed'), 'true');
  assert(await page.getByText('3 / 5 已完成', { exact: true }).isVisible());
  await page.reload();
  await heading('今天').waitFor();
  assert.equal(await taskCheck.getAttribute('aria-pressed'), 'true');
  await taskCheck.tap();
  assert(await page.getByText('2 / 5 已完成', { exact: true }).isVisible());

  await page.getByRole('button', { name: '查看全部' }).tap();
  await sheet.getByRole('heading', { name: '今日待办' }).waitFor();
  assert.equal(await sheet.getByRole('listitem').count(), 5);
  await sheet.getByRole('button', { name: /整理签到记录 学生活动/ }).tap();
  await sheet.getByRole('heading', { name: '整理签到记录' }).waitFor();
  assert.equal(await sheet.getAttribute('data-kind'), 'agenda-detail');
  await sheet.getByRole('button', { name: '返回待办' }).tap();
  await sheet.getByRole('heading', { name: '今日待办' }).waitFor();
  await sheet.getByRole('button', { name: '关闭详情' }).tap();
  await sheet.waitFor({ state: 'hidden' });

  await page.getByRole('button', { name: /提交活动总结/ }).tap();
  await sheet.getByRole('heading', { name: '提交活动总结' }).waitFor();
  assert.match(await sheet.textContent(), /截止.+18:00/);
  await sheet.getByRole('button', { name: '关闭详情' }).tap();
  await sheet.waitFor({ state: 'hidden' });

  await page.getByRole('button', { name: /一生一芯学习计划/ }).tap();
  await sheet.getByRole('heading', { name: '一生一芯学习计划' }).waitFor();
  assert.equal(await sheet.getByRole('progressbar').getAttribute('value'), '45');
  await sheet.getByRole('button', { name: '关闭详情' }).tap();
  await sheet.waitFor({ state: 'hidden' });

  const workbenchTop = (await screenStack.boundingBox()).y;
  await page.getByRole('banner').getByRole('link', { name: '打开个人资料' }).tap();
  await page.getByRole('heading', { name: '个人资料', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/me/profile?from=today');
  const profileBack = page.locator('.nav-back').getByText('工作台', { exact: true });
  await profileBack.tap();
  await heading('今天').waitFor();
  await tab('我的').tap();
  await heading('我的').waitFor();
  await page.locator('main:not([data-transition])').waitFor();
  assert.deepEqual(await tab('我的').locator('.tab-icon-interior').evaluateAll((lines) => lines.map((line) => getComputedStyle(line).stroke)), ['rgb(255, 255, 255)', 'rgb(255, 255, 255)']);
  assert.equal((await screenStack.boundingBox()).y, workbenchTop);
  await tab('日程').tap();
  await heading('日程').waitFor();
  const todayLink = currentScreen.locator('.schedule-day[aria-current="date"]');
  const today = await todayLink.getAttribute('href');
  await todayLink.tap();
  await heading('日程').waitFor();
  assert(await currentScreen.getByText('4 项日程 · 1 项截止', { exact: true }).isVisible());
  const currentTime = currentScreen.locator('.schedule-now time');
  assert.equal(await currentTime.textContent(), '15:46');
  const running = currentScreen.getByRole('button', { name: /撰写活动宣传报道/ });
  assert.match(await running.getAttribute('aria-label'), /进行中/);
  const businessColor = await running.evaluate((element) =>
    getComputedStyle(element).getPropertyValue('--agenda-tone').trim(),
  );
  const originalAccent = await page.evaluate(() => {
    const style = document.documentElement.style;
    const current = style.getPropertyValue('--accent');
    style.setProperty('--accent', '#ff00aa');
    return current;
  });
  assert.equal(
    await running.evaluate((element) =>
      getComputedStyle(element).getPropertyValue('--agenda-tone').trim(),
    ),
    businessColor,
  );
  await page.evaluate(
    (accent) => document.documentElement.style.setProperty('--accent', accent),
    originalAccent,
  );
  assert.equal(await currentScreen.locator('.agenda-hour').count(), 25);
  const timelineScroll = currentScreen.locator('.agenda-scroll[data-agenda-committed]');
  assert(await timelineScroll.evaluate((element) => element.scrollTop > 800));
  await timelineScroll.evaluate((element) => element.focus({ preventScroll: true }));
  assert.deepEqual(
    await timelineScroll.evaluate((element) => {
      const style = getComputedStyle(element);
      return [element.tabIndex, style.outlineStyle, style.borderRadius];
    }),
    [-1, 'none', '0px'],
  );
  assert.equal(
    await running.evaluate((element) => getComputedStyle(element).animationName),
    'agenda-appear',
  );
  assert.equal(
    await currentScreen
      .locator('.agenda-now span')
      .evaluate((element) => getComputedStyle(element).animationName),
    'agenda-now-reveal',
  );

  const fixedHeader = await currentScreen.locator('.agenda-fixed').boundingBox();
  const fixedTabBar = await page.locator('.tab-bar').boundingBox();
  await timelineScroll.evaluate((element) => {
    element.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
    element.scrollTop = 530;
  });
  assert.equal((await currentScreen.locator('.agenda-fixed').boundingBox()).y, fixedHeader.y);
  assert.equal((await page.locator('.tab-bar').boundingBox()).y, fixedTabBar.y);
  const earlier = await currentTime.boundingBox();
  await page.clock.setFixedTime(new Date('2026-11-30T07:56:00Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await currentScreen.getByText('15:56', { exact: true }).waitFor();
  assert((await currentTime.boundingBox()).y > earlier.y);
  assert.equal(await timelineScroll.evaluate((element) => element.scrollTop), 530);
  await page.clock.setFixedTime(sampleTime);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

  const locateNow=page.getByRole('link',{ name:'今天',exact:true });
  // Interrupt inside the browser so automation latency cannot skip the entire scroll.
  await timelineScroll.evaluate(el=>{
    el.addEventListener('scroll',function interrupt(){
      if(el.scrollTop<=535)return;
      el.removeEventListener('scroll',interrupt);
      el.dispatchEvent(new Event('touchstart'));
      window.stoppedAt=el.scrollTop;
    });
  });
  await locateNow.tap();
  await page.waitForFunction(()=>window.stoppedAt>535);
  const stoppedAt=await page.evaluate(()=>window.stoppedAt);
  assert(stoppedAt<950,'the timeline slides instead of jumping');
  await page.waitForTimeout(200);
  assert.equal(await timelineScroll.evaluate(el=>el.scrollTop),stoppedAt);
  await timelineScroll.evaluate(el=>{
    window.todayTrace = []
    el.addEventListener('scroll',()=>window.todayTrace.push(el.scrollTop),{passive:true})
  })
  await locateNow.tap();
  await page.waitForFunction(el=>el.scrollTop>960,await timelineScroll.elementHandle());
  await page.waitForTimeout(850);
  const trace = await page.evaluate(()=>window.todayTrace)
  assert(trace.length>1 && trace.every((value,index)=>!index||value>=trace[index-1]),'today scroll must settle without reversing');
  await timelineScroll.evaluate(el=>{el.scrollTop=530});
  const timedDeadline = currentScreen.getByRole('button', { name: /活动新闻稿.*23:59/ });
  const amber = await timedDeadline.evaluate((element) => ({
    fill: getComputedStyle(element).backgroundColor,
    tone: element.dataset.tone,
  }));
  assert.equal(amber.tone, 'deadline');
  assert.notEqual(amber.fill, 'rgba(0, 0, 0, 0)');
  await timedDeadline.tap();
  await sheet.getByRole('heading', { name: '活动新闻稿', exact: true }).waitFor();
  assert.match(await sheet.textContent(), /截止.*23:59/);
  await sheet.getByRole('button', { name: '关闭详情' }).tap();
  await sheet.waitFor({ state: 'hidden' });

  await running.tap();
  await sheet.getByRole('heading', { name: '撰写活动宣传报道' }).waitFor();
  assert(await sheet.getByText('完成宣讲会新闻稿 · 待办', { exact: true }).isVisible());
  await page.clock.setFixedTime(new Date('2026-11-30T07:46:30Z'));
  await sheet.getByRole('button', { name: '标记日程已执行' }).tap();
  assert(await sheet.getByText('已执行', { exact: true }).isVisible());
  assert(await sheet.getByText('完成宣讲会新闻稿 · 待办', { exact: true }).isVisible());
  await sheet
    .locator('.workbench-sheet-panel')
    .evaluate(async (panel) =>
      Promise.all(panel.getAnimations().map((animation) => animation.finished)),
    );
  await sheet.getByRole('button', { name: '改为未执行' }).waitFor();
  const grip = await sheet.locator('.workbench-sheet-grip').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 105, { steps: 6 });
  await page.mouse.up();
  await sheet.waitFor({ state: 'hidden' });
  await page.reload();
  await heading('日程').waitFor();
  assert.match(await running.getAttribute('aria-label'), /已执行/);

  const axisHandle = await currentScreen.locator('.agenda-axis').elementHandle();
  assert.deepEqual(
    await page.evaluate(() => {
      const timing = (selector) => {
        const style = getComputedStyle(document.querySelector(selector));
        return [style.transitionDuration, style.transitionTimingFunction];
      };
      return [timing('.schedule-week-grid:not([inert]) .agenda-capsule'), timing('.tab-indicator')];
    }),
    [
      ['0.25s', 'cubic-bezier(0.65, 0, 0.35, 1)'],
      ['0.25s', 'cubic-bezier(0.65, 0, 0.35, 1)'],
    ],
  );
  const weekTrack = currentScreen.locator('.agenda-week-track');
  const settleWeek = () =>
    weekTrack.evaluate(async (element) =>
      Promise.all(element.getAnimations().map((animation) => animation.finished)),
    );
  await page.getByRole('button', { name: '下一周', exact: true }).tap();
  await currentScreen.getByRole('link', { name: /12月7日/ }).waitFor();
  await settleWeek();
  assert.equal(new URL(page.url()).hash, today);
  assert.equal(
    await currentScreen.locator('.schedule-week-grid:not([inert]) .agenda-capsule').count(),
    0,
  );
  assert.equal(await currentScreen.locator('.agenda-hour').count(), 25);
  assert.equal(await currentScreen.locator('.schedule-now').count(), 1);
  assert(
    await axisHandle.evaluate((element) => element === document.querySelector('.agenda-axis')),
  );

  const weekViewport = await currentScreen.locator('.agenda-week-viewport').boundingBox();
  const trackX = () =>
    weekTrack.evaluate((element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).m41);
  const baseX = await trackX();
  const weekHash = new URL(page.url()).hash;
  const touchX = weekViewport.x + 64;
  const touchY = weekViewport.y + 32;
  const touchDevice = useWebKit ? null : await context.newCDPSession(page);
  const weekday = currentScreen.locator('.schedule-week-grid:not([inert]) .schedule-day').nth(1);
  async function calendarTouch(type, x, y = touchY, target = weekday) {
    if (touchDevice) {
      await touchDevice.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }],
      });
    } else {
      await target.evaluate(
        (element, { type, x, y }) => {
          const finger = { identifier: 1, clientX: x, clientY: y };
          const event = new Event(type.toLowerCase(), { bubbles: true, cancelable: true });
          Object.defineProperties(event, {
            touches: { value: type === 'touchEnd' ? [] : [finger] },
            changedTouches: { value: [finger] },
          });
          element.dispatchEvent(event);
        },
        { type, x, y },
      );
    }
  }
  await calendarTouch('touchStart', touchX);
  await calendarTouch('touchMove', touchX + 35);
  assert(Math.abs((await trackX()) - baseX - 35) < 3);
  assert.equal(new URL(page.url()).hash, weekHash);
  await calendarTouch('touchMove', touchX + 150);
  await calendarTouch('touchEnd', touchX + 150);
  await currentScreen.getByRole('link', { name: /12月1日/ }).waitFor();
  await settleWeek();
  assert.equal(new URL(page.url()).hash, today);
  assert.equal(
    await currentScreen.locator('.schedule-week-grid:not([inert]) .agenda-capsule').count(),
    1,
  );
  assert.match(
    await currentScreen.locator('.schedule-day[aria-current="date"]').getAttribute('aria-label'),
    /11月30日/,
  );

  const taskHandle = await running.elementHandle();
  const oldScroll = await timelineScroll.evaluate((element) => element.scrollTop);
  await currentScreen.getByRole('link', { name: /12月2日/ }).tap();
  await page.waitForURL('**date=2026-12-02');
  const pendingTimeline = currentScreen.locator('.agenda-scroll[data-agenda-pending]');
  const entrance = await pendingTimeline.evaluate(
    (element) => element.getAnimations()[0].effect.getKeyframes()[0].transform,
  );
  assert.match(entrance, /translate3d\(-38px/);
  const dayExit = await timelineScroll.evaluate(
    (element) => element.getAnimations()[0].effect.getKeyframes().at(-1).transform,
  );
  assert.match(dayExit, /translate3d\(24px/);
  assert.equal(await timelineScroll.evaluate((element) => element.scrollTop), oldScroll);
  const cardUntouched = () =>
    taskHandle.evaluate((node) => {
      const items = node.closest('.agenda-item-layer');
      return (
        node.isConnected &&
        getComputedStyle(items).opacity === '1' &&
        getComputedStyle(items).filter === 'none' &&
        !items.getAnimations().length &&
        !node.getAnimations().some((animation) => animation.playState === 'running')
      );
    });
  assert(await cardUntouched());
  await currentScreen.getByRole('link', { name: /11月30日/ }).tap();
  await page.waitForURL(`**${today}`);
  await pendingTimeline.waitFor({ state: 'detached' });
  await timelineScroll.locator('.schedule-now').waitFor();
  assert(await cardUntouched());
  assert(
    await axisHandle.evaluate((element) => element === document.querySelector('.agenda-axis')),
  );

  await page.getByRole('button', { name: '上一周', exact: true }).tap();
  await currentScreen.getByRole('link', { name: /11月29日/ }).waitFor();
  await settleWeek();
  await currentScreen.getByRole('link', { name: /11月29日/ }).tap();
  await page.waitForURL('**date=2026-11-29');
  await page.waitForFunction(() => {
    const selectedWeek = document.querySelector('.screen[data-current] .schedule-week-grid:not([inert])');
    const selected = selectedWeek?.querySelector('[aria-current="date"]');
    const marker = selectedWeek?.querySelector('.agenda-capsule');
    if (!selected?.getAttribute('href')?.endsWith('date=2026-11-29')) return false;
    return marker?.getAnimations()[0]?.effect.getKeyframes()[0].transform === 'translateX(700%)';
  });
  await page.getByRole('link', { name: '今天', exact: true }).tap();
  await page.waitForURL(`**${today}`);

  await currentScreen.getByRole('link', { name: /12月1日/ }).tap();
  const incomingEvent = pendingTimeline.getByText('宣讲会复盘', { exact: true }).first();
  assert.deepEqual(
    await incomingEvent.evaluate((element) => [
      getComputedStyle(element).visibility,
      element.closest('button').getAnimations().length,
    ]),
    ['hidden', 0],
  );
  const revealedEvent = currentScreen.getByRole('button', { name: /宣讲会复盘.*固定事件/ });
  await revealedEvent.waitFor();
  assert.equal(
    await revealedEvent.evaluate((element) => getComputedStyle(element).animationName),
    'agenda-appear',
  );
  assert(await axisHandle.evaluate((element) => !element.isConnected));

  const monthTrigger = page.getByRole('button', { name: /展开月历/ });
  const month = page.getByRole('dialog', { name: '月历' });
  const monthHeader = await page.locator('.schedule-top-nav').boundingBox();
  await monthTrigger.tap();
  await month.waitFor();
  assert.equal(await screenStack.getAttribute('data-transition'), null);
  const monthTiming = await month.locator('.agenda-month-panel').evaluate((panel) => {
    const timing = panel.getAnimations()[0].effect.getTiming();
    return [timing.duration, timing.easing];
  });
  assert.deepEqual(monthTiming, [380, 'cubic-bezier(0.32, 0.14, 0.28, 1)']);

  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('.agenda-month-glass')).opacity === '1',
  );
  assert.deepEqual(await page.locator('.schedule-top-nav').boundingBox(), monthHeader);
  assert.equal(
    await page.getByRole('button', { name: /收起月历/ }).getAttribute('aria-expanded'),
    'true',
  );
  const monthGrip = await month.locator('.agenda-month-grip').boundingBox();
  const monthX = monthGrip.x + monthGrip.width / 2;
  const monthY = monthGrip.y + monthGrip.height / 2;
  await page.mouse.move(monthX, monthY);
  await page.mouse.down();
  await page.mouse.move(monthX, monthY - 58, { steps: 6 });
  await page.waitForFunction(() => {
    const style = getComputedStyle(document.querySelector('.screen-stack'));
    const dock = getComputedStyle(document.querySelector('.tab-bar'));
    const progress = Number(
      getComputedStyle(document.querySelector('.agenda-month-glass')).opacity,
    );
    return (
      progress > 0.65 &&
      progress < 0.95 &&
      Math.abs(parseFloat(style.filter.slice(5)) - 8 * progress) < 0.1 &&
      Math.abs(new DOMMatrixReadOnly(style.transform).m42 - 12 * progress) < 0.1 &&
      Math.abs(new DOMMatrixReadOnly(dock.transform).m42 - 8 * progress) < 0.1
    );
  });
  assert.equal(await page.evaluate(() => window.getSelection()?.toString()), '');
  await page.mouse.move(monthX, monthY - 170, { steps: 6 });
  await page.mouse.up();
  await month.waitFor({ state: 'detached' });
  assert.deepEqual(
    await screenStack.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.transform, style.filter];
    }),
    ['none', 'none'],
  );

  await monthTrigger.tap();
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('.agenda-month-glass')).opacity === '1',
  );
  const monthTrack = month.locator('.schedule-month-track');
  const monthCell = month.locator('.schedule-month-grid:not([inert]) .schedule-day').nth(10);
  const monthGrid = await monthTrack.boundingBox();
  const mX = monthGrid.x + monthGrid.width + 170;
  const mY = monthGrid.y + 70;
  const monthXOffset = () =>
    monthTrack.evaluate(
      (element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).m41,
    );
  const monthBase = await monthXOffset();
  await calendarTouch('touchStart', mX, mY, monthCell);
  await calendarTouch('touchMove', mX - 35, mY, monthCell);
  assert(Math.abs((await monthXOffset()) - monthBase + 35) < 3);
  assert(await month.getByRole('heading', { name: '2026年12月' }).isVisible());
  await calendarTouch('touchMove', mX - 150, mY, monthCell);
  await calendarTouch('touchEnd', mX - 150, mY, monthCell);
  await month.getByRole('heading', { name: '2027年1月' }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/schedule?date=2026-12-01');
  await month.getByRole('button', { name: '上个月' }).tap();
  await month.getByRole('link', { name: /12月5日/ }).tap();
  await month.waitFor({ state: 'detached' });
  assert.equal(await screenStack.getAttribute('data-transition'), null);
  await currentScreen.getByRole('button', { name: /休息日/ }).waitFor();
  await page.getByRole('button', { name: '下一周', exact: true }).tap();
  await currentScreen.getByRole('link', { name: /12月7日/ }).waitFor();
  await settleWeek();
  await page.getByRole('button', { name: '上一周', exact: true }).tap();
  await currentScreen.getByRole('link', { name: /12月5日/ }).waitFor();
  await settleWeek();
  assert.match(
    await currentScreen.locator('.schedule-day[aria-current="date"]').getAttribute('aria-label'),
    /12月5日/,
  );
  await page.getByRole('link', { name: '今天', exact: true }).tap();
  await page.waitForURL(`**${today}`);
  await timelineScroll.locator('.agenda-now span').waitFor();
  assert.equal(
    await timelineScroll
      .locator('.agenda-now span')
      .evaluate((element) => getComputedStyle(element).animationName),
    'agenda-now-reveal',
  );
  await page.locator('main:not([data-transition])').waitFor();
  const parkedOrb = await page.locator('body > .orb-surface').elementHandle();
  await tab('AI 助手').tap();
  await heading('AI 助手').waitFor();
  assert(await parkedOrb.evaluate(node=>node.parentElement?.matches('.assistant-orb')), 'AI page reuses the startup surface');
  assert.equal(await screenStack.getAttribute('data-transition'), 'tab');
  const fadeFrames = await screenStack.evaluate((stack) =>
    Array.from(stack.querySelectorAll('.screen')).map((screen) => {
      const animation = screen.getAnimations()[0];
      return {
        active: screen.hasAttribute('data-current'),
        keyframes: animation.effect
          .getKeyframes()
          .map(({ opacity, transform }) => [Number(opacity), transform]),
      };
    }),
  );
  assert.deepEqual(fadeFrames, [
    {
      active: false,
      keyframes: [
        [1, 'none'],
        [0, 'none'],
      ],
    },
    {
      active: true,
      keyframes: [
        [0, 'none'],
        [1, 'none'],
      ],
    },
  ]);
  assert.equal(
    await tab('AI 助手')
      .locator('.tab-icon-fill')
      .evaluate((svg) => getComputedStyle(svg).transitionProperty),
    'clip-path',
  );
  // Change direction before the indicator settles and let it reach the last selection.
  await tab('日程').tap();
  await heading('日程').waitFor();
  await tab('AI 助手').tap();
  await heading('AI 助手').waitFor();
  await checkTabSelection(page, 'AI 助手');
  const activeScreen = await currentScreen.elementHandle();
  await tab('AI 助手').tap();
  assert(
    await activeScreen.evaluate(
      (screen) => screen === document.querySelector('.screen[data-current]'),
    ),
  );
  await tab('我的').tap();
  await heading('我的').waitFor();
  assert(await page.getByText('本机用户', { exact: true }).isVisible());
  assert(await page.getByText('Local Workbench · 开源项目', { exact: true }).isVisible());

  // 1) 个人资料子页：Push 转场、无底部 Tab Bar、诚实提示弹层、Pop 返回
  await screenStack.locator('.screen-layer[data-current]').waitFor();
  await page.locator('main:not([data-transition])').waitFor();
  const homeHeaderBounds = await page.locator('.top-nav').boundingBox();
  const homeDockBounds = await page.locator('.tab-bar').boundingBox();
  await page.getByRole('link', { name: /本机用户.*本机体验/ }).tap();
  await heading('个人资料').waitFor();
  assert.equal(await screenStack.getAttribute('data-transition'), 'push');
  const enteringPage = screenStack.locator('.screen-layer[data-current]');
  const coveredPage = screenStack.locator('.screen-layer[inert]');
  assert.equal(
    await enteringPage.evaluate(
      (layer) => layer.getAnimations()[0].effect.getKeyframes()[0].transform,
    ),
    'translateX(100%)',
  );
  assert.deepEqual(await coveredPage.locator('.top-nav').boundingBox(), homeHeaderBounds);
  assert.deepEqual(await coveredPage.locator('.tab-bar').boundingBox(), homeDockBounds);
  assert.deepEqual(
    await coveredPage.evaluate((layer) => {
      const frames = layer.getAnimations()[0].effect.getKeyframes();
      return frames.map(({ transform, filter }) => [transform, filter]);
    }),
    [
      ['none', 'none'],
      ['none', 'blur(6px)'],
    ],
  );
  assert.equal(await enteringPage.locator('.tab-bar').count(), 0);
  await page.getByRole('button', { name: /本机账户名称/ }).tap();
  await sheet.getByRole('heading', { name: '本机账户名称' }).waitFor();
  await sheet.getByRole('button', { name: '关闭详情' }).tap();
  await sheet.waitFor({ state: 'hidden' });
  await page.getByRole('link', { name: '我的', exact: true }).tap();
  await heading('我的').waitFor();
  assert.equal(await screenStack.getAttribute('data-transition'), 'pop');
  assert.equal(
    await screenStack
      .locator('.screen-layer[inert]')
      .evaluate((screen) => screen.getAnimations()[0].effect.getKeyframes().at(-1).transform),
    'translateX(100%)',
  );

  assert.deepEqual(
    await enteringPage.evaluate((layer) =>
      layer
        .getAnimations()[0]
        .effect.getKeyframes()
        .map(({ filter }) => filter),
    ),
    ['blur(6px)', 'none'],
  );

  // 2) 外观与动效子页：主题三态、强调色、动效开关与持久化
  await page.getByRole('link', { name: /外观与动效/ }).tap();
  await heading('外观与动效').waitFor();
  assert.equal(await page.getByRole('navigation', { name: '主要导航' }).count(), 0);
  const themeGroup = page.getByRole('radiogroup', { name: '主题' });
  const setLight = themeGroup.getByRole('radio', { name: '浅色' });
  const setDark = themeGroup.getByRole('radio', { name: 'OLED 纯黑' });
  const setSystem = themeGroup.getByRole('radio', { name: '跟随系统' });
  assert.equal(await setDark.getAttribute('aria-checked'), 'true');
  await setLight.tap();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#f2f2f7');
  await setSystem.tap();
  assert.equal(await setSystem.getAttribute('aria-checked'), 'true');
  await setDark.tap();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#000000');
  const accentGroup = page.getByRole('radiogroup', { name: '界面强调色' });
  await accentGroup.getByRole('radio', { name: '薄荷绿' }).tap();
  assert.equal(await page.locator('html').getAttribute('data-accent'), 'mint');
  await accentGroup.getByRole('radio', { name: '系统蓝' }).tap();
  await setLight.tap();
  await page.reload();
  await heading('外观与动效').waitFor();
  assert.equal(await setLight.getAttribute('aria-checked'), 'true');
  await page.goBack();
  await heading('我的').waitFor();

  // 3) AI 模型与 API 子页：空密钥时在应用内给出校验结果
  await page.getByRole('link', { name: /AI 模型与 API/ }).tap();
  await heading('AI 模型与 API').waitFor();
  assert.equal(await page.getByRole('navigation', { name: '主要导航' }).count(), 0);
  await page.getByRole('button', { name: '测试并启用', exact: true }).tap();
  await page.getByText('请输入有效的 DeepSeek API Key。', { exact: true }).waitFor();
  await page.getByRole('link', { name: '我的', exact: true }).tap();
  await heading('我的').waitFor();

  // 4) 数据与同步子页
  await page.getByRole('link', { name: /数据与同步/ }).tap();
  await heading('数据与同步').waitFor();
  assert.equal(await page.getByRole('navigation', { name: '主要导航' }).count(), 0);
  assert(await page.getByText('演示数据空间', { exact: true }).isVisible());
  assert.equal(await page.getByText('暂不可用', { exact: true }).count(), 2);
  await page.getByRole('link', { name: '我的', exact: true }).tap();
  await heading('我的').waitFor();

  // 5) 安装与设备子页：离线缓存真实状态与安装指南二级跳转
  await page.getByRole('link', { name: /安装与设备/ }).tap();
  await heading('安装与设备').waitFor();
  assert.equal(await page.getByRole('navigation', { name: '主要导航' }).count(), 0);
  assert(await page.getByText('已就绪', { exact: true }).isVisible());
  await page.getByRole('link', { name: /查看安装指南/ }).tap();
  await heading('安装到主屏幕').waitFor();
  assert.equal(await page.getByRole('navigation', { name: '主要导航' }).count(), 0);
  await page.getByRole('link', { name: '安装与设备', exact: true }).tap();
  await heading('安装与设备').waitFor();
  await page.getByRole('link', { name: '我的', exact: true }).tap();
  await heading('我的').waitFor();

  // 6) 关于子页：真实版本号与开源许可弹层
  await page.getByRole('link', { name: /关于 Local Workbench/ }).tap();
  await heading('关于').waitFor();
  assert.equal(await page.getByRole('navigation', { name: '主要导航' }).count(), 0);
  const release = await page.locator('meta[name="workbench-release"]').getAttribute('content');
  assert.match(release, /^[0-9a-f]{16}$/);
  assert(await page.getByText(release.slice(0, 8), { exact: true }).isVisible());
  for (const [title, section] of [
    ['公测说明', '工作台数据'],
    ['隐私政策', '账户与邮箱'],
    ['开源许可', 'MIT License'],
  ]) {
    await page.getByRole('button', { name: `${title} 查看` }).tap();
    await sheet.getByRole('heading', { name: title, exact: true }).waitFor();
    await sheet.getByRole('heading', { name: section, exact: true }).waitFor();
    assert.equal(await sheet.getAttribute('data-kind'), 'auth-legal');
    await sheet.getByRole('button', { name: '关闭文档' }).tap();
    await sheet.waitFor({ state: 'hidden' });
    assert.equal(new URL(page.url()).hash, '#/me/about');
  }
  await page.getByRole('link', { name: '我的', exact: true }).tap();
  await heading('我的').waitFor();

  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [844, 390],
  ]) {
    await page.locator('main:not([data-transition])').waitFor();
    await page.setViewportSize({ width, height });
    await checkDock(page);
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    for (const name of ['工作台', '日程', 'AI 助手', '我的']) {
      await page.locator('main:not([data-transition])').waitFor();
      await tab(name).tap();
      await heading(name === '工作台' ? '今天' : name).waitFor();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const bounds = await tab(name).boundingBox();
      assert(bounds.width >= 44 && bounds.height >= 44);
      assert(bounds.y + bounds.height <= height);
    }
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await tab('工作台').tap();
  await heading('今天').waitFor();
  assert.equal(await currentScreen.evaluate((screen) => screen.getAnimations().length), 0);
  assert.equal(
    await tab('工作台')
      .locator('.tab-icon-fill')
      .evaluate((svg) => getComputedStyle(svg).animationName),
    'none',
  );
  await checkTabSelection(page, '工作台');
  assert.equal(
    await page
      .locator('.tab-indicator')
      .evaluate((indicator) => getComputedStyle(indicator).transitionDuration),
    '0s',
  );
  await page.getByRole('button', { name: '查看全部' }).tap();
  assert.equal(
    await sheet
      .locator('.workbench-sheet-panel')
      .evaluate((panel) => getComputedStyle(panel).animationName),
    'workbench-fade',
  );
  await sheet.getByRole('button', { name: '关闭详情' }).tap();
  await sheet.waitFor({ state: 'hidden' });

  await context.setOffline(true);
  await page.reload();
  await heading('今天').waitFor();
  await openSchedule.tap();
  await sheet.getByRole('heading', { name: '整理活动素材' }).waitFor();
  await sheet.getByRole('button', { name: '关闭详情' }).tap();
  await sheet.waitFor({ state: 'hidden' });
  await tab('日程').tap();
  await heading('日程').waitFor();
  const newPage = await context.newPage();
  await newPage.setViewportSize({ width: 430, height: 932 });
  await newPage.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true });
    // Model the height that WebKit can report on iPhone Home Screen launch.
    Object.defineProperty(visualViewport, 'height', {
      configurable: true,
      get: () => innerHeight - 59,
    });
  });
  await newPage.goto(`${origin}/#/me/appearance`);
  await newPage.getByRole('heading', { name: '外观与动效', exact: true }).waitFor();
  assert.equal(await newPage.locator('.tab-bar').count(), 0);
  assert.equal(await newPage.locator('html').getAttribute('data-mobile-mode'), 'standalone');
  assert.doesNotMatch(
    await newPage.locator('meta[name="viewport"]').getAttribute('content'),
    /viewport-fit=cover/,
  );
  assert.equal(await newPage.locator('html').getAttribute('data-theme'), 'light');
  // Verify the web colors supplied to iOS. The native indicators require a real device.
  const standaloneAppearance = newPage.getByRole('radiogroup', { name: '主题' });
  for (const [label, scheme, themeColor, headerColor] of [
    ['浅色', 'light', '#f2f2f7', 'rgb(242, 242, 247)'],
    ['OLED 纯黑', 'dark', '#000000', 'rgb(0, 0, 0)'],
    ['浅色', 'light', '#f2f2f7', 'rgb(242, 242, 247)'],
  ]) {
    await standaloneAppearance.getByRole('radio', { name: label }).tap();
    assert.equal(
      await newPage.locator('meta[name="color-scheme"]').getAttribute('content'),
      scheme,
    );
    assert.equal(
      await newPage.locator('meta[name="theme-color"]').getAttribute('content'),
      themeColor,
    );
    await newPage.waitForFunction(
      (color) => getComputedStyle(document.querySelector('.top-nav')).backgroundColor === color,
      headerColor,
    );
  }
  await newPage.getByRole('link', { name: '我的', exact: true }).tap();
  await newPage.getByRole('heading', { name: '我的', exact: true, level: 1 }).waitFor();
  await checkStandaloneDock(newPage);
  const tabIcon = newPage.locator('.tab-icon svg').first();
  assert.equal(await tabIcon.evaluate((icon) => getComputedStyle(icon).width), '25px');
  await newPage.evaluate(() =>
    document.documentElement.style.setProperty('--device-bottom', '90px'),
  );
  assert(
    await newPage
      .locator('.tab-bar')
      .evaluate(
        (bar) =>
          parseFloat(getComputedStyle(bar).paddingBottom) <= 22 &&
          bar.getBoundingClientRect().height === 88,
      ),
  );
  await checkStandaloneDock(newPage);
  await newPage.setViewportSize({ width: 932, height: 430 });
  await checkStandaloneDock(newPage);
  assert.equal(await tabIcon.evaluate((icon) => getComputedStyle(icon).width), '21px');
  await newPage.setViewportSize({ width: 430, height: 932 });
  await checkStandaloneDock(newPage);
  // The installed app uses the layout viewport, even on a taller physical screen.
  await newPage.setViewportSize({ width: 430, height: 873 });
  await newPage.evaluate(() => {
    Object.defineProperty(screen, 'height', { configurable: true, value: 932 });
    document.documentElement.style.setProperty('--device-bottom', '0px');
  });
  await checkStandaloneDock(newPage);
  assert.equal(await newPage.locator('.tab-bar').evaluate((bar) => bar.offsetHeight), 70);
  await newPage.getByRole('link', { name: '日程', exact: true }).tap();
  await newPage.getByRole('heading', { name: '日程', exact: true, level: 1 }).waitFor();
  const scheduleHeader = await newPage.locator('.schedule-top-nav').boundingBox();
  await newPage.getByRole('link', { name: '我的', exact: true }).tap();
  await newPage.getByRole('heading', { name: '我的', exact: true, level: 1 }).waitFor();
  const meHeader = await newPage.locator('.me-home-heading').boundingBox();
  const meLogo = await newPage.locator('.me-home-logo').boundingBox();
  assert.equal(meHeader.y, scheduleHeader.y);
  assert.equal(meHeader.height, scheduleHeader.height);
  assert(meLogo.y >= meHeader.y && meLogo.y + meLogo.height <= meHeader.y + meHeader.height);
  assert(
    await newPage.evaluate(() => {
      const bar = document.querySelector('.tab-bar');
      return (
        getComputedStyle(document.documentElement).backgroundColor ===
        getComputedStyle(bar).backgroundColor
      );
    }),
  );
  await newPage.setViewportSize({ width: 430, height: 932 });
  await checkStandaloneDock(newPage);
  await newPage.evaluate(() => {
    const input = document.createElement('input');
    document.body.append(input);
    input.focus({ preventScroll: true });
    Object.defineProperty(visualViewport, 'height', {
      configurable: true,
      get: () => innerHeight - 300,
    });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await newPage.locator('.tab-bar').waitFor({ state: 'hidden' });
  await newPage.evaluate(() => {
    document.querySelector('body > input')?.remove();
    Object.defineProperty(visualViewport, 'height', {
      configurable: true,
      get: () => innerHeight - 59,
    });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await checkStandaloneDock(newPage);
  await newPage.getByRole('link', { name: /安装与设备/ }).tap();
  await newPage.getByRole('heading', { name: '安装与设备', exact: true }).waitFor();
  assert(await newPage.getByText('独立 WebApp', { exact: true }).isVisible());
  assert(await newPage.getByText('已添加到主屏幕', { exact: true }).isVisible());
  await newPage.getByRole('link', { name: '我的', exact: true }).tap();
  await newPage.getByRole('heading', { name: '我的', exact: true, level: 1 }).waitFor();

  // Sample the full entrance on a scrolled, short standalone screen.
  await newPage.emulateMedia({ reducedMotion: 'no-preference' });
  await newPage.setViewportSize({ width: 320, height: 540 });
  await newPage.getByRole('link', { name: '工作台', exact: true }).tap();
  await newPage.getByRole('heading', { name: '今天', level: 1 }).waitFor();
  const home = newPage.locator('.screen[data-current]');
  await home.evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished));

  });

  const allTasks = newPage.getByRole('button', { name: '查看全部' });
  const standaloneSheet = newPage.getByRole('dialog');
  const standalonePanel = standaloneSheet.locator('.workbench-sheet-panel');
  // Tap without Playwright auto-scrolling the opener into the middle of the viewport.
  await allTasks.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  const homeScroll = await home.evaluate(el=>el.scrollTop);
  assert(homeScroll > 0);
  const opener = await allTasks.boundingBox();
  await newPage.touchscreen.tap(opener.x + opener.width / 2, opener.y + opener.height / 2);
  const travel = await standalonePanel.evaluate((panel) => {
    const slide = panel
      .getAnimations()
      .find((motion) => motion.animationName === 'workbench-sheet-enter');
    slide.pause();
    const duration = slide.effect.getComputedTiming().duration;
    return {
      landing: panel.closest('dialog').getBoundingClientRect().bottom - panel.offsetHeight,
      frames: Array.from({ length: 21 }, (_, index) => {
        slide.currentTime = (duration * index) / 20;
        const { x, y } = panel.getBoundingClientRect();
        return { x, y };
      }),
    };
  });
  travel.frames.forEach(({ x, y }, index) => {
    assert(Math.abs(x - travel.frames[0].x) < 1, 'Sheet must not move sideways');
    assert(y >= travel.landing - 1, 'Sheet must not overshoot its resting position');
    if (index) assert(y <= travel.frames[index - 1].y + 1, 'Sheet must not reverse on entry');
  });
  assert(Math.abs(travel.frames.at(-1).y - travel.landing) < 1);
  assert(
    travel.frames[0].y - travel.frames[5].y < (travel.frames[0].y - travel.landing) * 0.36,
    'The sheet should accelerate gently during its first quarter',
  );

  const listTitle = await standaloneSheet.getByRole('heading', { name: '今日待办' }).boundingBox();
  await standaloneSheet.getByRole('button', { name: /整理签到记录 学生活动/ }).tap();
  const taskTitle = await standaloneSheet
    .getByRole('heading', { name: '整理签到记录' })
    .boundingBox();
  assert(Math.abs(listTitle.x - taskTitle.x) < 1);
  assert.equal(await standaloneSheet.getAttribute('data-kind'), 'agenda-detail');
  assert.equal(await newPage.locator('.app-frame').getAttribute('data-screen'), 'today');
  await newPage.setViewportSize({ width: 844, height: 390 });
  await newPage.waitForFunction(() => {
    const bottom = (selector) => document.querySelector(selector).getBoundingClientRect().bottom;
    return Math.abs(bottom('.workbench-sheet-panel') - bottom('.tab-bar')) < 1;
  });
  await newPage.setViewportSize({ width: 320, height: 540 });
  await standaloneSheet.getByRole('button', { name: '关闭详情' }).tap();
  await standaloneSheet.waitFor({ state: 'hidden' });
  assert.equal(await home.evaluate((element) => element.scrollTop), homeScroll);

  // Interrupt the slide and confirm exit begins at the rendered position.
  await allTasks.tap();
  const interruptedY = await standalonePanel.evaluate((panel) => {
    const slide = panel
      .getAnimations()
      .find((motion) => motion.animationName === 'workbench-sheet-enter');
    slide.pause();
    slide.currentTime = 64;
    const { y } = panel.getBoundingClientRect();
    panel.closest('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
    return y;
  });
  await newPage.locator('.workbench-sheet[data-closing]').waitFor();
  const exit = await standalonePanel.evaluate((panel) => {
    const slide = panel
      .getAnimations()
      .find((motion) => motion.animationName === 'workbench-sheet-exit');
    slide.pause();
    slide.currentTime = 0;
    const start = panel.getBoundingClientRect().y;
    slide.currentTime = slide.effect.getComputedTiming().duration * 0.2;
    const early = panel.getBoundingClientRect().y;
    const end = panel.closest('dialog').getBoundingClientRect().bottom;
    slide.finish();
    return { start, early, end };
  });
  assert(Math.abs(interruptedY - exit.start) < 1);
  assert(exit.early - exit.start < (exit.end - exit.start) * 0.12, 'Exit should also ease in');
  await standaloneSheet.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  await checkAssistant(browser, origin, contextOptions);
  await checkLiveAssistant(browser, origin, contextOptions);
  for (const standalone of [false, true]) {
    await checkAssistantKeyboard(browser, origin, contextOptions, standalone);
  }
  console.log(
    `PASS ${useWebKit ? 'WebKit / iPhone emulation' : 'Chromium / Android emulation'}: assistant history and confirmation, workbench details, demo task persistence, pinned navigation, viewport changes, saved appearance, install assets, reduced motion and offline launch`,
  );
} finally {
  await browser?.close();
  if (server) {
    server.httpServer.closeAllConnections();
    await new Promise((resolve) => server.httpServer.close(resolve));
  }
  if (
    demoBuildDir &&
    tempRoot &&
    dirname(demoBuildDir) === tempRoot &&
    basename(demoBuildDir).startsWith('workbench-pwa-demo-')
  ) {
    await rm(demoBuildDir, { recursive: true, force: true });
  }
}
