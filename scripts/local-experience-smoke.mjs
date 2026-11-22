// Actual React app in an isolated Edge context. In-memory adapters are test-only;
// this script cannot access Tauri, the personal database, microphone or paid APIs.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { auditRouteTransitions } from './route-transition-audit.mjs';
import { auditTaskFooter } from './task-footer-audit.mjs';
import { auditContentTransitions } from './content-transition-audit.mjs';
import { auditAssistantCache } from './assistant-cache-audit.mjs';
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
page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
const pause = () => page.waitForTimeout(900);
try {
  const entry = await readFile('src/main.tsx', 'utf8');
  const styles = [...entry.matchAll(/import '(.+\.css)'/g)]
    .map((match) => `import '/src/${match[1].slice(2)}';`)
    .join('\n');
  await page.route(/\/src\/main\.tsx(?:\?.*)?$/, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: styles + "\nimport '/src/App.tsx';",
    }),
  );
  await page.clock.setFixedTime(new Date('2026-11-17T10:04:00+08:00'));
  await page.goto('http://127.0.0.1:1420');
  await page.waitForTimeout(800);
  await page.evaluate(async () => {
    window.__TAURI_INTERNALS__ = {
      invoke: async (command) => {
        if (command === 'plugin:app|version') return '0.1.0';
        throw Error(`Unexpected native call in isolated UI test: ${command}`);
      },
    };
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
    // Resolve App's exact HMR import: an older Context instance is not its Provider.
    const appSource = await (await fetch('/src/App.tsx')).text();
    const stateURL = appSource.match(/from\s+["']([^"']*\/state\.tsx[^"']*)["']/)?.[1];
    if (!stateURL) throw Error('Cannot resolve actual Provider module');
    const { Provider } = await import(stateURL);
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
    const linkedTask = {
      ...base('关联任务保留'),
      notes: '',
      status: 'todo',
      priority: 'medium',
      project_id: null,
      stage_id: null,
      due_date: null,
      due_time: null,
      archived_at: null,
    };
    data.tasks.push(
      linkedTask,
      { ...linkedTask, ...base('今日已计划的截止事项'), due_date: '2026-11-17', due_time: '12:00' },
      { ...linkedTask, ...base('今日待安排的截止事项'), due_date: '2026-11-17' },
      { ...linkedTask, ...base('明日截止事项'), due_date: '2026-11-18' },
    );
    const project = { ...base('日程验收项目'), notes: '', archived_at: null };
    const stage = {
      ...base('准备阶段'),
      project_id: project.id,
      start_date: '2026-11-16',
      end_date: '2026-11-20',
    };
    data.projects.push(project);
    data.stages.push(stage);
    data.tasks[1].project_id = project.id;
    data.tasks[1].stage_id = stage.id;
    data.schedules[0].task_id = data.tasks[1].id;
    const previousPlan = {
      ...data.schedules[0],
      ...base('已完成的前期安排'),
      date: '2026-11-16',
      completed_at: '2026-11-16T02:00:00.000Z',
    };
    data.schedules.push(
      previousPlan,
      { ...previousPlan, ...base('旧数据中的重复安排') },
      {
        ...data.schedules[0],
        ...base('截止日不同的安排'),
        date: '2026-11-19',
        task_id: data.tasks[3].id,
      },
      {
        ...base('已经结束的学习'),
        date: '2026-11-17',
        period: 'exact',
        start_time: '08:00',
        end_time: '09:00',
        task_id: linkedTask.id,
        completed_at: null,
        notes: '',
      },
      {
        ...base('昨晚整理'),
        date: '2026-11-16',
        period: 'evening',
        start_time: null,
        end_time: null,
        task_id: null,
        completed_at: null,
        notes: '',
      },
    );
    r.load = async () => structuredClone(data);
    r.directory = async () => '/mock/local-workbench';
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
      data,
      completions: [],
    });
    r.save = async (table, record) => {
      data[table] = data[table].map((item) => (item.id === record.id ? record : item));
    };
    r.setScheduleCompletion = async (schedule, completed, completeTask) => {
      t.completions.push({ id: schedule.id, completeTask });
      data.schedules = data.schedules.map((item) =>
        item.id === schedule.id
          ? {
              ...item,
              completed_at: completed ? new Date().toISOString() : null,
              updated_at: new Date().toISOString(),
            }
          : item,
      );
    };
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
    if (old.childElementCount) throw Error('Unexpected app mounted before isolated fixtures');
    old.id = 'original-root';
    old.style.display = 'none';
    const root = document.createElement('div');
    root.id = 'root';
    document.body.append(root);
    t.measuredSwitchLayouts = [];
    const observe = ResizeObserver.prototype.observe;
    ResizeObserver.prototype.observe = function (target, options) {
      if (target.matches('.view-switch-pane'))
        t.measuredSwitchLayouts.push(target.parentElement.dataset.layout);
      return observe.call(this, target, options);
    };
    createRoot(root).render(React.createElement(Provider, null, React.createElement(App, {
      profile: { uid: 'fixture', username: '工作台体验账户', display_name: '工作台体验账户', created_at: new Date().toISOString(), avatar: null },
      onProfileChange() {},
      onLogout: async () => {},
    })));
  });
  const app = page.locator('#root');
  const nav = (name) => app.getByRole('navigation').getByRole('button', { name, exact: true });
  const input = () =>
    app
      .locator('[data-view="assistant-chat"][data-present="true"]')
      .getByRole('textbox', { name: '给 AI 助手的消息' });
  const metrics = (selector = '.dashboard-agenda-scroll') =>
    app.locator(selector).evaluate((el) => ({
      error:
        el.querySelector('.now-line i').getBoundingClientRect().top +
        0.5 -
        el.getBoundingClientRect().top -
        el.clientTop -
        el.clientHeight / 2,
      top: el.scrollTop,
    }));
  await app.locator('.dashboard-page').waitFor();
  const review = () => app.getByRole('dialog', { name: '日程时间已过', exact: true });
  await review().waitFor();
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${out}/schedule-review.png` });
  assert.equal(await review().locator('.schedule-review-row').count(), 2);
  await review().getByRole('button', { name: '标记日程完成：已经结束的学习', exact: true }).click();
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.__experience.data.tasks[0].status), 'todo');
  assert.equal(await page.evaluate(() => window.__experience.completions[0].completeTask), false);
  await review().getByRole('button', { name: '暂不处理', exact: true }).click();
  await pause();
  const restore = () =>
    page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
  await page.clock.setFixedTime(new Date('2026-11-17T11:01:00+08:00'));
  await restore();
  await review().waitFor();
  assert.equal(
    await review().locator('.schedule-review-row').count(),
    1,
    'Dismissed/completed entries repeated',
  );
  assert.match(await review().innerText(), /专注学习/);
  await review().getByRole('button', { name: '暂不处理', exact: true }).click();
  await pause();
  await restore();
  await page.waitForTimeout(1200);
  assert.equal(await review().count(), 0);
  await page.clock.setFixedTime(new Date('2026-11-17T10:04:00+08:00'));
  results.push(
    'Startup/resume review, same-session acknowledgement, fresh reload and execution-only completion',
  );
  // A remount resets the dashboard clock after the deliberately advanced fixture time.
  await nav('任务与项目').click();
  await pause();
  const taskRow = (title) => app.locator('.task-row').filter({ hasText: title });
  assert.equal(
    await taskRow('关联任务保留').locator('.task-schedule-count').innerText(),
    '已安排 1 条日程',
  );
  assert.equal(await taskRow('今日待安排的截止事项').locator('.task-schedule-count').count(), 0);
  await app
    .getByRole('group', { name: '任务分类' })
    .getByRole('button', { name: '项目', exact: true })
    .click();
  const projectRow = taskRow('今日已计划的截止事项');
  assert.equal(await projectRow.locator('.task-schedule-count').innerText(), '已安排 2 条日程');
  await nav('总览').click();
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
  const dashboardDeadlines = app.getByRole('region', { name: '今日截止', exact: true });
  const nextDeadline = dashboardDeadlines.getByRole('button', { name: '查看另外 1 条' });
  await dashboardDeadlines
    .getByRole('button', { name: '编辑任务：今日已计划的截止事项' })
    .waitFor();
  assert(
    !/待安排/.test(await dashboardDeadlines.innerText()),
    'Scheduled task was marked unplanned',
  );
  assert.equal(
    await dashboardDeadlines.locator('.task-schedule-count').innerText(),
    '已安排 2 条日程',
  );
  const countdown = app.locator('.deadline-list');
  assert.equal(
    await countdown
      .locator('.deadline-row')
      .filter({ hasText: '今日已计划的截止事项' })
      .locator('.task-schedule-count')
      .innerText(),
    '已安排 2 条日程',
  );
  const previousViewport = page.viewportSize();
  const sidebarWasExpanded = await app
    .getByRole('button', { name: '收起侧边栏', exact: true })
    .isVisible();
  await page.setViewportSize({ width: 320, height: 850 });
  try {
    await pause();
    const placement = await dashboardDeadlines
      .locator('.task-schedule-count')
      .evaluate((badge) => {
        const meta = badge.closest('.agenda-deadline-meta');
        const bounds = meta.getBoundingClientRect();
        const deadline = meta.querySelector('.deadline-badge').getBoundingClientRect();
        const label = badge.getBoundingClientRect();
        const gap = label.left - deadline.right;
        const offset = Math.abs(
          label.top + label.height / 2 - deadline.top - deadline.height / 2,
        );
        return { gap, offset, overflow: label.right - bounds.right };
      });
    assert(
      placement.gap > 0 && placement.gap <= 8 && placement.offset < 1 && placement.overflow <= 1,
      `Pinned schedule count did not fit beside the deadline: ${JSON.stringify(placement)}`,
    );
  } finally {
    await page.setViewportSize(previousViewport);
    const expandSidebar = app.getByRole('button', { name: '展开侧边栏', exact: true });
    if (sidebarWasExpanded && (await expandSidebar.isVisible())) await expandSidebar.click();
    await pause();
  }
  const oldTop = (await metrics()).top;
  await nextDeadline.click();
  await dashboardDeadlines
    .locator('.view-switch-pane[data-present="true"][data-direction="1"]')
    .getByRole('button', { name: '编辑任务：今日待安排的截止事项' })
    .waitFor();
  await pause();
  assert.match(await dashboardDeadlines.innerText(), /待安排/);
  assert.equal(await dashboardDeadlines.locator('.task-schedule-count').count(), 0);
  assert.equal((await metrics()).top, oldTop, 'Browsing deadlines scrolled the timeline');
  await nextDeadline.click();
  await pause();
  await dashboardDeadlines
    .getByRole('button', { name: '编辑任务：今日已计划的截止事项' })
    .waitFor();
  await nav('日程').click();
  await pause();
  const scheduleScroll = '.schedule-day-switch > [data-present="true"] .schedule-agenda-scroll';
  const scheduleDeadlines = app.getByRole('region', { name: '今日截止', exact: true });
  assert.equal(
    await scheduleDeadlines.locator('.task-schedule-count').innerText(),
    '已安排 2 条日程',
  );
  assert(Math.abs((await metrics(scheduleScroll)).error) < 3, 'Schedule did not center now');
  assert.equal(await app.locator(scheduleScroll).locator('.hour-tick').count(), 24);
  assert(
    await app
      .locator('.route-scroll-schedule')
      .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    'Schedule expanded the whole page',
  );
  const deadlineTop = (await scheduleDeadlines.boundingBox()).y;
  await app.locator(scheduleScroll).evaluate((el) => {
    el.dispatchEvent(new WheelEvent('wheel'));
    el.scrollTop = 0;
  });
  assert.equal((await scheduleDeadlines.boundingBox()).y, deadlineTop);
  await scheduleDeadlines.getByRole('button', { name: '完成任务：今日已计划的截止事项' }).click();
  await pause();
  assert.match(await scheduleDeadlines.innerText(), /今日待安排的截止事项/);
  const schedule = app.locator('.schedule-page');
  await schedule.locator('.date-cell[data-date="2026-11-18"]').click();
  await pause();
  assert.equal(await app.locator(scheduleScroll).locator('.hour-tick').count(), 16);
  assert.equal(await app.locator(scheduleScroll).locator('.now-line').count(), 0);
  assert.equal(await app.locator(scheduleScroll).evaluate((el) => el.scrollTop), 0);
  const otherDayDeadline = app.getByRole('region', { name: '当日截止', exact: true });
  assert.match(await otherDayDeadline.innerText(), /明日截止事项/);
  assert.equal(
    await otherDayDeadline.locator('.task-schedule-count').innerText(),
    '已安排 1 条日程',
  );
  await schedule.getByRole('button', { name: '今天', exact: true }).click();
  await pause();
  assert(
    Math.abs((await metrics(scheduleScroll)).error) < 3,
    'Returning to today did not recenter',
  );
  results.push(
    'Pinned deadlines cycle independently of the timeline; today centers and other days start at the top',
  );
  results.push(
    'Linked schedule counts agree across task lists, the countdown and pinned deadlines',
  );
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
  const chatScroll = () =>
    app.locator(
      '.page-transition[data-present="true"] .assistant-view-switch > [data-present="true"] .assistant-thread-switch > [data-present="true"] .assistant-chat-scroll',
    );
  const readAt = async (top) => {
    await chatScroll().evaluate((el, top) => {
      el.scrollTop = top;
      el.dispatchEvent(new Event('scroll', { bubbles: true }));
    }, top);
    await page.waitForTimeout(80);
  };
  const assertReading = async (top, label) =>
    assert(Math.abs((await chatScroll().evaluate((el) => el.scrollTop)) - top) < 3, label);
  const assertLatest = async (label) =>
    assert(
      await chatScroll().evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop < 3),
      label,
    );
  for (const delay of [150, 950]) {
    for (const top of [1100, 0]) {
      await readAt(top);
      await nav('设置').click();
      await page.waitForTimeout(delay);
      await nav('工作台助手').click();
      await pause();
      await assertLatest(`Route return did not open latest message after ${delay}ms`);
    }
    await readAt(1100);
    await app.getByRole('button', { name: 'API 与隐私设置', exact: true }).click();
    await page.waitForTimeout(delay);
    await app.getByRole('button', { name: '回到对话', exact: true }).click();
    await pause();
    await assertReading(1100, `Reading position lost after ${delay}ms API return`);
  }
  const otherId = await page.evaluate(() => window.__experience.other.id);
  await app.locator(`[data-conversation-id="${otherId}"] > button:first-child`).click();
  await pause();
  await assertReading(0, 'Empty conversation inherited another reading position');
  await app.locator(`[data-conversation-id="${id}"] > button:first-child`).click();
  await pause();
  await assertReading(1100, 'Conversation switch lost saved reading position');
  await readAt(1e6);
  await nav('任务与项目').click();
  await pause();
  await nav('工作台助手').click();
  await pause();
  assert(
    await chatScroll().evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop < 3),
    'Bottom-following conversation did not return to bottom',
  );
  await readAt(1100);
  await page.waitForTimeout(180);
  await assertReading(1100, 'Visible history reading was pulled to the bottom');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const el = document.querySelector('.page-transition[data-present="true"] .assistant-chat-scroll');
    el.scrollTop = 0;
    el.dispatchEvent(new Event('scroll', { bubbles: true }));
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
  });
  await page.waitForTimeout(150);
  await assertLatest('Window restore did not open latest message');
  await readAt(1100);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await assertReading(1100, 'Brief focus switch interrupted history reading');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.clock.setFixedTime(new Date('2026-11-17T10:10:00+08:00'));
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    const el = document.querySelector(
      '.page-transition[data-present="true"] .assistant-chat-scroll',
    );
    el.scrollTop = 0;
    el.dispatchEvent(new Event('scroll', { bubbles: true }));
  });
  await page.waitForTimeout(150);
  await assertLatest('Long window absence kept a stale scroll reset');
  await page.clock.setFixedTime(new Date('2026-11-17T10:04:00+08:00'));
  results.push(
    'Route/window return and long focus loss open latest; active reading, API returns and thread positions stay stable',
  );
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
  const ratio = () =>
    app.locator('.assistant-composer-area').evaluate((el) => {
      const parent = el.closest('.assistant-conversation');
      return {
        width: el.getBoundingClientRect().width,
        ratio:
          el.getBoundingClientRect().width /
          (parent.clientWidth - parseFloat(getComputedStyle(parent).paddingLeft)),
      };
    });
  const both = await ratio();
  await app.getByRole('button', { name: '收起助手侧栏', exact: true }).click();
  await pause();
  const one = await ratio();
  assert(
    one.width > both.width && Math.abs(one.ratio - both.ratio) < 0.01,
    'Assistant sidebar changed reading proportion',
  );
  await app.getByRole('button', { name: '收起侧边栏', exact: true }).click();
  await pause();
  const wide = await app.locator('.assistant-composer-area').boundingBox();
  const expandedWidth = await app
    .locator('.assistant-conversation')
    .evaluate((el) => el.clientWidth - parseFloat(getComputedStyle(el).paddingLeft));
  assert(
    Math.abs(wide.width / expandedWidth - 0.88) < 0.01,
    'Composer did not scale with available space',
  );
  await nav('设置').click();
  await pause();
  const voiceStarts = await page.evaluate(() => window.__experience.starts);
  await page.keyboard.press('Control+Shift+Space');
  assert.equal(
    await page.evaluate(() => window.__experience.starts),
    voiceStarts,
    'Inactive assistant intercepted voice shortcut',
  );
  await nav('工作台助手').click();
  await pause();
  assert.match(await input().inputValue(), /语音回填/);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const name of ['设置', '工作台助手', '任务与项目', '工作台助手', '总览', '工作台助手']) {
    await nav(name).click();
    await page.waitForTimeout(100);
  }
  await pause();
  assert.equal(
    await app.locator('.page-transition[data-present="true"]').count(),
    1,
    'Rapid navigation retained an incorrect active pane',
  );
  assert.equal(
    await app.locator('.assistant-composer').count(),
    1,
    'Rapid navigation duplicated assistant',
  );
  assert.match(await input().inputValue(), /语音回填/);
  const fixedFrames = await app
    .locator('.view-switch[data-layout="viewport"]')
    .evaluateAll((frames) =>
      frames.map((el) => ({ height: el.clientHeight, inlineHeight: el.style.height })),
    );
  assert.equal(fixedFrames.length, 3, 'Expected route, assistant and thread fixed workspaces');
  assert(
    fixedFrames.every((frame) => frame.height > 0 && !frame.inlineHeight),
    'Fixed workspace height was animated or collapsed',
  );
  const measuredLayouts = await page.evaluate(() => window.__experience.measuredSwitchLayouts);
  assert(!measuredLayouts.includes('viewport'), 'Fixed workspace still observes pane height');
  assert(measuredLayouts.includes('content'), 'Natural content height measurement was lost');
  results.push(
    'CSS owns fixed workspace heights; natural content sections retain height measurement',
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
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
  results.push(
    'Proportional sidebar resizing, interrupted route navigation, dark theme and 320–1500px layouts',
  );
  results.push(await auditAssistantCache(page, { out: `${out}/cache` }));
  if (process.env.WORKBENCH_ROUTE_AUDIT === '1') {
    await page.setViewportSize({ width: 1500, height: 1020 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await auditRouteTransitions(page, { out: `${out}/transitions` });
    await auditContentTransitions(page, { out: `${out}/transitions` });
    await auditTaskFooter(page, { out: `${out}/transitions` });
    results.push('Task footer stays fixed throughout route entry; filter height still animates');
    results.push(
      'All five routes in light/dark: shared transition preset, exit-completion cleanup, interrupted navigation and stable end state',
    );
  }
  assert.deepEqual(
    await page.locator('.error-banner').allTextContents(),
    [],
    'Unexpected global error banner',
  );
  assert.deepEqual(errors, []);
  await writeFile(`${out}/results.json`, JSON.stringify({ results, errors }, null, 2));
  results.forEach((result) => console.log('PASS ' + result));
} catch (error) {
  await page.screenshot({ path: `${out}/failure.png` });
  if (errors.length) console.error('Browser errors:', errors);
  throw error;
} finally {
  await browser.close();
}
