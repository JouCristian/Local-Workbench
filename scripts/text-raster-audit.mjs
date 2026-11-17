// A/B diagnostics only: injected hints are removed and never change preferences.
import { mkdir, writeFile } from 'node:fs/promises';

export async function auditTextRaster(page, { out, contentLayers = false }) {
  await mkdir(out, { recursive: true });
  const nav = (name) => page.locator('.sidebar nav').getByRole('button', { name, exact: true });
  const samples = [];
  for (const theme of ['dark', 'light']) {
    await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
    await nav('设置').click();
    await page.waitForTimeout(1000);
    const clip = await page.locator('.route-switch').boundingBox();
    const heading = await page.locator('.settings-page h1').boundingBox();
    const panelHeading = await page.locator('.settings-section h2').first().boundingBox();
    clip.x = Math.floor(heading.x - 8);
    clip.y = Math.floor(heading.y - 8);
    clip.width = Math.min(680, page.viewportSize()?.width ?? 680);
    clip.height = Math.ceil(panelHeading.y + panelHeading.height + 44 - clip.y);
    const viewportWidth = await page.evaluate(() => innerWidth);
    clip.width = Math.min(clip.width, viewportWidth - clip.x - 2);
    const variants = contentLayers
      ? [
          [
            'baseline',
            '.page-transition .route-content { will-change: transform; transform: none; backface-visibility: visible; }',
          ],
          [
            'content-plane',
            '.page-transition .route-content { will-change: transform; transform: translateZ(0); }',
          ],
          [
            'backface-hint',
            '.page-transition .route-content { will-change: transform; transform: none; backface-visibility: hidden; }',
          ],
        ]
      : [
          ['baseline', ''],
          ['composite-hint', '.page-transition { will-change: transform, opacity; }'],
          ['transform-hint', '.page-transition { will-change: transform; }'],
        ];
    for (const [variant, css] of variants) {
      const style = css ? await page.addStyleTag({ content: css }) : null;
      try {
        for (let repeat = 0; repeat < (contentLayers ? 1 : 2); repeat++) {
          await nav('总览').click();
          await page.waitForTimeout(900);
          await nav('设置').evaluate((button) => {
            window.__textRasterStart = performance.now();
            button.click();
          });
          for (const target of [
            300, 450, 520, 560, 600, 640, 680, 720, 760, 800, 900, 1100, 1800, 3200,
          ]) {
            const elapsed = await page.evaluate(() => performance.now() - window.__textRasterStart);
            if (elapsed < target) await page.waitForTimeout(target - elapsed);
            const metrics = await page.evaluate(() => {
              const pane = document.querySelector('.route-switch > [data-present="true"]');
              const title = pane.querySelector('h1'),
                panel = pane.querySelector('.settings-section');
              const style = getComputedStyle(pane),
                rect = title.getBoundingClientRect();
              return {
                elapsed: performance.now() - window.__textRasterStart,
                transform: style.transform,
                opacity: style.opacity,
                willChange: style.willChange,
                contentTransform: getComputedStyle(pane.querySelector('.route-content')).transform,
                color: getComputedStyle(title).color,
                border: getComputedStyle(panel).borderTopColor,
                x: rect.x,
                y: rect.y,
                dpr: devicePixelRatio,
              };
            });
            const file = `${theme}-${variant}-${repeat}-${target}.png`;
            await page.screenshot({ path: `${out}/${file}`, clip });
            samples.push({ theme, variant, repeat, target, file, ...metrics });
          }
        }
      } finally {
        await style?.evaluate((el) => el.remove());
      }
    }
  }
  await writeFile(`${out}/samples.json`, JSON.stringify(samples, null, 2));
  return { samples: samples.length, out };
}
