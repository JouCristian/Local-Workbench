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
        ['设置', 850],
        ['总览', 850],
      ],
      [
        ['设置', 40],
        ['总览', 1000],
      ],
      [
        ['设置', 100],
        ['总览', 100],
        ['设置', 100],
        ['总览', 1000],
      ],
      [
        ['设置', 180],
        ['总览', 1000],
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
          const viewportTop = viewport.getBoundingClientRect().top;
          const front = viewport.dataset.coverFront;
          const foregroundIndex = scenes.findIndex((el) => el.dataset.pushPage === front);
          const backgroundIndex = scenes.findIndex((el) => el.dataset.pushPage !== front);
          const progress = 1 - (boxes[foregroundIndex].top - viewportTop) / viewport.clientHeight;
          return {
            y: -progress * viewport.clientHeight,
            h: viewport.clientHeight,
            parallaxError:
              backgroundIndex < 0
                ? null
                : boxes[backgroundIndex].top -
                  viewportTop +
                  progress * viewport.clientHeight * 0.15,
            gap:
              backgroundIndex < 0
                ? null
                : boxes[foregroundIndex].top - boxes[backgroundIndex].bottom,
            foreground: getComputedStyle(scenes.find((el) => el.dataset.pushPage === front)).zIndex,
            front,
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
            beforeFront: before.front,
            afterFront: read().front,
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
          sceneRest: [...rail.children].every((el) => getComputedStyle(el).transform === 'none'),
          moving: viewport.dataset.moving,
        };
      }, sequence);
      for (const [index, frame] of trace.frames.entries()) {
        if (frame.gap !== null) assert(frame.gap < 0.1, 'Cover navigation exposed a gap');
        if (frame.parallaxError !== null)
          assert(Math.abs(frame.parallaxError) < 0.2, 'Background lost the shared 15% progress');
        assert.equal(frame.foreground, '2', 'Foreground layer order changed');
        const previous = trace.frames[index - 1];
        if (previous && previous.front !== frame.front)
          assert(
            Math.abs(previous.y + previous.h) < 0.2,
            'Layer order switched before cover completed',
          );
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
          (r) =>
            r.beforeFront !== r.afterFront ||
            Math.abs(r.after - r.before) < 2 + r.height * r.elapsed * 0.025,
        ),
        `Retarget position jumped: ${JSON.stringify(trace.retargets)}`,
      );
      assert.equal(trace.rest, 'none', 'Resting content retained a transform');
      assert(trace.sceneRest, 'Resting scene retained a transform');
      assert.equal(trace.moving, 'false');
      assert(
        trace.frames.some((f) => f.y < -1),
        'Forward push did not move upward',
      );
      if (sequence[0][1] === 850)
        assert(
          trace.frames.some((f) => f.front === 'dashboard' && f.y < -1 && f.y > -f.h + 1),
          'Overview did not cover upward on normal return',
        );
      else
        assert(
          trace.frames.some((frame, index) => {
            const previous = trace.frames[index - 1];
            return previous && frame.front === previous.front && frame.y > previous.y + 0.5;
          }),
          'Interrupted cover did not reverse downward from its current position',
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
      'upward normal entry both ways, immediate downward reversal, synchronized 15% parallax, rest, reading position, third-route interruption, reduced motion',
  };
}
