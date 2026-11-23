import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, webkit } from 'playwright';
import { preview } from 'vite';

const legacyCache = 'workbench-mobile-test-old';
const legacyWorker = `
  self.addEventListener('install', (event) => {
    event.waitUntil(caches.open('${legacyCache}').then((cache) => cache.add('/')));
  });
  self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
  self.addEventListener('fetch', (event) => {
    if (event.request.mode === 'navigate') {
      event.respondWith(caches.open('${legacyCache}').then((cache) => cache.match('/')));
    }
  });`;
const currentWorker = await readFile(new URL('../dist/sw.js', import.meta.url), 'utf8');
const currentCache = currentWorker.match(/const CACHE = '([^']+)'/)[1];
const legacyPage = `<!doctype html><title>Previous release</title>
  <script>navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });</script>`;
let previous = true;
const previewServer = await preview({
  preview: { host: '127.0.0.1', port: 4182 },
  plugins: [
    {
      name: 'workbench-pwa-upgrade-fixture',
      configurePreviewServer(server) {
        server.middlewares.use((request, response, next) => {
          if (previous && request.url === '/sw.js') {
            response.setHeader('content-type', 'application/javascript');
            response.setHeader('cache-control', 'no-store');
            response.end(legacyWorker);
          } else if (previous && request.url === '/') {
            response.setHeader('content-type', 'text/html');
            response.end(legacyPage);
          } else if (request.url === '/?check=online') {
            response.setHeader('content-type', 'text/html');
            response.end('<!doctype html><title>Fetched online</title>');
          } else next();
        });
      },
    },
  ],
});
const origin = `http://127.0.0.1:${previewServer.httpServer.address().port}`;
let browser;
try {
  const useWebKit = process.argv.includes('--webkit');
  browser = useWebKit ? await webkit.launch() : await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext();
  const oldWindow = await context.newPage();
  await oldWindow.goto(origin);
  await oldWindow.waitForFunction(() => navigator.serviceWorker.controller !== null);
  assert.equal(await oldWindow.title(), 'Previous release');
  await oldWindow.evaluate(() => localStorage.setItem('workbench-upgrade-check', 'keep'));

  previous = false;
  await oldWindow.evaluate(async () => (await navigator.serviceWorker.ready).update());
  await oldWindow.waitForFunction(
    async ({ current, legacy }) => (await caches.has(current)) && !(await caches.has(legacy)),
    { current: currentCache, legacy: legacyCache },
  );
  assert.equal(await oldWindow.title(), 'Previous release');

  const nextWindow = await context.newPage();
  await nextWindow.goto(`${origin}/?check=online`);
  assert.equal(await nextWindow.title(), 'Fetched online');
  await nextWindow.goto(origin);
  const demoLogin = nextWindow.getByRole('button', { name: '登录演示账户' });
  await demoLogin.waitFor();
  assert.equal(
    await nextWindow.evaluate(() => localStorage.getItem('workbench-upgrade-check')),
    'keep',
  );
  await context.setOffline(true);
  await nextWindow.reload();
  await demoLogin.waitFor();
  console.log(
    `PASS ${useWebKit ? 'WebKit' : 'Chromium'}: active old window, worker takeover, online entry, offline fallback`,
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => previewServer.httpServer.close(resolve));
}
