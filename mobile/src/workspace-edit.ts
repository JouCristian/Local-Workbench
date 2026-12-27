import {
  schemas,
  workspaceDataSchema,
  type Data,
  type Schedule,
  type Table,
  type Tables,
} from '../../src/domain/model';
import { activeData, assertNoDuplicate, scheduleIdentity } from '../../src/domain/records';

type ScheduleVersion = Pick<Schedule, 'id' | 'updated_at'>;
type TaskSchedulesChange = {
  taskId: string;
  plans: Schedule[];
  expected: ScheduleVersion[];
  attaching: ScheduleVersion[];
};

export type WorkspaceChange =
  | { [K in Table]: { table: K; record: Tables[K]; checkedScheduleVersions?:string; expected?: string } }[Table]
  | { table: Table; id: string; expected: string }
  | TaskSchedulesChange;

function saveTaskSchedules(data: Data, { taskId, plans, expected, attaching }: TaskSchedulesChange) {
  if (!activeData(data).tasks.some(({ id }) => id === taskId))
    throw new Error('任务已删除或归档。');
  const existing = new Map(data.schedules.map((item) => [item.id, item]));
  const versions = new Map(expected.map(({ id, updated_at }) => [id, updated_at]));
  const linked = data.schedules.filter(({ task_id }) => task_id === taskId);
  if (linked.length !== versions.size || linked.some(({ id, updated_at }) => versions.get(id) !== updated_at))
    throw new Error('关联日程已在其他设备变更，请关闭后重新打开。');

  const attachments = new Map(attaching.map(({ id, updated_at }) => [id, updated_at]));
  const ids = new Set<string>();
  const slots = new Set<string>();
  const saved = plans.map((input) => {
    const plan = schemas.schedules.parse(input);
    const prior = existing.get(plan.id);
    const slot = scheduleIdentity(plan);
    if (plan.task_id !== taskId || ids.has(plan.id)) throw new Error('日程关联无效。');
    if (slots.has(slot)) throw new Error('同一任务在同一天、同一时段已有安排。');
    if (attachments.has(plan.id)) {
      if (!prior || prior.task_id || prior.updated_at !== attachments.get(plan.id))
        throw new Error('所选日程已在其他设备变更，请关闭后重新打开。');
    } else if (prior && prior.task_id !== taskId) {
      throw new Error('日程已被其他任务使用。');
    }
    ids.add(plan.id);
    slots.add(slot);
    if (prior && (['title', 'notes', 'date', 'period', 'start_time', 'end_time', 'task_id'] as const)
      .every((field) => prior[field] === plan[field])) return prior;
    return { ...plan, created_at: prior?.created_at ?? plan.created_at, completed_at: prior?.completed_at ?? null };
  });
  data.schedules = data.schedules.filter((item) => item.task_id !== taskId && !ids.has(item.id)).concat(saved);
}

export function applyWorkspaceChanges(data: Data, changes: WorkspaceChange[]): Data {
  const next = structuredClone(data);
  for (const change of changes) {
    if ('plans' in change) {
      saveTaskSchedules(next, change);
      continue;
    }
    const { table, expected } = change;
    const rows: Tables[Table][] = next[table];
    const id = 'record' in change ? change.record.id : change.id;
    const index = rows.findIndex((row) => row.id === id);
    const existing = rows[index];
    if ('record' in change && existing && expected === undefined) {
      const { updated_at: _previous, created_at: _created, ...previous } = existing;
      const {
        updated_at: _next,
        created_at: _new,
        ...requested
      } = schemas[table].parse(change.record);
      if (JSON.stringify(previous) === JSON.stringify(requested)) continue;
    }
    if (existing?.updated_at !== expected || (!existing && !('record' in change)))
      throw new Error('这条记录已在其他设备变更，请关闭编辑后重新打开。');
    if (!('record' in change)) {
      rows.splice(index, 1);
      // Windows deletes the execution plans together with their task.
      if (table === 'tasks') next.schedules = next.schedules.filter((row) => row.task_id !== id);
      continue;
    }
    const record = schemas[table].parse(change.record);
    if (change.table === 'tasks' || change.table === 'schedules')
      assertNoDuplicate(next, table, change.record);
    if (
      change.table === 'tasks' &&
      !change.record.archived_at &&
      change.record.project_id &&
      !activeData(next).projects.some(({ id }) => id === change.record.project_id)
    )
      throw new Error('所选项目已删除或归档。');
    if (
      change.table === 'stages' &&
      !next.projects.some(({ id, archived_at }) => id === change.record.project_id && !archived_at)
    )
      throw new Error('所选项目已删除或归档。');
    if (
      change.table === 'schedules' &&
      change.record.task_id &&
      !(existing && 'task_id' in existing && existing.task_id === change.record.task_id) &&
      !activeData(next).tasks.some(({ id }) => id === change.record.task_id)
    )
      throw new Error('所选任务已删除或归档。');
    if (index < 0) rows.push(record);
    else rows[index] = record;
  }
  return workspaceDataSchema.parse(next);
}
