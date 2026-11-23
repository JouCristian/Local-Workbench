import {
  snapshotSchema,
  schemas,
  type Data,
  type Schedule,
  type Table,
  type Tables,
  type Snapshot,
} from '../../../src/domain/model';
import { assertNoDuplicate } from '../../../src/domain/records';
import { sortConversations, type ChatMessage } from '../../../src/domain/assistant';
import { now, type Workspace } from './storage';

export const tables = ['projects', 'stages', 'tasks', 'schedules', 'events'] as const;
export const readTable = (name: unknown): Table => {
  if (!tables.includes(name as Table)) throw new Error('无效的工作台数据类型');
  return name as Table;
};
export function snapshot(data: Data): Snapshot {
  const { projects, stages, tasks, schedules, events } = data;
  return snapshotSchema.parse({
    format: 'local-workbench',
    version: 1,
    exported_at: now(),
    projects,
    stages,
    tasks,
    schedules,
    events,
  });
}

export function saveRecord<K extends Table>(data: Data, table: K, record: unknown): Tables[K] {
  const parsed = schemas[table].parse(record) as Tables[K];
  if (table === 'tasks' || table === 'schedules')
    assertNoDuplicate(data, table, parsed as Tables['tasks'] | Tables['schedules']);
  const rows = data[table] as Tables[K][];
  const index = rows.findIndex((item) => item.id === parsed.id);
  if (index < 0) rows.push(parsed);
  else rows[index] = parsed;
  return parsed;
}

export function removeRecord(data: Data, table: Table, id: string) {
  if (!data[table].some((item) => item.id === id)) throw new Error('记录不存在或已删除');
  const stamp = now();
  if (table === 'projects') {
    const linked = new Set(
      data.tasks.filter((task) => task.project_id === id).map((task) => task.id),
    );
    data.schedules = data.schedules.filter((item) => !item.task_id || !linked.has(item.task_id));
    data.tasks = data.tasks.filter((item) => !linked.has(item.id));
    data.stages = data.stages.filter((item) => item.project_id !== id);
  }
  if (table === 'stages')
    data.tasks = data.tasks.map((task) =>
      task.stage_id === id ? { ...task, stage_id: null, updated_at: stamp } : task,
    );
  if (table === 'tasks') data.schedules = data.schedules.filter((item) => item.task_id !== id);
  const rows = data[table] as { id: string }[];
  rows.splice(
    rows.findIndex((item) => item.id === id),
    1,
  );
}

export function workspaceRead(ws: Workspace, operation: string, values: unknown[]) {
  if (tables.includes(operation as Table)) return ws.data[operation as Table];
  switch (operation) {
    case 'theme':
      return [{ value: ws.settings.theme ?? 'dark' }];
    case 'font_scale':
      return [{ value: ws.settings['font-scale'] ?? 'standard' }];
    case 'preferences':
      return ['accent', 'dashboard-layout']
        .filter((key) => key in ws.settings)
        .map((key) => ({ key, value: ws.settings[key] }));
    case 'conversations':
      return sortConversations(ws.conversations);
    case 'messages':
      return ws.messages
        .filter((message) => message.conversation_id === values[0])
        .map((message) => ({
          ...message,
          attachments: JSON.stringify(message.attachments),
          proposals: JSON.stringify(message.proposals),
        }));
    default:
      throw new Error('不支持的读取操作');
  }
}

export function workspaceWrite(ws: Workspace, operation: string, values: unknown[]) {
  const [a, b, c, d, e, f, g, h, i, j, k, l] = values;
  const settings: Record<string, string> = {
    theme: 'theme',
    accent: 'accent',
    dashboard_layout: 'dashboard-layout',
    font_scale: 'font-scale',
  };
  if (Object.hasOwn(settings, operation)) {
    ws.settings[settings[operation]] = String(a);
    return 1;
  }
  const conv = ws.conversations.find(
    (record) =>
      record.id ===
      (operation === 'rename_conversation'
        ? d
        : operation === 'pin_conversation' || operation === 'touch_conversation'
          ? b
          : a),
  );
  switch (operation) {
    case 'create_conversation':
      if (conv) throw new Error('对话已存在');
      ws.conversations.push({
        id: String(a),
        title: String(b),
        created_at: String(c),
        updated_at: String(d),
      });
      return 1;
    case 'rename_conversation':
      if (!conv || (!e && conv.title_manual)) return 0;
      conv.title = String(a);
      conv.updated_at = String(b);
      if (c) conv.title_manual = 1;
      return 1;
    case 'pin_conversation':
      if (!conv) return 0;
      conv.pinned_at = a as string | null;
      return 1;
    case 'touch_conversation':
      if (!conv) return 0;
      conv.updated_at = String(a);
      return 1;
    case 'delete_conversation': {
      if (!conv) return 0;
      const ids = new Set(
        ws.operations.filter((op) => op.conversation_id === a).map((op) => op.id),
      );
      ws.conversations = ws.conversations.filter((row) => row.id !== a);
      ws.messages = ws.messages.filter((row) => row.conversation_id !== a);
      ws.operations = ws.operations.filter((row) => row.conversation_id !== a);
      ws.presentations = ws.presentations.filter((row) => !ids.has(row.operation_id));
      ws.steps = ws.steps.filter((row) => row.conversationId !== a);
      if (ws.intents) delete ws.intents[String(a)];
      return 1;
    }
    case 'save_message': {
      if (!ws.conversations.some((record) => record.id === b)) throw new Error('对话已不存在');
      const old = ws.messages.find((message) => message.id === a);
      if (old) {
        if (!['none', 'pending'].includes(old.draft_state) || (old.draft_revision ?? 0) !== i)
          return 0;
        old.text = String(d);
        old.proposals = JSON.parse(String(f));
      } else {
        ws.messages.push({
          id: String(a),
          conversation_id: String(b),
          role: c as ChatMessage['role'],
          text: String(d),
          attachments: JSON.parse(String(e)),
          proposals: JSON.parse(String(f)),
          draft_state: g as ChatMessage['draft_state'],
          created_at: String(h),
          draft_revision: Number(i),
          response_status: j as ChatMessage['response_status'],
          notice: String(k ?? ''),
          related_draft_id: l as string | null,
        });
      }
      return 1;
    }
    case 'update_draft':
    case 'cancel_draft': {
      const updating = operation === 'update_draft';
      const msg = ws.messages.find((message) => message.id === (updating ? b : a));
      if (!msg || msg.draft_state !== 'pending' || (c !== null && (msg.draft_revision ?? 0) !== c))
        return 0;
      if (updating) msg.proposals = JSON.parse(String(a));
      else msg.draft_state = 'cancelled';
      msg.draft_revision = (msg.draft_revision ?? 0) + 1;
      return 1;
    }
    default:
      throw new Error('不支持的写入操作');
  }
}

export function finishSchedule(data: Data, args: Record<string, unknown>) {
  const schedule = data.schedules.find((item) => item.id === args.id);
  if (
    !schedule ||
    schedule.updated_at !== args.expectedUpdatedAt ||
    schedule.task_id !== args.expectedTaskId
  )
    throw new Error('日程已变化，请刷新后重试');
  const stamp = now();
  if (args.completeTask) {
    const task = data.tasks.find((item) => item.id === schedule.task_id);
    if (!task || task.updated_at !== args.expectedTaskUpdatedAt)
      throw new Error('关联任务已变化，请刷新后重试');
    Object.assign(task, { status: 'done', updated_at: stamp });
  }
  Object.assign(schedule, { completed_at: args.completed ? stamp : null, updated_at: stamp });
}

export function savePlans(data: Data, args: Record<string, unknown>) {
  const { taskId, expected, plans } = args as {
    taskId: string;
    expected: { id: string; updated_at: string }[];
    plans: Schedule[];
  };
  const originals = data.schedules.filter((item) => item.task_id === taskId);
  if (!data.tasks.some((item) => item.id === taskId)) throw new Error('任务已不存在');
  if (
    originals.length !== expected.length ||
    originals.some(
      (item) =>
        !expected.some(
          (version) => version.id === item.id && version.updated_at === item.updated_at,
        ),
    )
  )
    throw new Error('关联日程已变化，请刷新后重试');
  data.schedules = data.schedules.filter((item) => item.task_id !== taskId);
  for (const plan of plans) {
    if (plan.task_id !== taskId || data.schedules.some((item) => item.id === plan.id))
      throw new Error('关联日程无效');
    saveRecord(data, 'schedules', plan);
  }
  snapshot(data);
  return plans.length;
}

export function batchTasks(data: Data, ids: string[], action: string) {
  if (!['complete', 'reopen', 'archive', 'restore', 'delete'].includes(action))
    throw new Error('批量操作无效');
  const unique = [...new Set(ids)];
  const stamp = now();
  for (const id of unique) {
    const task = data.tasks.find((row) => row.id === id);
    if (!task) throw new Error('选中的任务已不存在');
    if (action === 'delete') removeRecord(data, 'tasks', id);
    else
      saveRecord(data, 'tasks', {
        ...task,
        updated_at: stamp,
        ...(action === 'complete'
          ? { status: 'done' }
          : action === 'reopen'
            ? { status: 'todo' }
            : { archived_at: action === 'archive' ? stamp : null }),
      });
  }
  return unique.length;
}
