// Read-only native navigation probe. Never sends AI messages or changes records.
import { chromium } from 'playwright';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const out = 'artifacts/route-stability';
await mkdir(out, { recursive: true });
const child = spawn(resolve('src-tauri/target/debug/local-workbench.exe'), [], {
  windowsHide: true,
  stdio: 'ignore',
  env: {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19381',
    WEBVIEW2_USER_DATA_FOLDER: resolve(out, 'profile'),
  },
});
let browser, page;
try {
  for (let attempt = 0; attempt < 70; attempt++) {
    try {
      browser = await chromium.connectOverCDP('http://127.0.0.1:19381', { timeout: 1000 });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  if (!browser) throw Error('Native performance window unavailable');
  page = browser.contexts()[0].pages()[0];
  await page.locator('.dashboard-page').waitFor();
  await page.waitForTimeout(1700);
  if (await page.getByRole('dialog', { name: '日程时间已过', exact: true }).count()) {
    await page.getByRole('button', { name: '暂不处理', exact: true }).click();
    await page.waitForTimeout(400);
  }
  // Older app versions do not name their main nav.
  const button = (name) => page.locator('.sidebar nav').getByRole('button', { name, exact: true });
  await button('工作台助手').click();
  await page.waitForTimeout(1300);
  const history = page.locator('.assistant-history-item > button:first-child');
  if (await history.count()) {
    await history.first().click();
    await page.waitForTimeout(1100);
  }
  const samples = [];
  const cdp =
    process.env.WORKBENCH_CPU === '1' ? await browser.contexts()[0].newCDPSession(page) : null;
  if (cdp) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.start');
  }
  for (const name of ['设置', '任务与项目', '工作台助手', '总览', '工作台助手', '日程']) {
    await button(name).evaluate((el) => {
      const start = performance.now();
      const gaps = [],
        longs = [];
      const observer = new PerformanceObserver((list) =>
        list
          .getEntries()
          .forEach((e) => longs.push({ duration: e.duration, offset: e.startTime - start })),
      );
      observer.observe({ type: 'longtask' });
      let last = start;
      window.__routeSample = null;
      const frame = (now) => {
        gaps.push(now - last);
        last = now;
        if (now - start < 1200) requestAnimationFrame(frame);
        else {
          observer.disconnect();
          window.__routeSample = { gaps, longs };
        }
      };
      requestAnimationFrame(frame);
      el.click();
    });
    await page.waitForFunction(() => window.__routeSample !== null);
    const sample = await page.evaluate(() => window.__routeSample);
    const sorted = sample.gaps.slice().sort((a, b) => a - b);
    samples.push({
      destination: name,
      frames: sorted.length,
      p95: sorted[Math.floor(sorted.length * 0.95)],
      max: Math.max(...sorted),
      over33ms: sorted.filter((n) => n > 33).length,
      longTasks: sample.longs,
    });
  }
  await writeFile(
    `${out}/${process.env.WORKBENCH_PROFILE_LABEL ?? 'after'}.json`,
    JSON.stringify(samples, null, 2),
  );
  console.log(JSON.stringify(samples));
  if (cdp) {
    const { profile } = await cdp.send('Profiler.stop');
    const top = profile.nodes
      .filter(
        (node) => node.hitCount && !['(idle)', '(program)'].includes(node.callFrame.functionName),
      )
      .sort((a, b) => b.hitCount - a.hitCount)
      .slice(0, 25)
      .map((node) => ({
        hits: node.hitCount,
        name: node.callFrame.functionName,
        url: node.callFrame.url,
        line: node.callFrame.lineNumber,
      }));
    await writeFile(`${out}/cpu.json`, JSON.stringify(profile));
    console.log('CPU', JSON.stringify(top));
  }
  if (process.env.WORKBENCH_CHECK_RESTORE === '1') {
    await page.evaluate(async () => {
      window.__restoreCount = 0;
      const url = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((url) => new URL(url).pathname === '/src/data/windowLifecycle.ts');
      if (!url) throw Error('Native lifecycle module missing');
      (await import(url)).onWindowRestored(() => window.__restoreCount++);
    });
    await page
      .getByRole('button', { name: '最小化窗口', exact: true })
      .evaluate((el) => el.click());
    await new Promise((resolve) => setTimeout(resolve, 650));
    const script = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class WorkbenchRestore { [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd,int nCmdShow); }'; $process = Get-Process -Id ${child.pid}; [WorkbenchRestore]::ShowWindowAsync($process.MainWindowHandle,9) | Out-Null`;
    await promisify(execFile)(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true },
    );
    await page.waitForFunction(() => window.__restoreCount === 1, null, { timeout: 10000 });
    console.log('PASS native Windows minimize/restore callback (coalesced once)');
  }
} finally {
  if (page && !page.isClosed())
    await page
      .getByRole('button', { name: '关闭窗口', exact: true })
      .click({ noWaitAfter: true })
      .catch(() => {});
  await new Promise((r) => setTimeout(r, 500));
  if (child.exitCode === null) child.kill();
  await browser?.close().catch(() => {});
}
