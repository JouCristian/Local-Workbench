// Actual React app in an isolated Edge context. In-memory adapters are test-only;
// this script cannot access Tauri, the personal database, microphone or paid APIs.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const out = 'artifacts/local-experience';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({
  viewport: { width: 1500, height: 1020 },
  timezoneId: 'Asia/Shanghai',
});
page.setDefaultTimeout(12000);
const errors = [],
  results = [];
page.on('pageerror', (error) => errors.push(error.message));
const pause = () => page.waitForTimeout(900);
try {
  await page.clock.setFixedTime(new Date('2026-11-17T10:04:00+08:00'));
  await page.goto('http://127.0.0.1:1420');
  await page.waitForTimeout(800);
  await page.evaluate(async () => {
    const resources = performance.getEntriesByType('resource').map((r) => r.name);
    const module = (path) =>
      import(resources.find((url) => new URL(url).pathname === path) ?? path);
    const { repository: r } = await module('/src/data/repository.ts');
    const { assistantRepository: a } = await module('/src/data/assistant.ts');
    const { voiceRepository: v } = await module('/src/data/voice.ts');
    const reactModule = await module('/node_modules/.vite/deps/react.js');
    const React = reactModule.default ?? reactModule;
    const domModule = await module('/node_modules/.vite/deps/react-dom_client.js');
    const { createRoot } = domModule.default ?? domModule;
    const { Provider } = await module('/src/state.tsx');
    const { default: App } = await module('/src/App.tsx');
    const base = (title) => ({
      id: crypto.randomUUID(),
      title,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    const data = {
      projects: [],
      stages: [],
      tasks: [],
      events: [],
      schedules: [
        {
          ...base('专注学习'),
          date: '2026-11-17',
          period: 'exact',
          start_time: '10:00',
          end_time: '11:00',
          task_id: null,
          completed_at: null,
          notes: '',
        },
        {
          ...base('整理今天的计划'),
          date: '2026-11-17',
          period: 'morning',
          start_time: null,
          end_time: null,
          task_id: null,
          completed_at: null,
          notes: '',
        },
      ],
    };
    r.load = async () => structuredClone(data);
    r.theme = async () => 'light';
    r.fontScale = async () => 'standard';
    r.preferences = async () => ({ accent: 'blue', layout: { columns: 0.6, rows: 0.72 } });
    const conversation = base('本地体验验收');
    const other = base('另一段对话');
    const rows = Array.from({ length: 8 }, (_, index) => [
      {
        ...base(''),
        conversation_id: conversation.id,
        role: 'user',
        text: `第 ${index + 1} 个问题：帮我整理学习安排`,
        attachments: [],
        proposals: [],
        draft_state: 'none',
      },
      {
        ...base(''),
        conversation_id: conversation.id,
        role: 'assistant',
        text:
          `## 第 ${index + 1} 轮建议\n\n` + '先确认最重要的事情，再为执行预留时间。\n\n'.repeat(8),
        attachments: [],
        proposals: [],
        draft_state: 'none',
      },
    ]).flat();
    const image = {
      id: crypto.randomUUID(),
      name: '历史图片.png',
      kind: 'image',
      content:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKMsAAAAASUVORK5CYII=',
      bytes: 68,
    };
    rows[0].attachments = [image];
    const t = (window.__experience = {
      conversation,
      other,
      rows,
      starts: 0,
      finishes: 0,
      cancels: 0,
      chats: 0,
      created: [],
      resolve: null,
    });
    a.configured = async () => true;
    a.conversations = async () => [conversation, other, ...t.created];
    a.messages = async (id) => (id === conversation.id ? structuredClone(rows) : []);
    a.activity = async () => ({ ops: [], views: [], trace: [] });
    a.create = async (c) => t.created.push(c);
    a.save = async () => {};
    a.rename = async () => {};
    a.chat = async (_request, delta) => {
      t.chats++;
      delta('已收到。');
      return {
        answer: '已收到。',
        proposals: [],
        intent: 'chat',
        draft_action: 'none',
        target_id: null,
        expected_revision: null,
        draft_error: '',
      };
    };
    a.clipboardFiles = async () => ['fixture/复制的笔记.txt'];
    a.readAttachment = async () => ({
      id: crypto.randomUUID(),
      name: '复制的笔记.txt',
      kind: 'text',
      content: '来自资源管理器的文件',
      bytes: 30,
    });
    a.readBrowserAttachment = async (file) => {
      if (!/\.(png|txt|md|json|csv)$/i.test(file.name))
        throw Error('暂不支持这类文件，请转换为文本或图片');
      if (file.size > 5 * 1024 * 1024) throw Error('请选择 5 MB 以内的文件');
      const content = file.type.startsWith('image/') ? image.content : await file.text();
      return {
        id: crypto.randomUUID(),
        name: file.name,
        kind: file.type.startsWith('image/') ? 'image' : 'text',
        content,
        bytes: file.size,
      };
    };
    v.start = async (_id, events) => {
      t.starts++;
      events({ type: 'level', level: 0.2, elapsed_ms: 1500 });
    };
    v.finish = async () => {
      t.finishes++;
      return new Promise((resolve) => (t.resolve = resolve));
    };
    v.cancel = async () => {
      t.cancels++;
    };
    const old = document.getElementById('root');
    old.id = 'original-root';
    old.style.display = 'none';
    const root = document.createElement('div');
    root.id = 'root';
    document.body.append(root);
    createRoot(root).render(React.createElement(Provider, null, React.createElement(App)));
  });
  const app = page.locator('#root');
  const nav = (name) => app.getByRole('navigation').getByRole('button', { name, exact: true });
  const input = () =>
    app
      .locator('[data-view="assistant-chat"][data-present="true"]')
      .getByRole('textbox', { name: '给 AI 助手的消息' });
  const metrics = () =>
    app.locator('.dashboard-agenda-scroll').evaluate((el) => ({
      error:
        el.querySelector('.now-line i').getBoundingClientRect().top +
        0.5 -
        el.getBoundingClientRect().top -
        el.clientHeight / 2,
      top: el.scrollTop,
    }));
  await app.locator('.dashboard-page').waitFor();
  await pause();
  assert(Math.abs((await metrics()).error) < 3, 'Now line is not centered');
  await app.locator('.dashboard-agenda-scroll').evaluate((el) => {
    el.dispatchEvent(new WheelEvent('wheel'));
    el.scrollTop -= 150;
  });
  const manual = (await metrics()).top;
  await page.clock.setFixedTime(new Date('2026-11-17T10:06:00+08:00'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await pause();
  assert(Math.abs((await metrics()).top - manual) < 2, 'Clock stole manual scroll');
  for (const time of ['00:02', '23:58', '10:04']) {
    await nav('任务与项目').click();
    await pause();
    await page.clock.setFixedTime(new Date(`2026-11-17T${time}:00+08:00`));
    await nav('总览').click();
    await pause();
    const measured = await metrics();
    assert(Math.abs(measured.error) < 3, `Center failed at ${time}: ${JSON.stringify(measured)}`);
  }
  results.push(
    'Now line centered on entry, including midnight/end of day; manual scroll survived clock refresh',
  );
  await app.locator('.dashboard-agenda-scroll').evaluate((el) => {
    el.dispatchEvent(new WheelEvent('wheel'));
    el.scrollTop = 0;
  });
  await nav('任务与项目').click();
  await page.waitForTimeout(120);
  await nav('总览').click();
  await pause();
  assert(Math.abs((await metrics()).error) < 3, 'Rapid return did not recenter retained dashboard');
  await page.screenshot({ path: `${out}/overview.png` });
  await page.keyboard.press('Control+Shift+Space');
  assert.equal(
    await page.evaluate(() => window.__experience.starts),
    0,
    'Voice shortcut active outside assistant',
  );
  await nav('工作台助手').click();
  await pause();
  const id = await page.evaluate(() => window.__experience.conversation.id);
  await app.locator(`[data-conversation-id="${id}"] > button:first-child`).click();
  await pause();
  const rail = app.getByRole('navigation', { name: '当前对话导航' });
  assert.equal(await rail.getByRole('button').count(), 8);
  const composerBefore = await input().boundingBox();
  await rail.getByRole('button').first().hover();
  await page.getByRole('tooltip').waitFor();
  await pause();
  await page.screenshot({ path: `${out}/assistant-navigation.png` });
  await rail.getByRole('button').first().click();
  await pause();
  const position = await app.locator('.assistant-chat-scroll').evaluate((el) => {
    const m = el.querySelector('.assistant-message-user');
    return m.getBoundingClientRect().top - el.getBoundingClientRect().top;
  });
  assert(position >= 0 && position <= 18, `Navigation missed message: ${position}`);
  assert.deepEqual(
    await input().boundingBox(),
    composerBefore,
    'Composer participated in message navigation',
  );
  results.push(
    'Line Sidebar hover preview and navigation locate real turns without moving composer',
  );
  const historyPreview = app.getByRole('button', { name: '预览附件 历史图片.png', exact: true });
  await historyPreview.click();
  await page.getByRole('dialog', { name: '历史图片.png', exact: true }).waitFor();
  await page.keyboard.press('Control+Shift+Space');
  assert.equal(
    await page.evaluate(() => window.__experience.starts),
    0,
    'Voice started inside preview',
  );
  await page.keyboard.press('Escape');
  await pause();
  const paste = async (entries) =>
    input().evaluate((el, entries) => {
      const transfer = new DataTransfer();
      for (const entry of entries)
        transfer.items.add(new File([entry.content], entry.name, { type: entry.type }));
      el.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }),
      );
    }, entries);
  await input().fill('保留手动输入');
  await paste([
    {
      name: '计划.md',
      type: 'text/markdown',
      content: '# 学习计划\n<script>window.pwned=true</script>\n明天下午复习',
    },
    { name: '粘贴截图.png', type: 'image/png', content: 'fixture' },
  ]);
  await app.getByRole('button', { name: '预览附件 计划.md', exact: true }).waitFor();
  assert.equal(await input().inputValue(), '保留手动输入');
  await page.evaluate(() => {
    window.__previewFrames = [];
    const begin = performance.now();
    const sample = () => {
      window.__previewFrames.push({
        width: document.documentElement.clientWidth,
        x: document.querySelector('#root .assistant-composer-area').getBoundingClientRect().x,
      });
      if (performance.now() - begin < 1800) requestAnimationFrame(sample);
    };
    sample();
  });
  await app.getByRole('button', { name: '预览附件 计划.md', exact: true }).click();
  await pause();
  const dialog = page.getByRole('dialog', { name: '计划.md', exact: true });
  assert.match(await dialog.innerText(), /明天下午复习/);
  assert.equal(await page.evaluate(() => window.pwned), undefined, 'File HTML executed');
  await page.screenshot({ path: `${out}/file-preview.png` });
  await dialog.getByRole('button', { name: '关闭预览', exact: true }).click();
  await pause();
  const previewFrames = await page.evaluate(() => window.__previewFrames);
  assert(
    previewFrames.every(
      (frame) =>
        frame.width === previewFrames[0].width && Math.abs(frame.x - previewFrames[0].x) < 1,
    ),
    'Preview caused scrollbar/layout flashing',
  );
  await app.getByRole('button', { name: '预览附件 粘贴截图.png', exact: true }).click();
  await pause();
  assert(
    await page
      .getByRole('dialog', { name: '粘贴截图.png', exact: true })
      .locator('img')
      .evaluate((img) => img.complete && img.naturalWidth > 0),
  );
  await page.keyboard.press('Escape');
  await pause();
  await paste([{ name: 'unsupported.pdf', type: 'application/pdf', content: '%PDF' }]);
  await app.getByRole('alert').filter({ hasText: '暂不支持' }).waitFor();
  assert.equal(await app.locator('.assistant-attachments > div').count(), 2);
  await input().evaluate((el) =>
    el.dispatchEvent(
      new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: new DataTransfer(),
      }),
    ),
  );
  await app.getByRole('button', { name: '预览附件 复制的笔记.txt', exact: true }).waitFor();
  await paste([
    { name: 'a.txt', type: 'text/plain', content: 'a' },
    { name: 'b.txt', type: 'text/plain', content: 'b' },
  ]);
  await app.getByRole('alert').filter({ hasText: '最多添加 4' }).waitFor();
  assert.equal(await app.locator('.assistant-attachments > div').count(), 3);
  await input().evaluate((el) =>
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'v',
        code: 'KeyV',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await page.waitForTimeout(150);
  assert.equal(
    await app.locator('.assistant-attachments > div').count(),
    4,
    'Explorer paste without a WebView paste event failed',
  );
  await app.getByRole('button', { name: '移除附件 复制的笔记.txt', exact: true }).last().click();
  results.push(
    'Pasted files/images and Explorer-file adapter; local history/text/image previews; limits preserve input and existing attachments',
  );
  await input().focus();
  await page.keyboard.press('Control+Shift+Space');
  await app.getByRole('button', { name: '停止录音并识别', exact: true }).waitFor();
  await page.keyboard.press('Enter');
  await app.getByRole('button', { name: '正在识别语音', exact: true }).waitFor();
  await page.keyboard.press('Enter');
  assert.equal(
    await page.evaluate(() => window.__experience.chats),
    0,
    'Recognition Enter submitted message',
  );
  await page.evaluate(() => window.__experience.resolve({ text: '语音回填', duration_ms: 1500 }));
  await app.getByRole('button', { name: '开始语音输入', exact: true }).waitFor();
  assert.match(await input().inputValue(), /语音回填/);
  await page.keyboard.press('Control+Shift+Space');
  await app.getByRole('button', { name: '停止录音并识别', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await app.getByRole('button', { name: '开始语音输入', exact: true }).waitFor();
  const starts = await page.evaluate(() => window.__experience.starts);
  await app.getByRole('button', { name: 'API 与隐私设置', exact: true }).click();
  await pause();
  await page.keyboard.press('Control+Shift+Space');
  assert.equal(await page.evaluate(() => window.__experience.starts), starts);
  results.push(
    'Voice shortcut confined to chat; Enter recognizes without sending; Escape cancels; settings/preview block recording',
  );
  await app.getByRole('button', { name: '回到对话', exact: true }).click();
  await pause();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await rail.getByRole('button').last().click();
  await page.waitForTimeout(100);
  await app.getByRole('button', { name: '收起助手侧栏', exact: true }).click();
  await app.getByRole('button', { name: '收起侧边栏', exact: true }).click();
  await pause();
  const wide = await app.locator('.assistant-composer-area').boundingBox();
  assert(wide.width <= 1001, 'Composer maximum width exceeded');
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await page.screenshot({ path: `${out}/assistant-dark.png` });
  for (const width of [1100, 760, 480, 320]) {
    await page.setViewportSize({ width, height: 850 });
    await pause();
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `Viewport overflow at ${width}`,
    );
    const box = await input().boundingBox();
    assert(box.width > 100, `Composer unusable at ${width}`);
    const toolbar = await app.locator('.assistant-toolbar-actions').boundingBox();
    assert(
      toolbar.x >= 0 && toolbar.x + toolbar.width <= width + 1,
      `Toolbar overflow at ${width}`,
    );
    await page.keyboard.press('Control+Shift+Space');
    await app.getByRole('button', { name: '停止录音并识别', exact: true }).waitFor();
    await page.waitForTimeout(380);
    const expanded = await app.locator('.assistant-toolbar-actions').boundingBox();
    const modelBox = await app.locator('.assistant-model').boundingBox();
    assert(modelBox.width >= 31, `Model selector collapsed at ${width}`);
    assert(
      expanded.x >= box.x - 10 && expanded.x + expanded.width <= width + 1,
      `Expanded voice toolbar overflow at ${width}`,
    );
    if (width === 320) await page.screenshot({ path: `${out}/narrow-recording.png` });
    await page.keyboard.press('Escape');
  }
  results.push('Reduced motion, dark theme, sidebar width cap and 320–1500px layouts');
  assert.deepEqual(errors, []);
  await writeFile(`${out}/results.json`, JSON.stringify({ results, errors }, null, 2));
  results.forEach((result) => console.log('PASS ' + result));
} catch (error) {
  await page.screenshot({ path: `${out}/failure.png` });
  throw error;
} finally {
  await browser.close();
}
