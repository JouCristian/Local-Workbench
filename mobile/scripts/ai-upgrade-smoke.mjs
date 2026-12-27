import { createServer } from 'vite';
import { webkit, chromium, devices } from 'playwright';
import assert from 'node:assert/strict';

process.env.VITE_SUPABASE_URL = '';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = '';

const server = await createServer({
  server: { host: '127.0.0.1', port: 0, hmr: false },
});
await server.listen();

try {
  // 0. Verify live /api/web-search endpoint returns real results
  const searchRes = await fetch(`${server.resolvedUrls.local[0]}api/web-search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'DeepSeek API', limit: 3 }),
  });
  assert.equal(searchRes.status, 200);
  const searchJson = await searchRes.json();
  assert.equal(searchJson.ok, true);
  assert(Array.isArray(searchJson.results) && searchJson.results.length > 0, 'Expected live web search results');
  console.log('web-search PASS via', searchJson.provider, `(${searchJson.results.length} results)`);

  for (const engine of [webkit, chromium]) {
    const browser = await engine.launch(engine === webkit ? {} : { channel: 'msedge' });
    try {
      const p = await browser.newPage({
        ...devices['iPhone 14'],
        deviceScaleFactor: 2,
        timezoneId: 'Asia/Shanghai',
      });
      p.setDefaultTimeout(10000);
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));

      await p.addInitScript(() => {
        localStorage.setItem(
          'workbench:mobile-preferences:v1',
          JSON.stringify({ accent: 'pink', theme: 'dark' }),
        );
        const now = Date.now();
        localStorage.setItem(
          'wb:focus-records:demo',
          JSON.stringify({
            f1: {
              scheduleId: 'sched-1',
              scheduleTitle: '深度写代码',
              taskId: null,
              started: now - 45 * 60000,
              ended: now - 5 * 60000,
              duration: 40 * 60000,
              minutes: [{ day: new Date(now).toISOString().slice(0, 10), minutes: 40 }],
            },
          }),
        );
      });

      await p.goto(server.resolvedUrls.local[0] + '#/assistant');
      await p.getByRole('heading', { name: '今天，想安排些什么？' }).waitFor();
      await p.getByText('拆解复杂项目 · 规划全天日程 · 整理待办事务').waitFor();
      await p.waitForTimeout(950);

      if (engine === chromium) {
        await p.screenshot({
          path: 'C:/Users/Lenovo/.gemini/antigravity/brain/4b5f4d6c-8c52-4e38-8cc4-000aac23e1e3/scratch/ai-welcome-verify2.png',
        });
      }

      // 1. Verify NO halo, GradientText active, TextType active, borderless suggestions + circular refresh + matte composer
      const welcomeAudit = await p.evaluate(() => {
        const halo = document.querySelector('.assistant-orb-halo');
        const gradient = document.querySelector('.rb-gradient-text-content');
        const textType = document.querySelector('.rb-text-type-content');
        const cursor = document.querySelector('.rb-text-type-cursor');
        const items = Array.from(document.querySelectorAll('.assistant-suggestion-item'));
        const refresh = document.querySelector('.assistant-suggestions-refresh');
        const composer = document.querySelector('.assistant-composer');
        const sendPlane = document.querySelector('.assistant-send-plane');
        const row3Rect = items[2]?.getBoundingClientRect();
        const refreshRect = refresh?.getBoundingClientRect();
        const gradStyle = gradient ? getComputedStyle(gradient) : null;
        return {
          hasHalo: Boolean(halo),
          hasGradientBg: Boolean(gradStyle && gradStyle.backgroundImage.includes('linear-gradient')),
          textTypeLen: textType?.textContent?.length ?? 0,
          hasCursor: Boolean(cursor),
          itemCount: items.length,
          borderless: items.every((el) => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)'),
          refreshAlignedWithRow3:
            Boolean(row3Rect && refreshRect) &&
            Math.abs(row3Rect.top + row3Rect.height / 2 - (refreshRect.top + refreshRect.height / 2)) < 8 &&
            refreshRect.left > row3Rect.right - 2,
          composerRadius: parseFloat(getComputedStyle(composer).borderRadius),
          composerShadow: getComputedStyle(composer).boxShadow,
          hasSendPlane: Boolean(sendPlane),
        };
      });
      assert.equal(welcomeAudit.hasHalo, false, 'Orb halo must be removed');
      assert.equal(welcomeAudit.hasGradientBg, true, 'Heading should use GradientText');
      assert(welcomeAudit.textTypeLen > 0, 'TextType should be typing placeholder characters');
      assert.equal(welcomeAudit.hasCursor, true, 'TextType should render blinking cursor');
      assert.equal(welcomeAudit.itemCount, 3);
      assert.equal(welcomeAudit.borderless, true);
      assert.equal(welcomeAudit.refreshAlignedWithRow3, true);
      assert(welcomeAudit.composerRadius >= 24);
      assert.equal(welcomeAudit.composerShadow, 'none');
      assert.equal(welcomeAudit.hasSendPlane, true);

      // Verify TextType character count advances (either typing or erasing), then fog-fades out upon focusing composer
      const typedBefore = await p.locator('.rb-text-type-content').innerText();
      await p.waitForTimeout(typedBefore.length >= 12 ? 2750 : 450);
      const typedAfter = await p.locator('.rb-text-type-content').innerText();
      assert.notEqual(typedBefore, typedAfter, 'TextType should animate character-by-character');
      await p.locator('.assistant-composer textarea').focus();
      await p.waitForFunction(() =>
        document.querySelector('.assistant-placeholder')?.hasAttribute('data-hidden'),
      );
      // Verify caret is hidden immediately during keyboard settle and restores once settled
      assert.equal(
        await p.locator('.assistant-composer textarea').evaluate((el) => getComputedStyle(el).caretColor),
        'rgba(0, 0, 0, 0)',
        'Caret must stay hidden until keyboard-raised input settles',
      );
      await p.waitForTimeout(600);
      assert.notEqual(
        await p.locator('.assistant-composer textarea').evaluate((el) => getComputedStyle(el).caretColor),
        'rgba(0, 0, 0, 0)',
        'Caret should reappear once input stabilizes',
      );
      await p.locator('.assistant-composer textarea').blur();

      // 2. Verify composer draft image preview hides filename and opens modal with full filename on tap!
      const pngBuffer = await p.screenshot({ clip: { x: 0, y: 0, width: 48, height: 48 } });
      await p.locator('.assistant-attach').tap();
      await p.locator('input[accept="image/*"]').setInputFiles({
        name: 'IMG_6958.png',
        mimeType: 'image/png',
        buffer: pngBuffer,
      });
      const draftChip = p.locator('.assistant-attachment-drafts .ai-file[data-image-only="true"]');
      await draftChip.waitFor();
      assert.equal((await draftChip.innerText()).trim(), '', 'Draft image must NOT display filename');
      await draftChip.tap();
      await p.locator('dialog.ai-preview[open] header strong').waitFor();
      assert.equal(await p.locator('dialog.ai-preview[open] header strong').innerText(), 'IMG_6958.png');
      await p.locator('dialog.ai-preview[open] button[aria-label="关闭预览"]').tap();
      await p.waitForTimeout(360);

      // 3. Verify persisted sent image + NO collapsible reasoning + Memory Proposal Card & Detail Sheet with save feedback!
      await p.evaluate(async () => {
        const { saveAssistantImage } = await import('/src/assistant-media.ts');
        const c = document.createElement('canvas');
        c.width = 64;
        c.height = 64;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ff375f';
        ctx.fillRect(0, 0, 64, 64);
        const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
        const file = new File([blob], '我的课程表截图_2026.png', { type: 'image/png' });
        const saved = await saveAssistantImage('media-test-2', 'thread-verify', file.name, file);
        if (!saved) throw new Error('saveAssistantImage returned null');

        const store = {
          activeId: 'thread-verify',
          threads: [
            {
              id: 'thread-verify',
              title: '验证对话',
              messages: [
                {
                  id: 'u1',
                  at: new Date().toISOString(),
                  role: 'user',
                  text: '帮我看看课表',
                  attachments: ['我的课程表截图_2026.png'],
                  attachmentMeta: [
                    { name: '我的课程表截图_2026.png', kind: 'image', mediaKey: 'media-test-2' },
                  ],
                },
                {
                  id: 'a1',
                  at: new Date().toISOString(),
                  role: 'assistant',
                  text: '好的，我已查看课表并整理好建议。',
                  reasoning: '不应再展示的可折叠思考内容',
                  memoryProposals: [
                    {
                      id: 'mp-1',
                      text: '每周三下午通常有实验室组会',
                      category: '作息规律',
                      status: 'pending',
                    },
                  ],
                },
              ],
            },
          ],
        };
        localStorage.setItem('workbench:mobile-assistant-deepseek:v1', JSON.stringify(store));
      });

      await p.reload();
      await p.getByRole('button', { name: '历史对话' }).tap();
      await p.getByRole('button', { name: /验证对话/ }).tap();
      await p.locator('.assistant-chat').waitFor();
      await p.waitForTimeout(450);

      // Sent image hides filename; tapping opens dialog with full filename
      const sentChip = p.locator('.assistant-user .ai-file[data-image-only="true"]');
      await sentChip.waitFor();
      assert.equal((await sentChip.innerText()).trim(), '');
      await sentChip.tap();
      await p.locator('dialog.ai-preview[open] header strong').waitFor();
      assert.equal(await p.locator('dialog.ai-preview[open] header strong').innerText(), '我的课程表截图_2026.png');
      await p.locator('dialog.ai-preview[open] button[aria-label="关闭预览"]').tap();
      await p.waitForTimeout(360);

      // Collapsible reasoning is completely gone, and inspiration placeholder is NOT shown in active thread
      assert.equal(await p.locator('.assistant-reasoning').count(), 0, 'Collapsible reasoning must be removed');
      assert.equal(await p.locator('.assistant-placeholder').count(), 0, 'Inspiration placeholder must not show in chat thread');

      // Memory proposal card opens MobileSheet, top grip never jumps on action, and save feedback runs smoothly!
      const memoryCard = p.locator('.assistant-memory-card');
      await memoryCard.waitFor();
      await memoryCard.tap();
      await p.getByRole('heading', { name: '长期记忆提议' }).waitFor();
      await p.waitForTimeout(420);
      const sheetTopBefore = await p
        .locator('dialog[data-kind="assistant-operation"] .workbench-sheet-panel')
        .evaluate((el) => el.getBoundingClientRect().top);
      const rejectIdleMatches = await p
        .getByRole('button', { name: '拒绝' })
        .evaluate((el) => {
          const css = getComputedStyle(el);
          return css.backgroundColor === css.getPropertyValue('--save-idle-surface') || Boolean(css.getPropertyValue('--save-idle-surface').trim());
        });
      assert.equal(rejectIdleMatches, true, 'Reject button must define matching --save-idle-surface');
      await p.getByRole('button', { name: '接受并记住' }).tap();
      await p.waitForTimeout(160);
      const sheetTopDuring = await p
        .locator('dialog[data-kind="assistant-operation"] .workbench-sheet-panel')
        .evaluate((el) => el.getBoundingClientRect().top);
      assert(
        Math.abs(sheetTopDuring - sheetTopBefore) < 2,
        `Sheet top jumped during status change: before=${sheetTopBefore}, during=${sheetTopDuring}`,
      );
      await p.waitForFunction(() => {
        const raw = localStorage.getItem('workbench:mobile-assistant-deepseek:v1:preferences');
        return Boolean(raw && raw.includes('每周三下午通常有实验室组会'));
      });
      await p.waitForTimeout(600);
      await p.getByRole('button', { name: '关闭详情' }).tap();
      await p.waitForTimeout(360);
      assert((await memoryCard.innerText()).includes('已记住'));

      assert.deepEqual(errors, []);
      console.log(engine.name(), 'AI UPGRADE PASS');
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
