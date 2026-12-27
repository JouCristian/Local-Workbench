// Render actual Local Workbench V2 Windows & Mobile PWA components with fictional
// read-only showcase data in isolated headless Edge. Zero personal data or external APIs.
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const showcase = process.argv.includes('--login-showcase');
const output = showcase ? 'src/components/login-showcase/textures' : 'docs/images';
await mkdir(output, { recursive: true });

// 1. Start ephemeral Vite server for Windows desktop app
const desktopServer = await createServer({
  root: resolve('.'),
  logLevel: 'silent',
  server: { host: '127.0.0.1', port: 0 },
});
await desktopServer.listen();
const desktopUrl = desktopServer.resolvedUrls.local[0];

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [];

try {
  // ---------------- Windows V2 Desktop Screenshots ----------------
  const page = await browser.newPage({
    viewport: showcase ? { width: 1340, height: 900 } : { width: 1460, height: 940 },
    deviceScaleFactor: showcase ? 2 : 1.5,
    reducedMotion: 'reduce',
    timezoneId: 'Asia/Shanghai',
    locale: 'zh-CN',
  });
  page.on('pageerror', (e) => errors.push(`desktop: ${e.message}`));
  await page.clock.setFixedTime(new Date('2026-12-27T14:20:00+08:00'));
  await page.goto(desktopUrl);
  await page.waitForTimeout(700);

  await page.evaluate(async (showcaseMode) => {
    const urls = performance.getEntriesByType('resource').map((r) => r.name);
    const loadMod = async (path) => import(urls.find((u) => new URL(u).pathname === path) || path);
    const { repository: r } = await loadMod('/src/data/repository.ts');
    const { assistantRepository: a } = await loadMod('/src/data/assistant.ts');
    const { v2Data } = await loadMod('/src/data/v2.ts');
    const reactModule = await loadMod('/node_modules/.vite/deps/react.js');
    const React = reactModule.default ?? reactModule;
    const domModule = await loadMod('/node_modules/.vite/deps/react-dom_client.js');
    const { createRoot } = domModule.default ?? domModule;
    const { Provider } = await loadMod('/src/state.tsx');
    const { V2Provider } = await loadMod('/src/v2-state.tsx');
    const { default: App } = await loadMod('/src/App.tsx');

    const date = (offset = 0) => {
      const d = new Date('2026-12-27T12:00:00+08:00');
      d.setDate(d.getDate() + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const iso = (offset = 0, hh = '09:00') => `${date(offset)}T${hh}:00.000Z`;
    const base = (title, offset = -2) => ({
      id: crypto.randomUUID(),
      title,
      created_at: iso(offset, '08:00'),
      updated_at: iso(0, '09:00'),
    });

    const p1 = {
      ...base('V2 产品发布与文档整理', -10),
      notes: '统筹桌面端与移动端跨端体验、测试与开源文档。',
      archived_at: null,
    };
    const p2 = {
      ...base('计算机网络期末复习', -14),
      notes: '按章节拆解传输层、网络层与实验录屏。',
      archived_at: null,
    };
    const s1 = { ...base('核心功能联调', -8), project_id: p1.id, start_date: date(-7), end_date: date(-1) };
    const s2 = { ...base('发布与视觉打磨', -2), project_id: p1.id, start_date: date(0), end_date: date(5) };
    const s3 = { ...base('重点章节冲刺', -5), project_id: p2.id, start_date: date(-3), end_date: date(4) };

    const makeTask = (title, opts = {}) => ({
      ...base(title),
      notes: opts.notes ?? '',
      due_date: opts.due ?? null,
      due_time: opts.dueTime ?? null,
      project_id: opts.project ?? null,
      stage_id: opts.stage ?? null,
      status: opts.status ?? 'todo',
      priority: opts.priority ?? 'medium',
      urgency: opts.urgency ?? null,
      estimated_minutes: opts.est ?? null,
      tint: opts.tint ?? null,
      archived_at: null,
      completed_at: opts.status === 'done' ? iso(opts.doneOffset ?? 0, '11:30') : null,
    });

    const tasks = [
      makeTask('完成跨端同步与冲突测试', { project: p1.id, stage: s1.id, status: 'done', priority: 'high', est: '60', doneOffset: -1 }),
      makeTask('校验 V2.0 安装包与离线升级', { project: p1.id, stage: s2.id, status: 'done', priority: 'high', due: date(0), est: '35', doneOffset: 0 }),
      makeTask('更新 V2.0 README 与双端截图', { project: p1.id, stage: s2.id, status: 'doing', priority: 'high', urgency: 'urgent', due: date(0), dueTime: '20:00', est: '45', tint: '#2e8b7a' }),
      makeTask('整理传输层拥塞控制笔记', { project: p2.id, stage: s3.id, status: 'doing', priority: 'high', due: date(1), dueTime: '22:00', est: '90', tint: '#2f5d8a' }),
      makeTask('录制实验演示短视频', { project: p2.id, stage: s3.id, status: 'todo', priority: 'medium', due: date(2), est: '40', tint: '#6d57a8' }),
      makeTask('提交本周学习复盘总结', { due: date(0), dueTime: '21:30', priority: 'high', urgency: 'urgent', est: '30', tint: '#c26c2f' }),
      makeTask('采购下周生活用品清单', { due: date(3), priority: 'low', est: '20' }),
    ];

    const makeSched = (title, opts = {}) => ({
      ...base(title),
      notes: opts.notes ?? '',
      date: date(opts.offset ?? 0),
      end_date: opts.endDate,
      period: opts.period ?? 'exact',
      start_time: opts.start ?? null,
      end_time: opts.end ?? null,
      task_id: opts.taskId ?? null,
      completed_at: opts.done ? iso(opts.offset ?? 0, '11:30') : null,
      reminder: opts.reminder ?? null,
      repeat_stop: opts.repeatStop ?? null,
      snoozed: null,
      tint: opts.tint ?? null,
      series_id: null,
      place: opts.place ?? '',
      address: opts.address ?? '',
      leave_minutes: opts.leave ?? null,
      alerts: opts.alerts ?? '15',
    });

    const schedules = [
      makeSched('晨间阅读与计划核对', { start: '09:00', end: '10:00', done: true, tint: '#2e8b7a', place: '书房' }),
      makeSched('传输层拥塞控制精读', { start: '10:30', end: '12:00', done: true, taskId: tasks[2].id, tint: '#2f5d8a', place: '图书馆三楼' }),
      makeSched('打磨 README 视觉与双端截图', { start: '14:00', end: '15:30', taskId: tasks[1].id, tint: '#2e8b7a', place: '工作台' }),
      makeSched('傍晚慢跑 5 公里', { start: '18:00', end: '19:00', tint: '#c26c2f', place: '操场', leave: '10' }),
      makeSched('本周复盘与 AI 周报整理', { start: '20:30', end: '21:30', taskId: tasks[4].id, tint: '#6d57a8' }),
      // Point reminders
      makeSched('记得喝水并起身活动 5 分钟', { start: '15:00', reminder: 'once', tint: '#2563eb' }),
      makeSched('21:00 核对明日实验材料', { start: '21:00', reminder: '15', repeatStop: '3', tint: '#d97706' }),
      // Next two days for 3-day view & tomorrow preview
      makeSched('计网刷题与错题复盘', { offset: 1, start: '09:30', end: '11:30', taskId: tasks[2].id, tint: '#2f5d8a', place: '自习室' }),
      makeSched('团队同步与版本验收', { offset: 1, start: '14:30', end: '16:00', taskId: tasks[1].id, tint: '#2e8b7a', place: '线上会议' }),
      makeSched('录制实验演示视频', { offset: 2, start: '10:00', end: '11:30', taskId: tasks[3].id, tint: '#6d57a8' }),
      makeSched('健身房力量训练', { offset: 2, start: '17:30', end: '18:45', tint: '#c26c2f', place: '运动中心' }),
      // Past days for Growth bar chart
      makeSched('数据库迁移测试', { offset: -1, start: '10:00', end: '12:00', done: true, taskId: tasks[0].id, tint: '#2e8b7a' }),
      makeSched('网络层路由协议复习', { offset: -2, start: '14:00', end: '16:30', done: true, taskId: tasks[2].id, tint: '#2f5d8a' }),
      makeSched('跨端同步协议联调', { offset: -3, start: '09:30', end: '11:30', done: true, taskId: tasks[0].id, tint: '#2e8b7a' }),
      makeSched('前端动效帧率调优', { offset: -4, start: '15:00', end: '17:00', done: true, taskId: tasks[0].id, tint: '#6d57a8' }),
    ];

    const data = {
      projects: [p1, p2],
      stages: [s1, s2, s3],
      tasks,
      schedules,
      events: [
        { ...base('跨年休整日'), date: date(4), kind: 'rest', notes: '放空与补觉' },
        { ...base('开源版本分享会'), date: date(6), kind: 'event', notes: '' },
      ],
    };

    const mkMs = (offset, hhmm) => {
      const [h, m] = hhmm.split(':').map(Number);
      const d = new Date(`${date(offset)}T00:00:00+08:00`);
      d.setHours(h, m, 0, 0);
      return d.getTime();
    };
    const focusRecords = [
      {
        id: crypto.randomUUID(),
        scheduleId: schedules[1].id,
        taskId: tasks[2].id,
        projectId: p2.id,
        title: '传输层拥塞控制精读',
        scheduleTitle: '传输层拥塞控制精读',
        source: 'timer',
        version: 'v1',
        started: mkMs(0, '10:30'),
        ended: mkMs(0, '12:24'),
        duration: 53 * 60000,
        pausedMs: 61 * 60000,
        segments: [
          [mkMs(0, '10:30'), mkMs(0, '11:03')],
          [mkMs(0, '12:04'), mkMs(0, '12:24')],
        ],
        minutes: [{ day: date(0), minutes: 53 }],
      },
      {
        id: crypto.randomUUID(),
        scheduleId: schedules[0].id,
        taskId: tasks[1].id,
        projectId: p1.id,
        title: '晨间阅读与计划核对',
        source: 'timer',
        version: 'v2',
        started: mkMs(0, '09:00'),
        ended: mkMs(0, '09:55'),
        duration: 55 * 60000,
        pausedMs: 0,
        segments: [[mkMs(0, '09:00'), mkMs(0, '09:55')]],
        minutes: [{ day: date(0), minutes: 55 }],
      },
      {
        id: crypto.randomUUID(),
        scheduleId: schedules[11].id,
        taskId: tasks[0].id,
        projectId: p1.id,
        title: '数据库迁移测试',
        source: 'timer',
        version: 'v3',
        started: mkMs(-1, '10:00'),
        ended: mkMs(-1, '12:15'),
        duration: 135 * 60000,
        pausedMs: 0,
        segments: [[mkMs(-1, '10:00'), mkMs(-1, '12:15')]],
        minutes: [{ day: date(-1), minutes: 135 }],
      },
      {
        id: crypto.randomUUID(),
        scheduleId: schedules[12].id,
        taskId: tasks[2].id,
        projectId: p2.id,
        title: '网络层路由协议复习',
        source: 'timer',
        version: 'v4',
        started: mkMs(-2, '14:00'),
        ended: mkMs(-2, '16:20'),
        duration: 140 * 60000,
        pausedMs: 0,
        segments: [[mkMs(-2, '14:00'), mkMs(-2, '16:20')]],
        minutes: [{ day: date(-2), minutes: 140 }],
      },
      {
        id: crypto.randomUUID(),
        scheduleId: schedules[13].id,
        taskId: tasks[0].id,
        projectId: p1.id,
        title: '跨端同步协议联调',
        source: 'timer',
        version: 'v5',
        started: mkMs(-3, '09:30'),
        ended: mkMs(-3, '11:40'),
        duration: 130 * 60000,
        pausedMs: 0,
        segments: [[mkMs(-3, '09:30'), mkMs(-3, '11:40')]],
        minutes: [{ day: date(-3), minutes: 130 }],
      },
      {
        id: crypto.randomUUID(),
        scheduleId: schedules[14].id,
        taskId: tasks[0].id,
        projectId: p1.id,
        title: '前端动效帧率调优',
        source: 'timer',
        version: 'v6',
        started: mkMs(-4, '15:00'),
        ended: mkMs(-4, '16:50'),
        duration: 110 * 60000,
        pausedMs: 0,
        segments: [[mkMs(-4, '15:00'), mkMs(-4, '16:50')]],
        minutes: [{ day: date(-4), minutes: 110 }],
      },
    ];

    const weekStart = date(-6);
    const growthBundle = {
      ledger: {
        [date(0)]: { actual: 108, delays: 0 },
        [date(-1)]: { actual: 135, delays: 0 },
        [date(-2)]: { actual: 140, delays: 1 },
        [date(-3)]: { actual: 130, delays: 0 },
        [date(-4)]: { actual: 110, delays: 0 },
      },
      completions: { [tasks[0].id]: date(-1), [tasks[1].id]: date(0) },
      reports: {
        [`1:${weekStart}`]: {
          text:
            `### 本周复盘 · Local Workbench AI 周报\n\n` +
            `- **日程执行**：完成 6/10 项核心安排，跨端联调与计网精读节奏稳定。\n` +
            `- **实际专注**：累计有效专注 **10 小时 23 分钟**（已自动排除暂停区间）。\n` +
            `- **项目主力**：V2 产品发布与文档整理（7 小时 10 分钟）、计算机网络期末复习（3 小时 13 分钟）。\n\n` +
            `#### 下周建议\n` +
            `1. 上午 09:00–12:00 专注效率最高，建议继续把高难度的学习与架构任务放在此时段。\n` +
            `2. 保留 10 分钟日程缓冲，避免连续长块导致疲劳。`,
          createdAt: iso(0, '12:00'),
        },
      },
    };

    const memories = [
      {
        id: crypto.randomUUID(),
        category: '作息规律',
        content: '上午 9:00–12:00 是深度专注黄金时段，优先安排高难度任务',
        locked: true,
        expiresAt: null,
        createdAt: iso(-5),
        updatedAt: iso(-1),
      },
      {
        id: crypto.randomUUID(),
        category: '工作偏好',
        content: '相邻日程之间至少保留 10 分钟缓冲时间',
        locked: false,
        expiresAt: null,
        createdAt: iso(-3),
        updatedAt: iso(-1),
      },
    ];

    // Patch desktop repositories in-memory (100% read-only showcase, zero IPC/DB writes)
    r.load = async () => structuredClone(data);
    r.theme = async () => 'dark';
    r.fontScale = async () => 'standard';
    r.preferences = async () => ({ accent: 'mint', layout: { columns: 0.6, rows: 0.68 } });

    v2Data.getSettings = async () => ({ 'font-weight': 'medium', 'reminder-notify': 'true' });
    v2Data.setSetting = async () => {};
    v2Data.listFocus = async () => structuredClone(focusRecords);
    v2Data.loadGrowth = async () => structuredClone(growthBundle);
    v2Data.loadReminders = async () => ({ marks: {}, alerts: '15', bufferMinutes: 10 });
    v2Data.listMemories = async () => structuredClone(memories);
    v2Data.listSyncConflicts = async () => [];
    v2Data.syncFocus = async () => ({ synced: false });
    v2Data.syncGrowth = async () => ({ synced: false });
    v2Data.syncReminders = async () => ({ synced: false });
    v2Data.syncAssistant = async () => ({ synced: false });

    const conv = { ...base('查询专注记录并顺延晚间安排') };
    const u1 = {
      ...base(''),
      conversation_id: conv.id,
      role: 'user',
      text: '帮我查一下今天传输层精读有效专注了多久，然后把今晚慢跑的开始时间推迟 15 分钟。',
      attachments: [],
      proposals: [],
      draft_state: 'none',
    };
    const a1 = {
      ...base(''),
      conversation_id: conv.id,
      role: 'assistant',
      text:
        '我查了一下今天的专注记录，有一段专注记录：「传输层拥塞控制精读」\n\n' +
        '- **有效专注**：53 分钟（总跨度 1 小时 54 分钟，中途暂停 61 分钟已自动扣除）\n\n' +
        '同时已为你准备好改期预览：仅将「傍晚慢跑 5 公里」的开始时间调整为 **18:15–19:00**（不擅自延长结束时间，也不改动其他日程），请核对后确认保存。',
      attachments: [],
      proposals: [],
      draft_state: 'none',
    };
    const updatedRun = { ...schedules[3], start_time: '18:15' };
    const op = {
      ...base('推迟傍晚慢跑开始时间 15 分钟'),
      conversation_id: conv.id,
      message_id: a1.id,
      state: 'pending',
      revision: 0,
      actions: [
        { key: 'run', table: 'schedules', action: 'update', id: updatedRun.id, fields: updatedRun },
      ],
      preview: [
        {
          key: 'run',
          table: 'schedules',
          action: 'update',
          id: updatedRun.id,
          before: schedules[3],
          after: updatedRun,
          affected: [],
        },
      ],
      receipt: null,
    };

    a.configured = async () => true;
    a.conversations = async () => [conv];
    a.messages = async () => [u1, a1];
    a.activity = async () => ({ ops: [op], views: [], trace: [] });

    const original = document.getElementById('root');
    original.id = 'original-root';
    original.style.display = 'none';
    const root = document.createElement('div');
    root.id = 'root';
    document.body.append(root);
    createRoot(root).render(
      React.createElement(
        Provider,
        null,
        React.createElement(
          V2Provider,
          null,
          React.createElement(App, {
            profile: {
              uid: 'fixture',
              cloud_uid: 'fixture',
              email: 'demo@localworkbench.app',
              username: 'Local Workbench V2',
              display_name: 'Local Workbench V2',
              created_at: iso(-30),
              avatar: null,
            },
            onProfileChange() {},
            onLogout: async () => {},
          }),
        ),
      ),
    );
    window.__publicDemo = { conv, p1 };
  }, showcase);

  const app = page.locator('#root');
  await app.locator('.dashboard-page').waitFor();
  await page.waitForTimeout(1200);

  // Ensure crisp dark mint theme
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.dataset.accent = 'mint';
  });
  await page.waitForTimeout(400);

  // 1. Overview (V2 Dashboard)
  await page.screenshot({ path: `${output}/overview.png`, animations: 'disabled' });
  console.log('CAPTURED overview.png');

  // 2. Schedule (3-day multi-view)
  await app.getByRole('navigation').getByRole('button', { name: '日程', exact: true }).click();
  await page.waitForTimeout(900);
  const threeDayBtn = app.getByRole('button', { name: '三日', exact: true });
  if (await threeDayBtn.count()) {
    await threeDayBtn.click();
    await page.waitForTimeout(700);
  }
  await page.evaluate(() => {
    const body = document.querySelector('.multiday-body');
    if (body) body.scrollTop = 420;
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${output}/schedule.png`, animations: 'disabled' });
  console.log('CAPTURED schedule.png');

  // 3. Projects & Tasks (with V2 urgent/estimated/tint badges)
  await app.getByRole('navigation').getByRole('button', { name: '任务与项目', exact: true }).click();
  await page.waitForTimeout(800);
  await app.getByRole('button', { name: /V2 产品发布/ }).first().click();
  await page.waitForTimeout(500);
  const allTab = app.getByRole('button', { name: '全部', exact: true });
  if (await allTab.count()) await allTab.first().click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${output}/projects.png`, animations: 'disabled' });
  console.log('CAPTURED projects.png');

  // 4. Focus Mode (4 modes + wallpapers + pause-deducted history)
  await app.getByRole('navigation').getByRole('button', { name: '专注模式', exact: true }).click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${output}/focus.png`, animations: 'disabled' });
  console.log('CAPTURED focus.png');

  // 5. Growth Analytics (KPIs + Planned vs Actual bars + AI Weekly Report)
  await app.getByRole('navigation').getByRole('button', { name: '数据统计', exact: true }).click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${output}/growth.png`, animations: 'disabled' });
  console.log('CAPTURED growth.png');

  // 6. AI Assistant (Dark mode + focus link + pending operation card)
  await app.getByRole('navigation').getByRole('button', { name: '工作台助手', exact: true }).click();
  await page.waitForTimeout(900);
  const convId = await page.evaluate(() => window.__publicDemo.conv.id);
  const convBtn = app.locator(`[data-conversation-id="${convId}"] > button:first-child`);
  if (await convBtn.count()) await convBtn.click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${output}/assistant.png`, animations: 'disabled' });
  console.log('CAPTURED assistant.png');

  await page.close();

  // ---------------- Mobile PWA Screenshots ----------------
  if (!showcase) {
    process.env.VITE_SUPABASE_URL = '';
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY = '';
    const mobileServer = await createServer({
      root: resolve('mobile'),
      logLevel: 'silent',
      server: { host: '127.0.0.1', port: 0 },
    });
    await mobileServer.listen();
    try {
      const mPage = await browser.newPage({
        ...devices['iPhone 14'],
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        reducedMotion: 'reduce',
        timezoneId: 'Asia/Shanghai',
        locale: 'zh-CN',
      });
      mPage.on('pageerror', (e) => errors.push(`mobile: ${e.message}`));
      await mPage.clock.setFixedTime(new Date('2026-12-27T06:20:00Z'));
      // Pre-set dark Mint preference so Mobile matches Windows V2 visual cohesion
      await mPage.addInitScript(() => {
        localStorage.setItem(
          'workbench:mobile-preferences:v1',
          JSON.stringify({ theme: 'dark', accent: 'mint', fontWeight: 'medium' }),
        );
      });
      await mPage.goto(mobileServer.resolvedUrls.local[0]);
      const cur = mPage.locator('.screen[data-current]');
      await cur.locator('.dash-rings').waitFor({ timeout: 12000 });
      await mPage.waitForTimeout(1000);
      await mPage.screenshot({ path: `${output}/mobile-dashboard.png`, animations: 'disabled' });
      console.log('CAPTURED mobile-dashboard.png');

      // Mobile Daily Stats (click progress rings)
      await cur.locator('.dash-rings').click();
      await mPage.waitForTimeout(900);
      await mPage.screenshot({ path: `${output}/mobile-stats.png`, animations: 'disabled' });
      console.log('CAPTURED mobile-stats.png');

      // Mobile Schedule Tab
      await mPage.evaluate(() => {
        location.hash = '#/schedule';
      });
      await mPage.waitForTimeout(1100);
      await mPage.screenshot({ path: `${output}/mobile-schedule.png`, animations: 'disabled' });
      console.log('CAPTURED mobile-schedule.png');

      await mPage.close();
    } finally {
      await mobileServer.close();
    }
  }

  if (errors.length) {
    console.warn('PAGE_ERRORS:', errors);
  }
} finally {
  await browser.close();
  await desktopServer.close();
}
