import { addDays, localDate } from '../../../src/domain/dates';
import { snapshotSchema, type Project, type Stage, type Task } from '../../../src/domain/model';
import type { Workspace } from './storage';
import { now } from './storage';
import { prepare } from './operations';

export const demoUsername = 'demo';
export const demoPassword = 'WorkbenchDemo24';
export const demoUid = '598d8b6d-c153-4177-b3b9-6514a27eb34f';

export function seedWorkspace(ws: Workspace) {
  const stamp = now(),
    today = localDate();
  const base = (title: string) => ({
    id: crypto.randomUUID(),
    title,
    created_at: stamp,
    updated_at: stamp,
    notes: '',
  });
  const projects: Project[] = [
    { ...base('移动端交互测试'), notes: '验收深浅色、不同尺寸和弱网体验。' },
    { ...base('期末复习冲刺'), notes: '分科完成知识梳理和模拟训练。' },
    { ...base('周末城市漫步'), notes: '整理路线和出行物品。' },
    { ...base('阅读计划 · 旧版'), archived_at: stamp },
  ];
  const stages: Stage[] = [
    {
      ...base('第一轮体验'),
      project_id: projects[0].id,
      start_date: addDays(today, -2),
      end_date: today,
    },
    {
      ...base('动效与细节'),
      project_id: projects[0].id,
      start_date: addDays(today, 1),
      end_date: addDays(today, 7),
    },
    {
      ...base('基础知识梳理'),
      project_id: projects[1].id,
      start_date: addDays(today, -7),
      end_date: addDays(today, 4),
    },
    {
      ...base('模拟练习'),
      project_id: projects[1].id,
      start_date: addDays(today, 5),
      end_date: addDays(today, 12),
    },
    {
      ...base('行程准备'),
      project_id: projects[2].id,
      start_date: today,
      end_date: addDays(today, 4),
    },
  ];
  function task(title: string, due: number | null, extra: Partial<Task> = {}): Task {
    return {
      ...base(title),
      status: 'todo',
      priority: 'medium',
      stage_id: null,
      project_id: null,
      due_date: due === null ? null : addDays(today, due),
      due_time: null,
      ...extra,
    };
  }
  const group = (index: number) => ({
    project_id: stages[index].project_id,
    stage_id: stages[index].id,
  });
  const tasks = [
    task('检查主屏幕底栏', 0, {
      ...group(0),
      status: 'doing',
      priority: 'high',
      due_time: '18:30',
      notes: '比较独立模式和 Safari 浏览器。',
    }),
    task('整理第一轮体验反馈', 0, { ...group(0), due_time: '22:00' }),
    task('验收离线启动', -1, { ...group(0), status: 'done' }),
    task('比较两套页面切换', 3, group(1)),
    task('准备触控测试清单', 5, group(1)),
    task('复习组合逻辑', 0, { ...group(2), status: 'doing', due_time: '23:00' }),
    task('完成错题归纳', -2, { ...group(2), priority: 'high' }),
    task('练习数列专题', 2, group(2)),
    task('核对公式卡片', -1, { ...group(2), status: 'done' }),
    task('做一套限时练习', 6, group(3)),
    task('确认步行路线', 2, group(4)),
    task('准备相机和水', 4, group(4)),
    task('整理书桌', 0, { priority: 'low' }),
    task('给本周预留半天休息', 5),
    task('记录下周的阅读想法', null),
    task('旧版书评提纲', 7, { project_id: projects[3].id, archived_at: stamp }),
    task('已归档的独立任务', null, { archived_at: stamp, status: 'done' }),
  ];
  const {
    format: _format,
    version: _version,
    exported_at: _exported,
    ...data
  } = snapshotSchema.parse({
    format: 'local-workbench',
    version: 1,
    exported_at: stamp,
    projects,
    stages,
    tasks,
    schedules: [
      {
        ...base('底栏第一轮体验'),
        task_id: tasks[0].id,
        date: today,
        period: 'exact',
        start_time: '10:00',
        end_time: '11:30',
        completed_at: stamp,
      },
      {
        ...base('复测主屏幕模式'),
        task_id: tasks[0].id,
        date: today,
        period: 'exact',
        start_time: '15:30',
        end_time: '16:10',
      },
      {
        ...base('底栏补充验证'),
        task_id: tasks[0].id,
        date: addDays(today, 1),
        period: 'morning',
        start_time: null,
        end_time: null,
      },
      {
        ...base('专注练习'),
        task_id: tasks[5].id,
        date: today,
        period: 'exact',
        start_time: '15:40',
        end_time: '16:40',
      },
      {
        ...base('反馈整理'),
        task_id: tasks[1].id,
        date: today,
        period: 'evening',
        start_time: null,
        end_time: null,
      },
      {
        ...base('晚间散步'),
        task_id: null,
        date: today,
        period: 'exact',
        start_time: '20:30',
        end_time: '21:15',
      },
      {
        ...base('数学练习'),
        task_id: tasks[7].id,
        date: addDays(today, 1),
        period: 'exact',
        start_time: '09:00',
        end_time: '10:00',
      },
      {
        ...base('路线整理'),
        task_id: tasks[10].id,
        date: addDays(today, 2),
        period: 'afternoon',
        start_time: null,
        end_time: null,
      },
      {
        ...base('上周的完成记录'),
        task_id: tasks[8].id,
        date: addDays(today, -2),
        period: 'anytime',
        start_time: null,
        end_time: null,
        completed_at: stamp,
      },
    ],
    events: [
      { ...base('第一轮验收'), date: today, kind: 'event' },
      { ...base('周末休息'), date: addDays(today, 5), kind: 'rest' },
      { ...base('交互走查'), date: addDays(today, 7), kind: 'event' },
    ],
  });
  ws.data = data;
  for (const [index, title] of [
    '安排今天的复习',
    '梳理移动端验收清单',
    '周末留出休息时间',
  ].entries()) {
    const id = crypto.randomUUID();
    const created = new Date(Date.now() - index * 3600000).toISOString();
    ws.conversations.push({
      id,
      title,
      created_at: created,
      updated_at: created,
      pinned_at: index === 0 ? created : null,
    });
    ws.messages.push(
      {
        id: crypto.randomUUID(),
        conversation_id: id,
        role: 'user',
        text: title,
        attachments: [],
        proposals: [],
        draft_state: 'none',
        created_at: created,
      },
      {
        id: crypto.randomUUID(),
        conversation_id: id,
        role: 'assistant',
        text:
          index === 0
            ? '**演示对话**\n\n先查看今天的截止时间，再把精确日程之间的空档留给复习。'
            : '这是一段预置演示对话。你可以输入自己的问题继续。',
        attachments: [],
        proposals: [],
        draft_state: 'none',
        created_at: created,
      },
    );
    if (index === 2)
      prepare(ws, id, ws.messages.at(-1)!.id, '建立周末休息预览', [
        {
          key: 'rest',
          table: 'events',
          action: 'create',
          fields: { title: '周日午后休息', date: addDays(today, 6), kind: 'rest' },
        },
      ]);
  }
}
