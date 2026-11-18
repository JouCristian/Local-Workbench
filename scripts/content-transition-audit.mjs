// Reads existing data only. No AI, recording, forms, or database writes.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

export async function auditContentTransitions(page, { out }) {
  await mkdir(out, { recursive: true });
  const preset = await page.evaluate(
    async () => (await import('/src/presentation/routeTransitions.ts')).scheduleTasksTransition,
  );
  const nav = (name) => page.locator('.sidebar nav').getByRole('button', { name, exact: true });
  const rest = () => page.waitForTimeout(Math.max(preset.enterMs, preset.exitMs) + 220);
  const results = [];
  const capture = async (button, selector, label) => {
    const result = await button.evaluate(async (button, selector) => {
      const host = document.querySelector(selector);
      const initial = host.querySelector(':scope > [data-present="true"]');
      const frames = [];
      let first = null;
      const poses = new MutationObserver(() => {
        const active = host.querySelector(':scope > [data-present="true"]');
        if (!first && active !== initial && active) {
          const m = new DOMMatrixReadOnly(getComputedStyle(active).transform);
          first = { offset: Math.hypot(m.m41, m.m42), axis: active.dataset.axis };
        }
      });
      poses.observe(host, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'data-present'],
      });
      const start = performance.now();
      button.click();
      await new Promise((resolve) => {
        const frame = (now) => {
          const active = host.querySelector(':scope > [data-present="true"]');
          const old = host.querySelector(':scope > [data-present="false"]');
          const style = getComputedStyle(active);
          const matrix = new DOMMatrixReadOnly(style.transform);
          const oldMatrix = old ? new DOMMatrixReadOnly(getComputedStyle(old).transform) : null;
          frames.push({
            ms: now - start,
            scale: matrix.m11,
            offset: Math.hypot(matrix.m41, matrix.m42),
            opacity: style.opacity,
            enter: active.getAnimations().map((a) => a.effect.getTiming().duration),
            exit: old?.getAnimations().map((a) => a.effect.getTiming().duration) ?? [],
            clipPath: style.clipPath,
            oldClipPath: old ? getComputedStyle(old).clipPath : null,
            oldOffset: oldMatrix ? Math.hypot(oldMatrix.m41, oldMatrix.m42) : null,
            oldScale: oldMatrix?.m11 ?? null,
          });
          if (now - start < 950) requestAnimationFrame(frame);
          else resolve();
        };
        requestAnimationFrame(frame);
      });
      poses.disconnect();
      return { first, frames, panes: host.children.length };
    }, selector);
    if (result.first) {
      const { frames, first } = result;
      assert(
        frames.some((f) => f.enter.includes(preset.enterMs)),
        `${label}: entry timing`,
      );
      assert(
        frames.some((f) => f.exit.includes(preset.exitMs)),
        `${label}: exit timing`,
      );
      assert(
        frames.every((f) => Math.abs(f.scale - 1) < 0.00001),
        `${label}: entry scaled`,
      );
      const depth = first.axis === 'depth';
      const calendar = selector.startsWith('.calendar-page');
      const exitOffset = depth ? 16 : preset.exitOffsetPx;
      const exitScale = calendar ? 1 : preset.exitScale;
      assert(Math.abs(first.offset - (depth ? 24 : preset.enterOffsetPx)) < 0.01, `${label}: entry offset`);
      assert(
        frames.some(
          (f) => f.oldOffset !== null && Math.abs(f.oldOffset - exitOffset) < 0.5,
        ),
        `${label}: exit offset`,
      );
      assert(frames.some((f) => f.oldScale !== null && Math.abs(f.oldScale - exitScale) < 0.001), `${label}: exit scale`);
      if (calendar)
        assert(
          frames.every(
            (f) => f.clipPath === 'none' && (f.oldClipPath === null || f.oldClipPath === 'none') &&
              (f.oldScale === null || f.oldScale === 1),
          ),
          `${label}: calendar zoom or clipping returned`,
        );
    }
    assert.equal(result.panes, 1, `${label}: stale content remained`);
    assert.equal(result.frames.at(-1).opacity, '1', `${label}: did not settle`);
    results.push({ label, skippedUnchangedContent: !result.first, ...result });
  };

  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    await nav('日程').click();
    await rest();
    await capture(
      page.getByRole('button', { name: '下一周', exact: true }),
      '.schedule-page > .view-switch',
      `${theme}/next-date`,
    );
    await capture(
      page.getByRole('button', { name: '上一周', exact: true }),
      '.schedule-page > .view-switch',
      `${theme}/previous-date`,
    );
    await nav('任务与项目').click();
    await rest();
    const filter = page.getByRole('group', { name: '任务状态筛选', exact: true });
    for (const name of ['已完成', '全部', '未完成'])
      await capture(
        filter.getByRole('button', { name, exact: true }),
        '.tasks-page > .view-switch',
        `${theme}/filter-${name}`,
      );
    const category = page.getByRole('group', { name: '任务分类', exact: true });
    for (const name of ['项目', '归档', '独立任务'])
      await capture(
        category.getByRole('button', { name, exact: true }),
        '.tasks-page > .view-switch',
        `${theme}/category-${name}`,
      );
    await nav('工作台助手').click();
    await rest();
    await capture(
      page.locator('.assistant-settings-link'),
      '.assistant-view-switch',
      `${theme}/assistant-api`,
    );
    await capture(
      page.getByRole('button', { name: '回到对话', exact: true }),
      '.assistant-view-switch',
      `${theme}/assistant-chat`,
    );
    const history = page.locator('.assistant-history-item > button:first-child');
    if ((await history.count()) > 1) {
      await history.first().click();
      await rest();
      await capture(history.nth(1), '.assistant-thread-switch', `${theme}/assistant-thread`);
    }
    await nav('总览').click();
    await rest();
    await page.getByRole('button', { name: '查看月历', exact: true }).click();
    await rest();
    await capture(
      page.getByRole('button', { name: '下个月', exact: true }),
      '.calendar-page > .view-switch',
      `${theme}/next-month`,
    );
    await capture(
      page.getByRole('button', { name: '上个月', exact: true }),
      '.calendar-page > .view-switch',
      `${theme}/previous-month`,
    );
    for (const [name, direction] of [
      ['下个月', '1'],
      ['上个月', '-1'],
      ['下个月', '1'],
      ['上个月', '-1'],
    ]) {
      await page.getByRole('button', { name, exact: true }).click();
      await page.waitForTimeout(50);
      assert.equal(
        await page
          .locator('.calendar-page > .view-switch > [data-present="true"]')
          .getAttribute('data-direction'),
        direction,
        `${theme}/rapid-month direction`,
      );
    }
    await rest();
    assert.equal(
      await page.locator('.calendar-page > .view-switch > .view-switch-pane').count(),
      1,
      `${theme}/rapid-month retained stale content`,
    );
    await capture(
      page.getByRole('button', { name: '查看年份', exact: true }),
      '.calendar-page > .view-switch',
      `${theme}/year`,
    );
    await capture(
      page.locator('.year-month').first(),
      '.calendar-page > .view-switch',
      `${theme}/month`,
    );
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await nav('任务与项目').click();
  await page.waitForTimeout(80);
  await page
    .getByRole('group', { name: '任务状态筛选', exact: true })
    .getByRole('button', { name: '已完成', exact: true })
    .click();
  await page.waitForTimeout(80);
  assert.equal(await page.locator('.tasks-page > .view-switch > .view-switch-pane').count(), 1);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await writeFile(`${out}/content-frames.json`, JSON.stringify(results, null, 2));
  return results.map(({ label, skippedUnchangedContent }) => ({ label, skippedUnchangedContent }));
}
