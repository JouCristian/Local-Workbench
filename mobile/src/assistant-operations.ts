import { guardAssistantTimes } from './agenda-planning';
import { z } from 'zod';
import { addDays } from '../../src/domain/dates';
import {
  emptyData,
  schemas,
  validDate,
  type Data,
  type Table,
  type Tables,
} from '../../src/domain/model';
import {calendarWorkspace} from './calendar-workspace';
import { normalizeTitle } from '../../src/domain/records';
import { applyWorkspaceChanges, type WorkspaceChange } from './workspace-edit';
import type { WorkspaceSnapshot } from './cloud-workspace';

export const tableSchema = z.enum(['projects', 'stages', 'tasks', 'schedules', 'events']);
const actionSchema = z.enum(['create', 'update', 'delete', 'archive', 'restore']);
const rowSchema = z.record(z.string(), z.string().nullable());
export const actionInput = z
  .object({
    key: z.string().min(1).max(80),
    table: tableSchema,
    action: actionSchema,
    id: z.uuid().optional(),
    ref: z.string().min(1).max(80).optional(),
    fields: rowSchema.optional(),
    shift_due_days: z.number().int().min(-3650).max(3650).optional(),
  })
  .strict();
export type OperationAction = z.infer<typeof actionInput>;
export const operationItem = z.object({
  key: z.string(),
  table: tableSchema,
  id: z.uuid(),
  action: actionSchema,
  before: rowSchema.nullable(),
  after: rowSchema.nullable(),
  affected: z.boolean().optional(),
});
export const operationSchema = z.object({
  id: z.uuid(),
  submission: z.uuid(),
  revision: z.number().int().positive(),
  base: z.number().int().nonnegative().nullable(),
  title: z.string().max(160),
  state: z.enum([
    'pending',
    'paused',
    'applied',
    'cancelled',
    'submitting',
    'uncertain',
    'conflict',
  ]),
  actions: z.array(actionInput).max(50),
  items: z.array(operationItem).max(250),
  note: z.string().optional(),
});
export type MobileOperation = z.infer<typeof operationSchema>;
type Item = z.infer<typeof operationItem>;

export const businessFields: Record<Table, readonly string[]> = {
  projects: ['title', 'notes'],
  stages: ['title', 'project_id', 'start_date', 'end_date'],
  tasks: ['title', 'notes', 'tint', 'status', 'priority','urgency','estimated_minutes', 'due_date', 'due_time', 'project_id', 'stage_id'],
  schedules: [
    'title',
    'notes',
    'tint','task_id','place','address','leave_minutes','alerts','reminder','repeat_stop',
    'date',
    'period',
    'start_time',
    'end_time',
    'end_date',
    'completed_at',
  ],
  events: ['title', 'notes', 'date', 'kind'],
};
const tables = tableSchema.options;
const relationFields = ['project_id', 'stage_id', 'task_id'];
const defaults = {
  projects: { notes: '', archived_at: null },
  stages: {},
  tasks: {
    notes: '',
    status: 'todo',
    priority: 'medium',
    archived_at: null,
    due_date: null,
    due_time: null,
    project_id: null,
    stage_id: null,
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

export function operationChanges(items: Item[]): WorkspaceChange[] {
  return items.map((item) => {
    const expected = item.before?.updated_at ?? undefined;
    return item.after
      ? ({
          table: item.table,
          record: schemas[item.table].parse(item.after),
          expected,
        } as WorkspaceChange)
      : { table: item.table, id: item.id, expected: expected! };
  });
}

export function prepareOperation(
  snapshot: WorkspaceSnapshot | null,
  title: string,
  actions: OperationAction[],
  previous?: MobileOperation,
  replace = false,
): MobileOperation {
  if (!actions.length || actions.length > 50) throw new Error('一次可预览 1–50 项操作。');
  if (new Set(actions.map(({ key }) => key)).size !== actions.length)
    throw new Error('操作步骤重复。');
  const data = snapshot?.data ?? emptyData;
  const now = new Date().toISOString();
  const aliases = new Map<string, string>();
  const ids = actions.map(({ action, id, ref, key }) => {
    if (action !== 'create') {
      if (!snapshot || !id) throw new Error('修改已有记录前需要查询工作台中的目标。');
      return id;
    }
    if (id) throw new Error('新建记录由程序分配标识。');
    const value = crypto.randomUUID();
    for (const alias of new Set(ref ? [key, ref] : [key])) {
      if (aliases.has(alias)) throw new Error('同组关联名称重复。');
      aliases.set(alias, value);
    }
    return value;
  });
  const created = new Map<string, Tables[Table]>();
  const items: Item[] = [];
  const seen = new Set<string>();
  const add = (
    table: Table,
    id: string,
    key: string,
    action: Item['action'],
    before: Tables[Table] | null,
    after: Tables[Table] | null,
    affected = false,
  ) => {
    const target = `${table}:${id}`;
    if (seen.has(target)) throw new Error('同组操作影响了同一条记录，请合并步骤。');
    seen.add(target);
    items.push({ table, id, key, action, before, after, affected });
  };
  const ordered = actions
    .map((action, i) => ({ ...action, target: ids[i] }))
    .sort((a, b) => {
      const rank = (item: typeof a) =>
        item.action === 'create' ? tables.indexOf(item.table) : tables.length;
      return rank(a) - rank(b);
    });
  for (const { table, action, target, key, fields = {}, shift_due_days } of ordered) {
    const before = data[table].find(({ id }) => id === target) ?? null;
    if (action !== 'create' && !before) throw new Error('目标记录不存在，请重新查询。');
    if ((action === 'archive' || action === 'restore') && table !== 'tasks' && table !== 'projects')
      throw new Error('只有项目和任务支持归档与恢复。');
    if (
      (action === 'delete' || action === 'archive' || action === 'restore') &&
      Object.keys(fields).length
    )
      throw new Error('请将字段修改单独列出。');
    if (
      shift_due_days !== undefined &&
      (table !== 'tasks' || action !== 'update' || 'due_date' in fields)
    )
      throw new Error('顺延只用于已有任务的截止日期。');
    if (action === 'delete') {
      const linkedTasks = new Set(
        data.tasks
          .filter((task) =>
            table === 'tasks'
              ? task.id === target
              : table === 'projects' && task.project_id === target,
          )
          .map(({ id }) => id),
      );
      for (const row of data.schedules.filter((row) => row.task_id && linkedTasks.has(row.task_id)))
        add('schedules', row.id, key, 'delete', row, null, true);
      if (table === 'projects') {
        for (const row of data.tasks.filter((row) => row.project_id === target))
          add('tasks', row.id, key, 'delete', row, null, true);
        for (const row of data.stages.filter((row) => row.project_id === target))
          add('stages', row.id, key, 'delete', row, null, true);
      }
      if (table === 'stages') {
        for (const row of data.tasks.filter((row) => row.stage_id === target))
          add(
            'tasks',
            row.id,
            key,
            'update',
            row,
            { ...row, stage_id: null, updated_at: now },
            true,
          );
      }
      add(table, target, key, action, before, null);
      continue;
    }
    const next: Record<string, string | null | undefined> = {
      ...(before ?? { ...defaults[table], id: target, created_at: now }),
      updated_at: now,
    };
    for (const [field, value] of Object.entries(fields)) {
      if (!businessFields[table].includes(field)) throw new Error(`该记录不支持字段 ${field}。`);
      if(table==='schedules'&&field==='end_date'&&!value){delete next.end_date;continue}
      const related = value && relationFields.includes(field);
      if (related && !snapshot && !aliases.has(value))
        throw new Error('关联已有记录前需要查询工作台。');
      next[field] = related ? (aliases.get(value) ?? value) : value;
    }
    if (action === 'archive' || action === 'restore')
      next.archived_at = action === 'archive' ? now : null;
    if (shift_due_days !== undefined) {
      if (!next.due_date) throw new Error('该任务没有可顺延的截止日期。');
      next.due_date = addDays(next.due_date, shift_due_days);
    }
    if (table === 'schedules' && action === 'create' && next.start_time && !fields.period)
      next.period = 'exact';
    if (table === 'schedules' && action === 'create' && !next.title && next.task_id)
      next.title =
        created.get(next.task_id)?.title ?? data.tasks.find(({ id }) => id === next.task_id)?.title;
    if(table==='tasks'&&next.priority!=='high'&&next.urgency==='urgent'){
      if(fields.urgency==='urgent')next.priority='high';else next.urgency=null
    }
    if(table==='schedules'&&next.reminder){
      next.period='exact'
      if(!next.alerts)next.alerts='0'
      if(next.reminder==='once')next.repeat_stop=null
      if(next.repeat_stop?.includes(':')&&next.start_time&&next.repeat_stop<=next.start_time)throw Error('停止时间应晚于提醒时间')
      if(next.end_time||next.end_date)throw Error('提醒事项只设置时间点，不要设置结束时间。')
    }
    if(table==='schedules'&&(next.period!=='exact'||next.end_date===next.date))delete next.end_date;
    const after = schemas[table].parse(next);
    if (action === 'create') created.set(target, after);
    add(table, target, key, action, before, after);
  }
  if (items.length > 250) throw new Error('本组改动影响超过 250 条记录，请分批处理。');
  const result: Data = applyWorkspaceChanges(data, operationChanges(items));
  const active = calendarWorkspace(result);
  guardAssistantTimes(operationChanges(items), active,data);
  for (const { table, action, id } of items) {
    if (action === 'restore' && !active[table].some((row) => row.id === id))
      throw new Error('请先恢复所属项目。');
    if (table === 'events' && action !== 'delete') {
      const row = result.events.find((event) => event.id === id)!;
      if (
        result.events.some(
          (event) =>
            event.id !== id &&
            event.date === row.date &&
            event.kind === row.kind &&
            normalizeTitle(event.title) === normalizeTitle(row.title),
        )
      )
        throw new Error('该日期已有同类型的同名事件。');
    }
  }
  return operationSchema.parse({
    id: previous && !replace ? previous.id : crypto.randomUUID(),
    submission: crypto.randomUUID(),
    revision: previous && !replace ? previous.revision + 1 : 1,
    base: snapshot?.revision ?? null,
    title,
    state: previous?.state === 'paused' && !replace ? 'paused' : 'pending',
    actions,
    items,
  });
}

export const assistantDateSchema = z.string().refine(validDate, '日期需要使用 YYYY-MM-DD。');
