// Opens/closes only its own debug process. Reads local records; never writes or sends AI.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { auditRouteTransitions } from './route-transition-audit.mjs';
import { auditTextRaster } from './text-raster-audit.mjs';
import { auditTaskFooter } from './task-footer-audit.mjs';
import { auditContentTransitions } from './content-transition-audit.mjs';

const out = `artifacts/transition-stability/${process.env.WORKBENCH_AUDIT_LABEL ?? 'after'}`;
await mkdir(out, { recursive: true });
const child = spawn(resolve('src-tauri/target/debug/local-workbench.exe'), [], {
  windowsHide: true,
  stdio: 'ignore',
  env: {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19382',
    WEBVIEW2_USER_DATA_FOLDER: resolve('artifacts/transition-stability/native-profile'),
  },
});
let browser, page;
try {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      browser = await chromium.connectOverCDP('http://127.0.0.1:19382', { timeout: 1000 });
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  if (!browser) throw Error('Native audit window unavailable; start Vite on port 1420 first.');
  page = browser.contexts()[0].pages()[0];
  await page.locator('.workbench-welcome, .dashboard-page').first().waitFor({ timeout: 30000 });
  if (await page.locator('.workbench-welcome').isVisible())
    console.log('Sign in to the isolated audit account in the Tauri window.');
  await page.locator('.dashboard-page').waitFor({ timeout: 30000 });
  if (process.env.WORKBENCH_AUDIT_MAXIMIZED === '1') {
    const maximize = page.getByRole('button', { name: '最大化窗口', exact: true });
    if (await maximize.count()) await maximize.click();
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(1800);
  const review = page.getByRole('dialog', { name: '日程时间已过', exact: true });
  if (await review.count()) {
    await review.getByRole('button', { name: '暂不处理', exact: true }).click();
    await page.waitForTimeout(250);
  }
  await page
    .locator('.sidebar nav')
    .getByRole('button', { name: '工作台助手', exact: true })
    .click();
  await page.waitForTimeout(1000);
  const history = page.locator('.assistant-history-item > button:first-child');
  if (await history.count()) {
    await history.first().click();
    await page.waitForTimeout(1000);
  }
  console.log(
    JSON.stringify(
      process.env.WORKBENCH_TEXT_AUDIT === '1'
        ? await auditTextRaster(page, {
            out,
            contentLayers: process.env.WORKBENCH_TEXT_CONTENT_LAYERS === '1',
          })
        : await auditRouteTransitions(page, {
            out,
            strict: process.env.WORKBENCH_AUDIT_BASELINE !== '1',
          }),
    ),
  );
  if (process.env.WORKBENCH_TEXT_AUDIT !== '1') {
    console.log(JSON.stringify(await auditTaskFooter(page, { out })));
    console.log(JSON.stringify(await auditContentTransitions(page, { out })));
  }
} finally {
  if (page && !page.isClosed()) {
    await page
      .getByRole('button', { name: '关闭窗口', exact: true })
      .click({ noWaitAfter: true })
      .catch(() => {});
  }
  await new Promise((resolve) => setTimeout(resolve, 400));
  if (child.exitCode === null) child.kill();
  await browser?.close().catch(() => {});
}
