import { addDays, dayDistance } from '../../../src/domain/dates';
import { activeData } from '../../../src/domain/records';
import { validDate, type Data, type Table, type Task } from '../../../src/domain/model';
import {
  type AgentAction,
  type AgentOperation,
  type OperationItem,
  type OperationPresentation,
} from '../../../src/domain/agent';
import { now, type Workspace } from './storage';
import { readTable, removeRecord, saveRecord, snapshot, tables } from './workspace';

const attributes: Record<Table, string[]> = {
  projects: ['title', 'notes'],
  stages: ['title', 'project_id', 'start_date', 'end_date'],
  tasks: ['title', 'notes', 'project_id', 'stage_id', 'priority', 'status', 'due_date', 'due_time'],
  schedules: [
    'title',
    'notes',
    'task_id',
    'date',
    'period',
    'start_time',
    'end_time',
    'completed_at',
  ],
  events: ['title', 'notes', 'date', 'kind'],
};
const defaults: Record<Table, Record<string, string | null>> = {
  projects: { notes: '', archived_at: null },
  stages: {},
  tasks: {
    notes: '',
    project_id: null,
    stage_id: null,
    due_date: null,
    due_time: null,
    status: 'todo',
    priority: 'medium',
    archived_at: null,
  },
  schedules: {
    notes: '',
    task_id: null,
    period: 'anytime',
    start_time: null,
    end_time: null,
    completed_at: null,
  },
  events: { notes: '', kind: 'event' },
};
const collectionOrder = new Map(tables.map((table, index) => [table, index]));
const row = (record: object) => record as Record<string, string | null>;

export function planOperations(
  source: Data,
  actions: AgentAction[],
  previous: OperationItem[] = [],
) {
  if (!Array.isArray(actions) || actions.length < 1 || actions.length > 50)
    throw new Error('需提供 1–50 项操作');
  const data = structuredClone(source),
    timestamp = now();
  const actionKeys = new Set<string>(),
    created = new Map<string, string>(),
    targets = new Set<string>();
  for (const item of actions) {
    readTable(item.table);
    if (typeof item.key !== 'string' || !item.key.trim() || actionKeys.has(item.key))
      throw new Error('操作标识为空或重复');
    actionKeys.add(item.key);
    if (item.action === 'create')
      created.set(
        item.key,
        previous.find(
          (old) => old.key === item.key && old.action === 'create' && old.table === item.table,
        )?.id ?? crypto.randomUUID(),
      );
  }
  const planned = [...actions].sort(
    (a, b) =>
      Number(b.action === 'create') - Number(a.action === 'create') ||
      (a.action === 'create' && b.action === 'create'
        ? collectionOrder.get(a.table)! - collectionOrder.get(b.table)!
        : 0),
  );
  const previews = planned.map<OperationItem>((item) => {
    if (!['create', 'update', 'delete', 'archive', 'restore'].includes(item.action))
      throw new Error('不支持该操作');
    const id =
      item.action === 'create' ? created.get(item.key)! : (item.id ?? created.get(item.ref ?? ''));
    if (!id || targets.has(`${item.table}:${id}`)) throw new Error('请指定有效且不重复的业务记录');
    targets.add(`${item.table}:${id}`);
    const original = data[item.table].find((record) => record.id === id);
    if (item.action !== 'create' && !original)
      throw new Error('记录不存在，请先用查询选择有效记录');
    if (item.action === 'create' && original) throw new Error('记录已存在');
    const before = original ? row(structuredClone(original)) : null;
    const affected: OperationItem['affected'] = [];
    if (item.action === 'delete') {
      const remaining = structuredClone(data);
      removeRecord(data, item.table, id);
      for (const table of tables) {
        const next = new Map(data[table].map((entry) => [entry.id, entry]));
        for (const record of remaining[table]) {
          if (table === item.table && record.id === id) continue;
          const changed = next.get(record.id);
          if (!changed || JSON.stringify(changed) !== JSON.stringify(record))
            affected.push({ table, record: row(record) });
        }
      }
      return {
        key: item.key,
        table: item.table,
        action: item.action,
        id,
        before,
        after: null,
        affected,
      };
    }
    const fields: Record<string, string | null> = {};
    for (const [field, value] of Object.entries(item.fields ?? {})) {
      if (!attributes[item.table].includes(field) || (value !== null && typeof value !== 'string'))
        throw new Error(`字段 ${field} 不适用于这项操作`);
      fields[field] =
        value?.startsWith('$') && ['project_id', 'stage_id', 'task_id'].includes(field)
          ? (created.get(value.slice(1)) ?? value)
          : value;
    }
    if (item.shift_due_days !== undefined) {
      if (
        item.table !== 'tasks' ||
        item.action !== 'update' ||
        !before?.due_date ||
        !Number.isInteger(item.shift_due_days) ||
        Math.abs(item.shift_due_days) > 3650
      )
        throw new Error('只能调整已有任务的截止日期');
      fields.due_date = addDays(before.due_date, item.shift_due_days);
    }
    if (item.action === 'create' && item.table === 'schedules' && !fields.title && fields.task_id) {
      const task = data.tasks.find((entry) => entry.id === fields.task_id);
      if (task) fields.title = task.title;
    }
    if (item.action === 'archive' || item.action === 'restore') {
      if (!['tasks', 'projects'].includes(item.table))
        throw new Error('只有任务和项目可以归档或恢复');
      fields.archived_at = item.action === 'archive' ? timestamp : null;
    }
    const record = saveRecord(data, item.table, {
      ...defaults[item.table],
      ...before,
      ...fields,
      id,
      created_at: before?.created_at ?? timestamp,
      updated_at: timestamp,
    });
    return {
      key: item.key,
      table: item.table,
      action: item.action,
      id,
      before,
      after: row(record),
      affected,
    };
  });
  snapshot(data);
  return { data, preview: previews };
}

export function operation(ws: Workspace, conversationId: string, id: string, revision?: number) {
  const op = ws.operations.find(
    (item) => item.id === id && item.conversation_id === conversationId,
  );
  if (!op || (revision !== undefined && revision !== op.revision))
    throw new Error('操作已变化，请使用最新预览');
  return op;
}

export function amendActions(previous: AgentAction[], args: Record<string, unknown>): AgentAction[] {
  const actions = structuredClone(previous);
  const remove = Array.isArray(args.remove_keys) ? args.remove_keys : [];
  for (const key of remove) {
    if (!actions.some((item) => item.key === key)) throw new Error('要移除的步骤不存在');
  }
  const remaining = actions.filter((item) => !remove.includes(item.key));
  for (const patch of Array.isArray(args.patches) ? args.patches : []) {
    const action = remaining.find((item) => item.key === patch?.key);
    if (!action) throw new Error('要修改的步骤不存在');
    action.fields = { ...action.fields, ...patch.fields };
    if (patch.shift_due_days !== undefined) {
      action.shift_due_days = patch.shift_due_days;
      delete action.fields?.due_date;
    } else if (Object.hasOwn(patch.fields ?? {}, 'due_date')) {
      delete action.shift_due_days;
    }
  }
  return [...remaining, ...(Array.isArray(args.add_actions) ? args.add_actions : [])];
}

function ensureOpen(op: AgentOperation) {
  if (op.state === 'applied' || op.state === 'cancelled') throw new Error('这项操作已结束');
}

function present(
  ws: Workspace,
  op: AgentOperation,
  messageId: string,
  reason: OperationPresentation['reason'],
) {
  ws.presentations.push({
    sequence: (ws.presentations.at(-1)?.sequence ?? 0) + 1,
    operation_id: op.id,
    message_id: messageId,
    revision: op.revision,
    reason,
  });
}

export function prepare(
  ws: Workspace,
  conversationId: string,
  messageId: string,
  title: string,
  actions: AgentAction[],
) {
  const { preview } = planOperations(ws.data, actions);
  const stamp = now();
  const op: AgentOperation = {
    id: crypto.randomUUID(),
    conversation_id: conversationId,
    message_id: messageId,
    title: title.trim().slice(0, 120) || '工作台操作',
    actions,
    preview,
    state: 'pending',
    revision: 0,
    receipt: null,
    created_at: stamp,
    updated_at: stamp,
  };
  ws.operations.push(op);
  present(ws, op, messageId, 'create');
  return op;
}

export function revise(
  ws: Workspace,
  op: AgentOperation,
  title: string,
  actions: AgentAction[],
  messageId?: string,
) {
  ensureOpen(op);
  Object.assign(op, {
    title: title.trim().slice(0, 120) || op.title,
    actions,
    preview: planOperations(ws.data, actions, op.preview).preview,
    revision: op.revision + 1,
    updated_at: now(),
  });
  if (messageId) present(ws, op, messageId, 'revise');
  return op;
}

export function transition(ws: Workspace, op: AgentOperation, state: string, messageId?: string) {
  ensureOpen(op);
  if (!['pending', 'paused', 'cancelled'].includes(state)) throw new Error('无效的操作状态');
  Object.assign(op, { state, revision: op.revision + 1, updated_at: now() });
  if (messageId) present(ws, op, messageId, 'state');
  return op;
}

export function presentOperation(ws: Workspace, op: AgentOperation, messageId: string) {
  present(ws, op, messageId, 'present');
  return op;
}

export function replace(
  ws: Workspace,
  previous: AgentOperation,
  title: string,
  actions: AgentAction[],
  messageId: string,
) {
  ensureOpen(previous);
  const next = prepare(ws, previous.conversation_id, messageId, title, actions);
  transition(ws, previous, 'cancelled');
  previous.superseded_by = next.id;
  return next;
}

export function apply(ws: Workspace, op: AgentOperation) {
  if (op.state !== 'pending') throw new Error('只有待确认的操作可以执行');
  const result = planOperations(ws.data, op.actions, op.preview);
  const basis = (items: OperationItem[]) =>
    items.map(({ id, before, affected }) => ({ id, before, affected }));
  if (JSON.stringify(basis(result.preview)) !== JSON.stringify(basis(op.preview)))
    throw new Error('记录在预览后已变化，请重新生成预览');
  ws.data = result.data;
  const count = result.preview.length;
  const receipt = {
    count,
    applied_at: now(),
    records: result.preview.map(({ id, table, action }) => ({ id, table, action })),
  };
  Object.assign(op, { state: 'applied', receipt, revision: op.revision + 1, updated_at: now() });
  return receipt;
}

function taskFacts(data: Data, task: Task, today: string, time: string) {
  const plans = data.schedules.filter((value) => value.task_id === task.id);
  const done = plans.filter((value) => value.completed_at).length;
  return {
    overdue: Boolean(
      task.due_date &&
        task.status !== 'done' &&
        (task.due_date < today ||
          (task.due_date === today && task.due_time && task.due_time < time)),
    ),
    days_until_due: task.due_date ? dayDistance(task.due_date, today) : null,
    schedule_total: plans.length,
    schedule_pending: plans.length - done,
    schedule_completed: done,
    task_complete: task.status === 'done',
  };
}

export function query(ws: Workspace, args: Record<string, unknown>, today: string, time: string) {
  const table = readTable(args.table);
  const active = activeData(ws.data);
  const source = args.scope === 'all' || args.scope === 'archived' ? ws.data : active;
  const activeIds = new Set(active[table].map((record) => record.id));
  const keyword = typeof args.search === 'string' ? args.search.trim().toLowerCase() : '';
  const matches = source[table].filter((record) => {
    const item = row(record);
    const date = item.date ?? item.due_date ?? item.end_date;
    return (
      (args.scope !== 'archived' || !activeIds.has(record.id)) &&
      (!keyword || `${item.title} ${item.notes ?? ''}`.toLowerCase().includes(keyword)) &&
      (!Array.isArray(args.ids) || args.ids.includes(item.id)) &&
      (!args.status ||
        (args.status === 'unfinished'
          ? item.status && item.status !== 'done'
          : item.status === args.status)) &&
      (!args.execution ||
        args.execution === 'all' ||
        (table === 'schedules' &&
          (args.execution === 'completed') === Boolean(item.completed_at))) &&
      (!args.project_id || item.project_id === args.project_id) &&
      (!args.stage_id || item.stage_id === args.stage_id) &&
      (!args.task_id || item.task_id === args.task_id) &&
      (!args.date_from || (date && date >= String(args.date_from))) &&
      (!args.date_to ||
        ((item.start_date ?? date) && (item.start_date ?? date)! <= String(args.date_to))) &&
      (typeof args.overdue !== 'boolean' ||
        (table === 'tasks' &&
          taskFacts(source, record as Task, today, time).overdue === args.overdue))
    );
  });
  const offset = Math.max(0, Math.trunc(Number(args.offset) || 0)),
    count = Math.min(100, Math.max(1, Math.trunc(Number(args.limit) || 30)));
  const records = matches.slice(offset, offset + count).map((record) => {
    if (table === 'schedules')
      return { ...record, execution_state: row(record).completed_at ? 'completed' : 'pending' };
    if (table === 'tasks')
      return { ...record, facts: taskFacts(source, record as Task, today, time) };
    return record;
  });
  return {
    table,
    records,
    total: matches.length,
    returned: records.length,
    has_more: offset + records.length < matches.length,
    as_of: now(),
  };
}

export function workload(
  ws: Workspace,
  args: Record<string, unknown>,
  today: string,
  time: string,
) {
  const from = String(args.date_from ?? ''),
    to = String(args.date_to ?? '');
  const distance = validDate(from) && validDate(to) ? dayDistance(to, from) : -1;
  if (distance < 0 || distance > 61) throw new Error('请选择 1 至 62 天的日期范围');
  const data = activeData(ws.data);
  const unfinished = data.tasks.filter((item) => item.status !== 'done');
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const days = Array.from({ length: distance + 1 }, (_, index) => {
    const date = addDays(from, index);
    const schedules = data.schedules.filter((item) => item.date === date);
    const pending = schedules.filter((item) => !item.completed_at);
    return {
      date,
      schedules,
      pending_schedules: pending.length,
      completed_schedules: schedules.length - pending.length,
      exact_scheduled_minutes: pending.reduce(
        (sum, item) =>
          sum +
          (item.start_time && item.end_time
            ? minutes(item.end_time) - minutes(item.start_time)
            : 0),
        0,
      ),
      due_tasks: unfinished.filter((item) => item.due_date === date),
      events: data.events.filter((item) => item.date === date),
      stages: data.stages.filter((item) => item.start_date <= date && item.end_date >= date),
    };
  });
  return {
    days,
    backlog: {
      unfinished_tasks: unfinished
        .slice(0, 100)
        .map((task) => ({ ...task, facts: taskFacts(data, task, today, time) })),
      past_pending_schedules: data.schedules
        .filter((item) => item.date < today && !item.completed_at)
        .slice(0, 100),
    },
    as_of: now(),
    caution:
      '精确安排时长逐条相加，重叠区间可能重复计入。模糊时段和无结束时间的安排不计时长。日历空白不等于完全空闲。',
  };
}

export function calculateDates(items: unknown) {
  if (!Array.isArray(items) || items.length > 50) throw new Error('一次最多计算 50 个日期');
  const dates = items.map((item) => {
    const original = item?.date,
      days = item?.add_days;
    if (
      typeof original !== 'string' ||
      !validDate(original) ||
      !Number.isInteger(days) ||
      Math.abs(days) > 3650
    )
      throw new Error('请输入有效日期，偏移天数须在 ±3650 以内');
    const result = addDays(original, days);
    if (!validDate(result)) throw new Error('日期超出范围');
    return { original, add_days: days, result };
  });
  return { dates, business_changes: false };
}
