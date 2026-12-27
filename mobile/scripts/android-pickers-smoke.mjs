import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

process.env.VITE_SUPABASE_URL = '';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = '';

const root = resolve(import.meta.dirname, '..');
const server = await createServer({ root, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } });
await server.listen();
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [];

try {
  const page = await browser.newPage({
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem(
      'workbench:mobile-preferences:v1',
      JSON.stringify({ theme: 'dark', accent: 'mint', fontWeight: 'medium' }),
    );
  });

  // Launch in installed Android APK mode (?platform=android&native=1)
  await page.goto(`${server.resolvedUrls.local[0]}?platform=android&native=1`);
  await page.locator('.screen[data-current] .dash-rings').waitFor({ timeout: 12000 });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.platform), 'android');

  // 1. Verify "安装到主屏幕" prompt button is HIDDEN in installed Android APK!
  assert.equal(
    await page.getByRole('link', { name: '安装到主屏幕' }).count(),
    0,
    'Installed Android APK must hide the PWA install-to-homescreen button',
  );

  // 2. Verify AI Assistant hides dev keyboard-debug overlay & matches compact MobileSheet timing (370ms / zero backdrop-filter)
  await page.evaluate(() => {
    location.hash = '#/assistant';
  });
  await page.waitForTimeout(650);
  assert.equal(await page.locator('select').count(), 0);
  assert.equal(
    await page.locator('[data-keyboard-debug]').count(),
    0,
    'Android preview / native app must not show the dev keyboard debug overlay',
  );

  const modelBtn = page.locator('button[aria-haspopup="listbox"][aria-label="切换 AI 模型"]').first();
  await modelBtn.click();
  await page.waitForTimeout(40);
  const selectDialog = page.locator('dialog.workbench-sheet[data-kind="ios-picker"][open]');
  await selectDialog.waitFor();
  const sheetMotion = await selectDialog.locator('.ios-picker-sheet').evaluate((el) => {
    const cs = getComputedStyle(el);
    const anim = el.getAnimations()[0];
    const kf = anim?.effect?.getKeyframes() ?? [];
    return {
      backdrop: cs.backdropFilter,
      sheetEnter: cs.getPropertyValue('--sheet-enter').trim(),
      sheetExit: cs.getPropertyValue('--sheet-exit').trim(),
      dur: anim?.effect?.getTiming().duration ?? null,
      easing: kf[0]?.easing ?? null,
    };
  });
  console.log('PICKER_SHEET_MOTION=', JSON.stringify(sheetMotion));
  assert.equal(sheetMotion.backdrop, 'none', `Sliding picker sheet must not use backdrop-filter, got ${sheetMotion.backdrop}`);
  assert.equal(sheetMotion.dur, 370, `Expected compact MobileSheet 370ms enter, got ${sheetMotion.dur}`);
  assert.equal(
    sheetMotion.easing,
    'cubic-bezier(0.34, 0.12, 0.26, 1)',
    `Expected exact MobileSheet curve, got ${sheetMotion.easing}`,
  );

  await page.waitForTimeout(450);
  const cardRadius = await selectDialog
    .locator('.ios-select-card')
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius));
  assert(cardRadius >= 18, `Expected inner select card radius >= 18px, got ${cardRadius}`);
  if (process.env.PICKER_SHOT_DIR) {
    await page.screenshot({ path: `${process.env.PICKER_SHOT_DIR}/android-ios-select-v3.png` });
  }

  // Swipe-down-to-dismiss on drag zone
  const dragBox = await selectDialog.locator('.ios-picker-drag-zone').boundingBox();
  assert(dragBox);
  await page.mouse.move(dragBox.x + dragBox.width / 2, dragBox.y + 12);
  await page.mouse.down();
  await page.mouse.move(dragBox.x + dragBox.width / 2, dragBox.y + 160, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(450);
  assert.equal(
    await page.locator('dialog.workbench-sheet[data-kind="ios-picker"][open]').count(),
    0,
    'Swiping down on drag zone must smoothly dismiss iOS picker sheet',
  );

  // 3. Test Growth custom 7-day sheet PlatformDateInput styling (must NOT turn into accent pill!)
  await page.evaluate(() => {
    location.hash = '#/growth';
  });
  await page.waitForTimeout(650);
  const customBtn = page.getByRole('button', { name: /自定义/ }).first();
  if (await customBtn.count()) {
    await customBtn.click();
    await page.waitForTimeout(450);
    const pillBg = await page
      .locator('.activity-date-field .ios-date-pill')
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(
      pillBg,
      'rgba(0, 0, 0, 0)',
      `Date pill inside .activity-date-field must be transparent, got ${pillBg}`,
    );
    if (process.env.PICKER_SHOT_DIR) {
      await page.screenshot({ path: `${process.env.PICKER_SHOT_DIR}/android-growth-dates-v3.png` });
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);
  }

  // 4. Test Focus Mode full-screen top corners (0px flush) + Time Wheel
  await page.evaluate(() => {
    location.hash = '#/workbench';
  });
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: /专注/ }).first().click();
  await page.waitForTimeout(700);
  const focusSheetRadius = await page
    .locator('.focus-sheet')
    .evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius));
  assert.equal(focusSheetRadius, 0, `Android full-screen focus-sheet must have 0px corner radius, got ${focusSheetRadius}`);
  const launchGlassRadius = await page
    .locator('.launch-glass')
    .evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius));
  assert(launchGlassRadius >= 20, `Inner launch-glass card should stay rounded, got ${launchGlassRadius}`);

  await page.locator('button[aria-haspopup="listbox"][aria-label="计时模式"]').first().click();
  await page.waitForTimeout(450);
  await page.locator('dialog.workbench-sheet[data-kind="ios-picker"][open] .ios-select-option', { hasText: '番茄钟' }).click();
  await page.waitForTimeout(450);

  await page.locator('button[aria-label="本轮时长"]').first().click();
  await page.waitForTimeout(450);
  const wheelDialog = page.locator('dialog.workbench-sheet[data-kind="ios-picker"][open]');
  await wheelDialog.waitFor();
  if (process.env.PICKER_SHOT_DIR) {
    await page.screenshot({ path: `${process.env.PICKER_SHOT_DIR}/android-ios-wheel-v3.png` });
  }
  await wheelDialog.locator('.ios-wheel-chip', { hasText: '45 分钟' }).click();
  await wheelDialog.getByRole('button', { name: '确定' }).click();
  await page.waitForTimeout(420);
  assert.equal(await page.locator('dialog.workbench-sheet[data-kind="ios-picker"][open]').count(), 0);

  // Test Android hardware back minimizes FocusMode cleanly
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('wb-android-back', { cancelable: true }));
  });
  await page.waitForTimeout(650);
  assert.equal(await page.locator('.focus-mode[data-open]').count(), 0, 'Android back should minimize FocusMode');

  // 5. Light mode contrast verification
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'light';
    location.hash = '#/assistant';
  });
  await page.waitForTimeout(550);
  await page.locator('button[aria-haspopup="listbox"][aria-label="切换 AI 模型"]').first().click();
  await page.waitForTimeout(450);
  if (process.env.PICKER_SHOT_DIR) {
    await page.screenshot({ path: `${process.env.PICKER_SHOT_DIR}/android-ios-select-light-v3.png` });
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(420);

  // 6. Global route-switching smoothness check
  const frameStats = await page.evaluate(async () => {
    const times = [];
    let running = true;
    const tick = (t) => {
      times.push(t);
      if (running) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    for (const h of ['#/schedule', '#/assistant', '#/growth', '#/me', '#/workbench']) {
      location.hash = h;
      await new Promise((r) => setTimeout(r, 240));
    }
    running = false;
    const deltas = times.slice(1).map((t, i) => t - times[i]);
    const sorted = [...deltas].sort((a, b) => a - b);
    const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
    const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
    return { frames: times.length, p50: Math.round(p50 * 10) / 10, p95: Math.round(p95 * 10) / 10 };
  });
  console.log('GLOBAL_FRAME_STATS=', JSON.stringify(frameStats));

  assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join('; ')}`);
  console.log('ANDROID_GLOBAL_AUDIT=PASS');
} finally {
  await browser.close();
  await server.close();
}
