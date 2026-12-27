import {
  accentSchema,
  readLayout,
  layoutSchema,
  type Accent,
  type DashboardLayout,
  type ThemePreference,
} from '../domain/preferences';
import { assertNoDuplicate, RecordConflict } from '../domain/records';
import { sessionInvoke as invoke, workspaceRead, workspaceWrite } from './session';
import {
  emptyData,
  schemas,
  snapshotSchema,
  type Data,
  type Table,
  type Tables,
  type Snapshot,
  type Schedule,
} from '../domain/model';

export type TaskBatchAction = 'complete' | 'reopen' | 'archive' | 'restore' | 'delete';
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(action: () => Promise<T>): Promise<T> {
  const next = queue.then(action);
  queue = next.catch(() => {});
  return next;
}
export const repository = {
  setScheduleCompletion(
    schedule: Schedule,
    completed: boolean,
    completeTask = false,
    taskUpdatedAt: string | null = null,
  ): Promise<void> {
    return serialized(async () => {
      return invoke('set_schedule_completion', {
        id: schedule.id,
        completed,
        expectedUpdatedAt: schedule.updated_at,
        expectedTaskId: schedule.task_id,
        completeTask,
        expectedTaskUpdatedAt: taskUpdatedAt,
      });
    });
  },
  async preferences(): Promise<{ accent: Accent; layout: DashboardLayout }> {
    const rows = await workspaceRead<{ key: string; value: string }[]>('preferences');
    const values = Object.fromEntries(rows.map((row) => [row.key, row.value]));
    const accent = accentSchema.safeParse(values.accent);
    return {
      accent: accent.success ? accent.data : 'blue',
      layout: readLayout(values['dashboard-layout']),
    };
  },
  setAccent(value: Accent): Promise<void> {
    const parsed = accentSchema.parse(value);
    return serialized(async () => {
      await workspaceWrite('accent', [parsed]);
    });
  },
  setDashboardLayout(value: DashboardLayout): Promise<void> {
    const parsed = layoutSchema.parse(value);
    return serialized(async () => {
      await workspaceWrite('dashboard_layout', [JSON.stringify(parsed)]);
    });
  },
  saveTaskSchedules(
    taskId: string,
    plans: Schedule[],
    expected: Pick<Schedule, 'id' | 'updated_at'>[],
  ): Promise<number> {
    return serialized(async () => {
      const parsed = plans.map((plan) => schemas.schedules.parse(plan));
      const data = await this.load();
      data.schedules = data.schedules.filter((plan) => plan.task_id !== taskId);
      for (const plan of parsed) {
        if (plan.task_id !== taskId) throw new Error('日程不属于当前任务');
        assertNoDuplicate(data, 'schedules', plan);
        data.schedules.push(plan);
      }
      return invoke<number>('save_task_schedules', { taskId, plans: parsed, expected });
    });
  },
  async load(): Promise<Data> {
    const names = Object.keys(emptyData) as Table[];
    const rows = await Promise.all(names.map((name) => workspaceRead<Record<string, unknown>[]>(name)));
    const result = Object.fromEntries(
      names.map((name, i) => [
        name,
        name === 'schedules'
          ? rows[i].map((row) => {
              const next = { ...row };
              if (next.end_date === null) delete next.end_date;
              if (next.place === null) next.place = '';
              if (next.address === null) next.address = '';
              return next;
            })
          : rows[i],
      ]),
    );
    return result as Data;
  },
  save<K extends Table>(table: K, record: Tables[K]): Promise<void> {
    return serialized(async () => {
      const parsed = schemas[table].parse(record);
      if (table === 'tasks' || table === 'schedules')
        assertNoDuplicate(
          await this.load(),
          table,
          parsed as Tables['tasks'] | Tables['schedules'],
        );
      await invoke('workspace_save', { table, record: parsed });
    });
  },
  remove(table: Table, id: string): Promise<void> {
    return serialized(async () => {
      await invoke('workspace_delete', { table, id });
    });
  },
  batchTasks(ids: string[], action: TaskBatchAction): Promise<number> {
    return serialized(async () => {
      if (action === 'restore') {
        const data = await this.load();
        for (const id of ids) {
          const task = data.tasks.find((t) => t.id === id);
          if (!task) throw new Error('选中任务已不存在，请刷新');
          const restored = { ...task, archived_at: null };
          assertNoDuplicate(data, 'tasks', restored);
          data.tasks = data.tasks.map((t) => (t.id === id ? restored : t));
        }
      }
      return invoke<number>('batch_tasks', { ids, action });
    });
  },
  async theme(): Promise<ThemePreference> {
    const rows = await workspaceRead<{ value: string }[]>('theme');
    const value = rows[0]?.value;
    return value === 'light' || value === 'dark' ? value : 'system';
  },
  async fontScale(): Promise<string> {
    const rows = await workspaceRead<{ value: string }[]>('font_scale');
    return ['compact', 'standard', 'large'].includes(rows[0]?.value) ? rows[0].value : 'standard';
  },
  setFontScale(value: string): Promise<void> {
    if (!['compact', 'standard', 'large'].includes(value))
      return Promise.reject(new Error('无效的字体大小'));
    return serialized(async () => {
      await workspaceWrite('font_scale', [value]);
    });
  },
  setTheme(value: ThemePreference): Promise<void> {
    return serialized(async () => {
      await workspaceWrite('theme', [value]);
    });
  },
  async snapshot(): Promise<Snapshot> {
    await queue;
    return snapshotSchema.parse({
      format: 'local-workbench',
      version: 1,
      exported_at: new Date().toISOString(),
      ...(await this.load()),
    });
  },
  restore(snapshot: Snapshot): Promise<string> {
    return serialized(async () => {
      return invoke<string>('restore_snapshot', { snapshot: snapshotSchema.parse(snapshot) });
    });
  },
  readBackup(path: string): Promise<string> {
    return invoke<string>('workspace_read_backup', { path });
  },
  writeBackup(path: string): Promise<void> {
    return invoke<void>('workspace_write_backup', { path });
  },
  directory(): Promise<string> {
    return invoke<string>('data_directory');
  },
};
