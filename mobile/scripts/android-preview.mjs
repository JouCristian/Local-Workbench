// Interactive Android verification window on Windows:
// Runs mobile/ Vite server connected to real cloud Supabase (from mobile/.env.local),
// opens a real phone-sized (390x844) Edge window with Android UA + touch + ?platform=android
// so you can test the ENTIRE Android flow (sign up -> OTP -> login -> iOS-styled pickers -> sync).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir } from 'node:fs/promises';

const root = resolve(import.meta.dirname, '..');
const profileDir = resolve(tmpdir(), 'local-workbench-android-preview-profile');
await mkdir(profileDir, { recursive: true });

const server = await createServer({
  root,
  server: { host: '127.0.0.1', port: 5178, strictPort: false },
});
await server.listen();
const baseUrl = server.resolvedUrls.local[0];
const targetUrl = `${baseUrl}?platform=android&native=1`;

console.log(`Android Preview Server: ${targetUrl}`);

const context = await chromium.launchPersistentContext(profileDir, {
  channel: 'msedge',
  headless: false,
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
  args: ['--window-size=418,920', '--app=' + targetUrl],
});

const page = context.pages()[0] ?? (await context.newPage());
await page.goto(targetUrl);

// Allow pressing Alt+Left or Escape in preview window to simulate Android hardware Back button!
await page.addInitScript(() => {
  window.addEventListener('keydown', (e) => {
    if (e.altKey && e.key === 'ArrowLeft') {
      e.preventDefault();
      const evt = new CustomEvent('wb-android-back', { cancelable: true });
      window.dispatchEvent(evt);
      if (!evt.defaultPrevented) history.back();
    }
  });
});

console.log('Android preview window opened! Close the window to exit.');
await new Promise((resolveDone) => context.once('close', resolveDone));
await server.close();
