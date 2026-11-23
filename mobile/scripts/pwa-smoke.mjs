import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, devices, webkit } from 'playwright';

const useWebKit = process.argv.includes('--webkit');
const server = await preview({ preview: { host: '127.0.0.1', port: 4179 } });
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
let browser;

try {
  browser = useWebKit ? await webkit.launch() : await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext({
    ...devices[useWebKit ? 'iPhone 14' : 'Pixel 7'],
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const tab = (name) =>
    page.getByRole('navigation', { name: '主要导航' }).getByRole('link', { name, exact: true });
  const heading = (name) => page.getByRole('heading', { name, exact: true, level: 1 });
  await page.goto(origin);
  await heading('工作台').waitFor();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  assert(await page.evaluate(async () => (await caches.match('/'))?.redirected === false));

  const manifest = await (await context.request.get(`${origin}/manifest.webmanifest`)).json();
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(
    await page.locator('meta[name="apple-mobile-web-app-capable"]').getAttribute('content'),
    'yes',
  );
  const touchIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
  const icons = [
    { src: touchIcon, width: 180 },
    ...manifest.icons.map(({ src, sizes }) => ({ src, width: Number(sizes.split('x')[0]) })),
  ];
  for (const { src, width } of icons) {
    const response = await context.request.get(new URL(src, origin).href);
    assert(response.ok());
    const png = await response.body();
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), width);
  }
  assert(await page.locator('link[rel="apple-touch-startup-image"]').count());

  await page.getByRole('link', { name: '安装到主屏幕', exact: true }).tap();
  await heading('安装到主屏幕').waitFor();
  await page.getByRole('link', { name: '返回', exact: true }).tap();
  const todayLink = page.locator('.week-day[aria-current="date"]');
  const today = await todayLink.getAttribute('href');
  await todayLink.tap();
  await heading('日程').waitFor();
  await page.getByRole('link', { name: '下一周', exact: true }).tap();
  assert.notEqual(new URL(page.url()).hash, today);
  await page.getByRole('link', { name: '今天', exact: true }).tap();
  assert.equal(new URL(page.url()).hash, today);
  await tab('AI 助手').tap();
  await heading('AI 助手').waitFor();
  await tab('我的').tap();
  await heading('我的').waitFor();
  await page.getByRole('link', { name: '设置', exact: true }).tap();
  await heading('设置').waitFor();
  assert(await page.getByText('已就绪', { exact: true }).isVisible());
  await page.goBack();
  await heading('我的').waitFor();

  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    for (const name of ['工作台', '日程', 'AI 助手', '我的']) {
      await tab(name).tap();
      await heading(name).waitFor();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const bounds = await tab(name).boundingBox();
      assert(bounds.width >= 44 && bounds.height >= 44);
      assert(bounds.y + bounds.height <= height);
    }
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await tab('工作台').tap();
  await heading('工作台').waitFor();
  assert.equal(
    await page.locator('main').evaluate((el) => getComputedStyle(el).animationName),
    'none',
  );

  await context.setOffline(true);
  await page.reload();
  await heading('工作台').waitFor();
  await tab('日程').tap();
  await heading('日程').waitFor();
  const newPage = await context.newPage();
  await newPage.addInitScript(() =>
    Object.defineProperty(navigator, 'standalone', { value: true }),
  );
  await newPage.goto(`${origin}/#/me/settings`);
  await newPage.getByRole('heading', { name: '设置', exact: true }).waitFor();
  assert(await newPage.getByText('独立 WebApp', { exact: true }).isVisible());
  assert.deepEqual(errors, []);
  console.log(
    `PASS ${useWebKit ? 'WebKit / iPhone emulation' : 'Chromium / Android emulation'}: navigation, safe viewport, install assets, reduced motion, offline reload and offline launch`,
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
