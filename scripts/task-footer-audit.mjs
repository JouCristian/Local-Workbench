import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

export async function auditTaskFooter(page, { out }) {
  await mkdir(out, { recursive: true });
  const nav = (name) => page.locator('.sidebar nav').getByRole('button', { name, exact: true });
  const results = [];
  const capture = async (button, mode) => {
    await button.evaluate((button) => {
      const frames = [],
        start = performance.now();
      window.__footerAudit = null;
      const frame = (now) => {
        const route = document.querySelector('.route-switch > [data-present="true"]');
        const footer = route.querySelector('.workspace-footer');
        const content = route.querySelector('.tasks-page .view-switch');
        const pane = content?.querySelector(':scope > [data-present="true"]');
        if (footer && pane)
          frames.push({
            ms: now - start,
            footer: footer.offsetTop,
            content: parseFloat(getComputedStyle(content).height),
            pane: parseFloat(getComputedStyle(pane).height),
          });
        if (now - start < 1100) requestAnimationFrame(frame);
        else window.__footerAudit = frames;
      };
      button.click();
      requestAnimationFrame(frame);
    });
    await page.waitForFunction(() => window.__footerAudit !== null);
    const frames = await page.evaluate(() => window.__footerAudit);
    assert(frames.length > 5, `${mode}: no task layout samples`);
    return frames;
  };
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    for (const source of ['总览', '日程', '工作台助手', '设置']) {
      await nav(source).click();
      await page.waitForTimeout(900);
      const frames = await capture(nav('任务与项目'), source);
      assert.equal(
        new Set(frames.map((frame) => frame.footer)).size,
        1,
        `${theme}/${source}: footer jumped on entry`,
      );
      assert(
        frames.every((frame) => Math.abs(frame.content - frame.pane) < 0.02),
        `${theme}/${source}: transformed or rounded initial height`,
      );
      results.push({ theme, source, frames });
    }
    const filter = page.locator('.route-switch > [data-present="true"] .task-toolbar .segmented');
    const frames = await capture(
      filter.getByRole('button', { name: '已完成', exact: true }),
      'filter',
    );
    const heights = new Set(frames.map((frame) => frame.content));
    const changed = Math.abs(frames[0].content - frames.at(-1).content);
    if (changed > 1)
      assert(heights.size > 3, 'Filter height transition snapped instead of animating');
    assert(
      Math.abs(frames.at(-1).content - frames.at(-1).pane) < 0.02,
      'Filter height failed to settle',
    );
  }
  await writeFile(`${out}/footer-frames.json`, JSON.stringify(results, null, 2));
  return { entries: results.length, footerStable: true, filterAnimationPreserved: true };
}
