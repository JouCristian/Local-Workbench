// Read-only navigation checks shared by isolated Edge and native WebView2.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

export async function auditPushTrial(page, { out }) {
  await mkdir(out, { recursive: true });
  const nav = (name) => page.locator('.sidebar nav').getByRole('button', { name, exact: true });
  const settle = () => page.waitForTimeout(850);
  const records = [];
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    await nav('总览').click();
    await settle();
    for (const sequence of [
      [
        ['设置', 750],
        ['总览', 750],
      ],
      [
        ['设置', 40],
        ['总览', 750],
      ],
      [
        ['设置', 100],
        ['总览', 100],
        ['设置', 100],
        ['总览', 750],
      ],
      [
        ['设置', 180],
        ['总览', 750],
      ],
    ]) {
      const trace = await page.evaluate(async (sequence) => {
        const viewport = document.querySelector('.overview-settings-push');
        const rail = viewport.firstElementChild;
        const frames = [],
          retargets = [];
        let done = false;
        const read = () => {
          const scenes = [...rail.children];
          const boxes = scenes.map((el) => el.getBoundingClientRect());
          return {
            y: new DOMMatrixReadOnly(getComputedStyle(rail).transform).m42,
            h: viewport.clientHeight,
            gap: boxes.length === 2 ? boxes[1].top - boxes[0].bottom : null,
            styles: scenes.map((el) => {
              const s = getComputedStyle(el);
              return {
                scale: new DOMMatrixReadOnly(s.transform).m11,
                opacity: s.opacity,
                background: s.backgroundColor,
              };
            }),
          };
        };
        const frame = () => {
          frames.push(read());
          if (!done) requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
        for (const [name, delay] of sequence) {
          const before = read();
          const start = performance.now();
          [...document.querySelectorAll('.sidebar nav button')]
            .find((el) => el.getAttribute('aria-label') === name)
            .click();
          // Let React commit; elapsed frame movement is accounted for below.
          await new Promise((resolve) => setTimeout(resolve, 0));
          retargets.push({
            before: before.y,
            after: read().y,
            elapsed: performance.now() - start,
            height: before.h,
            sameRail: rail === viewport.firstElementChild,
          });
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
        done = true;
        return {
          frames,
          retargets,
          rest: getComputedStyle(rail).transform,
          moving: viewport.dataset.moving,
        };
      }, sequence);
      for (const frame of trace.frames) {
        if (frame.gap !== null)
          assert(Math.abs(frame.gap) < 0.1, 'Push scenes separated or overlapped');
        assert(
          frame.styles.every(
            (s) => s.scale === 1 && s.opacity === '1' && !s.background.endsWith(', 0)'),
          ),
          'Push scene lost opaque 1:1 drawing',
        );
      }
      assert(
        trace.retargets.every((r) => r.sameRail),
        'Retarget remounted the rail',
      );
      // A task can span a frame; allow actual motion at the easing's maximum
      // initial velocity, rather than falsely treating elapsed motion as a jump.
      assert(
        trace.retargets.every(
          (r) => Math.abs(r.after - r.before) < 2 + r.height * r.elapsed * 0.025,
        ),
        `Retarget position jumped: ${JSON.stringify(trace.retargets)}`,
      );
      assert.equal(trace.rest, 'none', 'Resting content retained a transform');
      assert.equal(trace.moving, 'false');
      assert(
        trace.frames.some((f) => f.y < -1),
        'Forward push did not move upward',
      );
      records.push({ theme, sequence, ...trace });
    }
    await nav('设置').click();
    await settle();
    const settings = page.locator('[data-push-page="settings"] .route-scroll');
    const scrollTop = await settings.evaluate((el) => {
      el.scrollTop = 180;
      window.__pushSettings = el;
      return el.scrollTop;
    });
    await nav('总览').click();
    await settle();
    await nav('设置').click();
    await settle();
    assert(
      await settings.evaluate((el) => el === window.__pushSettings),
      'Settings DOM was remounted',
    );
    assert.equal(
      await settings.evaluate((el) => el.scrollTop),
      scrollTop,
      'Settings reading position changed',
    );
    await page.screenshot({ path: `${out}/${theme}-settings.png` });
    await nav('总览').click();
    await settle();
    await page.screenshot({ path: `${out}/${theme}-overview.png` });
    // A third route interrupts the trial without changing that route's recipe.
    await nav('设置').click();
    await page.waitForTimeout(80);
    await nav('任务与项目').click();
    await page.waitForTimeout(80);
    await nav('总览').click();
    await settle();
    assert.equal(await page.locator('.route-switch > .page-transition').count(), 1);
    assert.equal(
      await page.locator('.overview-settings-push').getAttribute('data-moving'),
      'false',
    );
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await nav('设置').click();
  await page.waitForTimeout(60);
  assert.equal(
    await page.locator('.overview-settings-rail').evaluate((el) => getComputedStyle(el).transform),
    'none',
  );
  const box = await page.locator('[data-push-page="settings"]').boundingBox();
  const viewport = await page.locator('.overview-settings-push').boundingBox();
  assert(Math.abs(box.y - viewport.y) < 0.1, 'Reduced motion showed the wrong scene');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await writeFile(`${out}/push-frames.json`, JSON.stringify(records, null, 2));
  return {
    themes: 2,
    sequences: records.length,
    checks:
      'adjacent opaque scenes, retarget continuity, rest, reading position, third-route interruption, reduced motion',
  };
}
