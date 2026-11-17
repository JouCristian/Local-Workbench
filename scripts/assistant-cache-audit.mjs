// Requires the isolated local-experience fixture; never opens a real microphone.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

export async function auditAssistantCache(page, { out }) {
  assert(await page.evaluate(() => !!window.__experience), 'Cache audit requires mock adapters');
  await mkdir(out, { recursive: true });
  await page.setViewportSize({ width: 1500, height: 1020 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const nav = (name) => page.locator('.sidebar nav').getByRole('button', { name, exact: true });
  const rest = () => page.waitForTimeout(750);
  await page.evaluate(() => {
    const message = window.__experience.rows.find((row) => row.role === 'assistant');
    message.draft_state = 'pending';
    message.proposals = [
      {
        type: 'task',
        key: 'cache-review',
        title: '缓存回调验收',
        notes: '',
        priority: 'medium',
        due_date: null,
        due_time: null,
        project_id: null,
        stage_id: null,
        inferred: '',
      },
    ];
  });
  await nav('工作台助手').click();
  await rest();
  const expand = page.getByRole('button', { name: '展开助手侧栏', exact: true });
  if (await expand.count()) {
    await expand.click();
    await rest();
  }
  const other = await page.evaluate(() => window.__experience.other.id);
  await page.locator(`[data-conversation-id="${other}"] > button:first-child`).click();
  await rest();
  const id = await page.evaluate(() => window.__experience.conversation.id);
  await page.locator(`[data-conversation-id="${id}"] > button:first-child`).click();
  await rest();
  const input = page.getByRole('textbox', { name: '给 AI 助手的消息', exact: true });
  await input.fill('缓存验收：尚未发送的草稿');
  const baseline = await page.evaluate(() => {
    const layout = document.querySelector('.assistant-layout');
    const scroll = document.querySelector(
      '.assistant-thread-switch > [data-present="true"] .assistant-chat-scroll',
    );
    scroll.scrollTop = 237;
    scroll.dispatchEvent(new Event('scroll', { bubbles: true }));
    window.__cacheIdentity = {
      layout,
      scroll,
      message: scroll.querySelector('.assistant-message'),
      top: scroll.scrollTop,
    };
    window.__cacheDraws = 0;
    const originals = [];
    for (const constructor of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
      if (!constructor) continue;
      const proto = constructor.prototype,
        original = proto.drawArrays;
      originals.push([proto, original]);
      proto.drawArrays = function (...args) {
        window.__cacheDraws++;
        return original.apply(this, args);
      };
    }
    window.__restoreDraws = () =>
      originals.forEach(([proto, original]) => (proto.drawArrays = original));
    return { top: scroll.scrollTop, starts: window.__experience.starts };
  });
  try {
    await nav('日程').click();
    await rest();
    assert(
      await page.evaluate(() => {
        const { layout, message } = window.__cacheIdentity;
        return (
          layout === document.querySelector('[data-assistant-cache="parked"] .assistant-layout') &&
          !layout.getClientRects().length &&
          layout.contains(message)
        );
      }),
      'Assistant was rebuilt instead of parked',
    );
    const draws = await page.evaluate(() => window.__cacheDraws);
    await page.waitForTimeout(180);
    assert.equal(await page.evaluate(() => window.__cacheDraws), draws, 'Hidden orb kept drawing');
    await page.keyboard.press('Control+Shift+Space');
    assert.equal(
      await page.evaluate(() => window.__experience.starts),
      baseline.starts,
      'Parked voice shortcut remained active',
    );
    await nav('工作台助手').evaluate((el) => el.click());
    await page.waitForTimeout(100);
    const entryDraws = await page.evaluate(() => window.__cacheDraws);
    // Reattachment paints one static resized frame; the animation loop stays paused.
    assert(entryDraws <= draws + 1, 'Orb animation loop ran during route entry');
    await page.waitForTimeout(100);
    assert.equal(
      await page.evaluate(() => window.__cacheDraws),
      entryDraws,
      'Orb did not stay paused during entry',
    );
    await rest();
    assert(
      await page.evaluate(() => {
        const { layout, scroll, message } = window.__cacheIdentity;
        return (
          layout === document.querySelector('.assistant-layout') &&
          scroll === document.querySelector('.assistant-chat-scroll') &&
          message === scroll.querySelector('.assistant-message') &&
          scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 3
        );
      }),
      'Warm return lost DOM identity or failed to open the latest message',
    );
    assert.equal(await input.inputValue(), '缓存验收：尚未发送的草稿');
    assert(
      await page.evaluate((count) => window.__cacheDraws > count, entryDraws),
      'Orb failed to resume',
    );
    for (const delay of [40, 180]) {
      await nav('日程').evaluate((el) => el.click());
      await page.waitForTimeout(delay);
      await nav('工作台助手').evaluate((el) => el.click());
      await rest();
      assert.equal(
        await page.locator('.assistant-layout').count(),
        1,
        'Cache duplicated assistant',
      );
      assert(
        await page.evaluate(
          () => document.querySelector('.assistant-layout') === window.__cacheIdentity.layout,
        ),
        'Fast reversal replaced cached DOM',
      );
    }
    const canvases = await page.locator('.assistant-visual-host canvas').count();
    assert.equal(canvases, 1, 'Cache duplicated the WebGL canvas');
    // A cached form must use current permissions even when the message body
    // skipped rendering for a composer-only state change.
    await page.evaluate(async () => {
      const url = performance
        .getEntriesByType('resource')
        .map((item) => item.name)
        .find((url) => new URL(url).pathname === '/src/data/assistant.ts');
      const { assistantRepository: api } = await import(url ?? '/src/data/assistant.ts');
      const original = api.chat;
      window.__restoreCacheChat = () => (api.chat = original);
      api.chat = async (request, ...args) => {
        window.__cacheRequest = { readLocal: request.context.read_local, model: request.model };
        return original(request, ...args);
      };
    });
    const permission = page.getByRole('checkbox', { name: '读取本地工作台数据', exact: true });
    if ((await permission.getAttribute('aria-checked')) === 'true') await permission.click();
    await page.getByRole('button', { name: '让助手检查这组草稿', exact: true }).click();
    await page.waitForFunction(() => window.__cacheRequest);
    assert.equal(
      await page.evaluate(() => window.__cacheRequest.readLocal),
      false,
      'Cached form used stale permission',
    );
    await page.getByRole('button', { name: '停止生成', exact: true }).waitFor({ state: 'hidden' });
    await permission.click();
    await page.screenshot({ path: `${out}/assistant-cache.png` });
    await writeFile(
      `${out}/cache.json`,
      JSON.stringify({
        readingTop: baseline.top,
        returnedToLatest: true,
        singleCanvas: canvases === 1,
        domRetained: true,
        pausedWhileHiddenAndMoving: true,
        fastReversal: true,
      }),
    );
    return 'One cached workspace/canvas, retained draft, latest-message return, paused drawing/shortcuts, fast return and fresh form callbacks';
  } finally {
    await page.evaluate(() => window.__restoreDraws?.());
    await page.evaluate(() => window.__restoreCacheChat?.());
    await input.fill('');
  }
}
