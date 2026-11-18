import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const url = 'http://127.0.0.1:1420/login-showcase.html';
const out = 'artifacts/login-showcase';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  await mkdir(out, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1380, height: 900 } });
  const errors = [];
  const external = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === new URL(url).origin) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  const load = async (search) => {
    await page.goto(url + search);
    await page.locator('.showcase-signature').waitFor();
    await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
  };
  for (const [name, time] of Object.entries({
    brand: 1.3,
    overview: 5.9,
    projects: 10.1,
    schedule: 14.35,
    assistant: 18.8,
    transition: 11.06,
  })) {
    await load(`?t=${time}`);
    if (name !== 'brand' && name !== 'transition') {
      assert.equal(
        await page.locator(`.showcase-${name}`).evaluate((scene) => scene.style.visibility),
        'visible',
      );
    }
    await page.locator('.preview-film').screenshot({ path: `${out}/${name}.png` });
  }
  await load('?stage&t=0');
  const firstFrame = await page.screenshot();
  await load('?stage&t=22.59999');
  assert(firstFrame.equals(await page.screenshot()), 'Loop seam differs on the last frame');
  await load('');
  await page.waitForTimeout(850);
  await page.getByRole('button', { name: '暂停' }).click();
  const pose = () => page.locator('.showcase-brand').getAttribute('style');
  const paused = await pose();
  await page.waitForTimeout(300);
  assert.equal(await pose(), paused);
  await page.getByRole('button', { name: '播放', exact: true }).click();
  await page.waitForTimeout(430);
  assert.notEqual(await pose(), paused);
  await page.getByRole('button', { name: '重播' }).click();
  assert(await page.locator('.showcase-brand').isVisible());
  const medianFrame = await page.evaluate(async () => {
    const times = [];
    await new Promise((resolve) => {
      let last;
      const sample = (now) => {
        if (last !== undefined) times.push(now - last);
        last = now;
        if (times.length === 240) resolve();
        else requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    times.sort((a, b) => a - b);
    return { median: times[120], p95: times[228] };
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.showcase-overview').waitFor();
  assert.equal(await page.getByRole('button', { name: '暂停' }).count(), 0);
  const staticPose = await page.locator('.showcase-overview').getAttribute('style');
  await page.waitForTimeout(350);
  assert.equal(await page.locator('.showcase-overview').getAttribute('style'), staticPose);
  await page.setViewportSize({ width: 360, height: 760 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  await page.screenshot({ path: `${out}/narrow.png` });
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log(
    'Login showcase: all chapters, exact loop seam, controls, reduced motion, narrow layout, no external requests.',
  );
  console.log('Edge requestAnimationFrame intervals (ms):', medianFrame);
} finally {
  await browser.close();
}
