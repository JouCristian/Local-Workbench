import {
  schemas,
  workspaceDataSchema,
  type Data,
  type Table,
  type Tables,
} from '../../src/domain/model';
import { activeData, assertNoDuplicate } from '../../src/domain/records';

export type WorkspaceChange =
  | { [K in Table]: { table: K; record: Tables[K]; expected?: string } }[Table]
  | { table: Table; id: string; expected: string };

export function applyWorkspaceChanges(data: Data, changes: WorkspaceChange[]): Data {
  const next = structuredClone(data);
  for (const change of changes) {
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
      change.table === 'schedules' &&
      change.record.task_id &&
      !activeData(next).tasks.some(({ id }) => id === change.record.task_id)
    )
      throw new Error('所选任务已删除或归档。');
    if (index < 0) rows.push(record);
    else rows[index] = record;
  }
  return workspaceDataSchema.parse(next);
}
