// Shared by the isolated UI fixture and the read-only native WebView2 probe.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

export async function auditRouteTransitions(page, { out, strict = true }) {
  await mkdir(out, { recursive: true });
  const nav = (name) => page.locator('.sidebar nav').getByRole('button', { name, exact: true });
  const presets = await page.evaluate(async () => {
    const module = await import('/src/presentation/routeTransitions.ts');
    return { tasks: module.scheduleTasksTransition, assistant: module.scheduleAssistantTransition };
  });
  const results = [];
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
    await nav('总览').click();
    await page.waitForTimeout(900);
    for (const name of [
      '任务与项目',
      '日程',
      '任务与项目',
      '日程',
      '工作台助手',
      '日程',
      '工作台助手',
      '设置',
      '总览',
    ]) {
      await nav(name).evaluate((button) => {
        const start = performance.now(),
          frames = [],
          longs = [];
        const observer = new PerformanceObserver((list) =>
          list.getEntries().forEach((entry) => longs.push(entry.duration)),
        );
        observer.observe({ type: 'longtask' });
        window.__transitionAudit = null;
        let firstPose = null;
        const initialPane = document.querySelector('.route-switch > [data-present="true"]');
        const poses = new MutationObserver(() => {
          const active = document.querySelector('.route-switch > [data-present="true"]');
          if (!firstPose && active && active !== initialPane)
            firstPose = new DOMMatrixReadOnly(getComputedStyle(active).transform);
        });
        poses.observe(document.querySelector('.route-switch'), {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['style', 'data-present'],
        });
        let last = start,
          nativeTransform = false;
        const frame = (now) => {
          const pane = document.querySelector('.route-switch > [data-present="true"]');
          const previous = document.querySelector('.route-switch > [data-present="false"]');
          const style = getComputedStyle(pane),
            matrix = new DOMMatrixReadOnly(style.transform);
          const contentStyle = getComputedStyle(pane.querySelector('.route-content'));
          const previousStyle = previous ? getComputedStyle(previous) : null;
          if (!nativeTransform)
            nativeTransform = pane
              .getAnimations()
              .some((animation) =>
                animation.effect?.getKeyframes().some((keyframe) => keyframe.transform),
              );
          frames.push({
            pushTrial: !!pane.querySelector('.overview-settings-push[data-moving="true"]'),
            entryDurations: pane
              .getAnimations()
              .map((animation) => animation.effect.getTiming().duration),
            exitDurations:
              previous?.getAnimations().map((animation) => animation.effect.getTiming().duration) ??
              [],
            // Motion drives these transform values through its frame loop;
            // getAnimations() exposes opacity only in this configuration.
            entryOffsets: firstPose ? [Math.abs(firstPose.m42)] : [],
            exitOffsets: previousStyle
              ? [Math.abs(new DOMMatrixReadOnly(previousStyle.transform).m42)]
              : [],
            taskPair:
              !!previous &&
              [pane.dataset.page, previous.dataset.page].sort().join(':') === 'schedule:tasks',
            shortPair:
              !!previous &&
              [pane.dataset.page, previous.dataset.page].sort().join(':') === 'assistant:schedule',
            ms: now - start,
            gap: now - last,
            x: matrix.m41,
            y: matrix.m42,
            scale: matrix.m11,
            opacity: Number(style.opacity),
            clipPath: style.clipPath,
            previousClipPath: previousStyle?.clipPath ?? null,
            transform: style.transform,
            background: style.backgroundColor,
            contentTransform: contentStyle.transform,
            contentWillChange: contentStyle.willChange,
            previousOpacity: previousStyle ? Number(previousStyle.opacity) : null,
            previousScale: previousStyle
              ? new DOMMatrixReadOnly(previousStyle.transform).m11
              : null,
          });
          last = now;
          if (now - start < 1100) requestAnimationFrame(frame);
          else {
            observer.disconnect();
            poses.disconnect();
            window.__transitionAudit = { frames, longs, nativeTransform };
          }
        };
        button.click();
        requestAnimationFrame(frame);
      });
      await page.waitForFunction(() => window.__transitionAudit !== null);
      const { frames, longs, nativeTransform } = await page.evaluate(
        () => window.__transitionAudit,
      );
      if (strict) {
        const internalPush = frames.some((frame) => frame.pushTrial);
        assert(
          frames.every((frame) => Math.abs(frame.scale - 1) < 0.00001),
          `${name}: trial full-page entrance scaled`,
        );
        assert(
          frames.every(
            (frame) =>
              frame.clipPath === 'none' &&
              (frame.previousClipPath === null || frame.previousClipPath === 'none'),
          ),
          `${name}: ordinary page retained a clip-path`,
        );
        if (!internalPush)
          assert(
            frames.some((frame) => frame.previousScale !== null && frame.previousScale < 0.999) &&
              frames.every(
                (frame) => frame.previousScale === null || frame.previousScale >= 0.98499,
              ),
            `${name}: original outgoing shrink was changed`,
          );
        assert(
          frames.every((frame) => frame.background === 'rgba(0, 0, 0, 0)'),
          `${name}: opaque page backing was added`,
        );
        if (!internalPush)
          assert(
            frames.some((frame) => frame.previousOpacity !== null && frame.previousOpacity < 0.9),
            `${name}: outgoing page did not fade`,
          );
        const firstOutgoing = frames.findIndex((frame) => frame.previousOpacity !== null);
        const removed = frames
          .slice(firstOutgoing + 1)
          .find((frame) => frame.previousOpacity === null);
        const preset = frames.some((frame) => frame.taskPair)
          ? presets.tasks
          : frames.some((frame) => frame.shortPair)
            ? presets.assistant
            : null;
        if (preset) {
          assert(
            frames.some((frame) => frame.entryDurations.includes(preset.enterMs)),
            `${name}: configured entry duration missing`,
          );
          assert(
            frames.some((frame) => frame.exitDurations.includes(preset.exitMs)),
            `${name}: configured exit duration missing`,
          );
          assert(
            removed && removed.ms - frames[firstOutgoing].ms < preset.exitMs + 170,
            `${name}: configured exit retained the old cleanup delay`,
          );
          assert(
            frames.some((frame) =>
              frame.entryOffsets.some((offset) => Math.abs(offset - preset.enterOffsetPx) < 0.01),
            ),
            `${name}: configured entry offset missing`,
          );
          assert(
            frames.some((frame) =>
              frame.exitOffsets.some((offset) => Math.abs(offset - preset.exitOffsetPx) < 0.5),
            ),
            `${name}: configured exit offset missing`,
          );
        }
        if (!internalPush)
          assert(
            firstOutgoing >= 0 && removed && removed.ms - frames[firstOutgoing].ms < 700,
            `${name}: outgoing page was retained past frozen cleanup timing`,
          );
        assert(
          frames.every(
            (frame, index) =>
              !index ||
              Math.hypot(frame.x, frame.y) <=
                Math.hypot(frames[index - 1].x, frames[index - 1].y) + 0.1,
          ),
          `${name}: movement reversed before settling`,
        );
        const settled = frames.filter((frame) => frame.ms > frames[0].ms + 850);
        assert(
          settled.length > 0 &&
            settled.every((frame) => frame.x === 0 && frame.y === 0 && frame.opacity === 1),
          `${name}: late reset ${JSON.stringify(settled.map(({ ms, x, y, opacity }) => ({ ms, x, y, opacity })))}`,
        );
        assert(
          settled.every(
            (frame) => frame.contentTransform === 'none' && frame.contentWillChange === 'auto',
          ),
          `${name}: static content retained a forced raster layer`,
        );
      }
      results.push({
        theme,
        destination: name,
        maxGap: Math.max(...frames.map((frame) => frame.gap)),
        longTasks: longs,
        nativeTransform,
        frames,
      });
    }
    if (strict) {
      for (const delay of [40, 180]) {
        for (const name of ['工作台助手', '日程', '设置', '任务与项目', '总览']) {
          await nav(name).click();
          await page.waitForTimeout(delay);
        }
        await page.waitForTimeout(900);
        const panes = page.locator('.route-switch > .page-transition');
        assert.equal(
          await panes.count(),
          1,
          `Interrupted ${theme} navigation retained a stale page`,
        );
        assert(
          await panes.evaluate((el) => {
            const style = getComputedStyle(el),
              matrix = new DOMMatrixReadOnly(style.transform);
            return Number(style.opacity) === 1 && matrix.m41 === 0 && matrix.m42 === 0;
          }),
          `Interrupted ${theme} navigation did not settle`,
        );
      }
    }
    // Static settings allow a pixel comparison after the animation has ended.
    await nav('设置').click();
    await page.waitForTimeout(850);
    const clip = await page.locator('.route-switch').boundingBox();
    clip.width = Math.min(clip.width, 780);
    clip.height = Math.min(clip.height, 440);
    await page.screenshot({ path: `${out}/${theme}-settled-850.png`, clip });
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${out}/${theme}-settled-1100.png`, clip });
  }
  if (strict) {
    await nav('总览').click();
    await page.waitForTimeout(900);
    await page.getByRole('button', { name: '查看月历', exact: true }).click();
    await page.waitForTimeout(120);
    const active = () => page.locator('.route-switch > [data-present="true"]');
    assert.equal(await active().getAttribute('data-axis'), 'z', 'Month entry lost depth intent');
    assert(
      await active().evaluate((el) => getComputedStyle(el).clipPath !== 'none'),
      'Month depth clipping was removed',
    );
    assert(
      await active().evaluate(
        (el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m11 > 1,
      ),
      'Month entry lost zoom',
    );
    await page.waitForTimeout(800);
    await active().getByRole('button', { name: '查看年份', exact: true }).click();
    await page.waitForTimeout(900);
    assert(await active().locator('.year-calendar').isVisible(), 'Year view disappeared');
    await active().locator('.year-month').first().click();
    await page.waitForTimeout(900);
    assert(await active().locator('.month-calendar').isVisible(), 'Month return disappeared');
    await active().locator('.month-day:not(.outside-month)').first().click();
    await page.waitForTimeout(120);
    assert.equal(await active().getAttribute('data-axis'), 'z', 'Day entry lost depth intent');
    assert(
      await active().evaluate((el) => getComputedStyle(el).clipPath !== 'none'),
      'Day depth clipping was removed',
    );
    assert(
      await active().evaluate(
        (el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m11 < 1,
      ),
      'Day entry lost zoom',
    );
    await page.waitForTimeout(800);
    await nav('总览').click();
    await page.waitForTimeout(900);
    assert.equal(
      await page.locator('.route-switch > .page-transition').count(),
      1,
      'Zoom left a stale route',
    );
    assert(
      await active().evaluate((el) => {
        const style = getComputedStyle(el),
          matrix = new DOMMatrixReadOnly(style.transform);
        return style.opacity === '1' && matrix.m11 === 1 && matrix.m41 === 0 && matrix.m42 === 0;
      }),
      'Returning from zoom did not settle at 1:1',
    );
  }
  await writeFile(`${out}/frames.json`, JSON.stringify(results, null, 2));
  return results.map(({ theme, destination, maxGap, longTasks }) => ({
    theme,
    destination,
    maxGap,
    longTasks,
  }));
}
