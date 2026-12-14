type Base = { id: string; archived_at?: string | null };
type Workspace = {
  schedules: (Base & {
    task_id?: string | null;
    completed_at?: string | null;
    date: string;
    period: string;
    end_date?:string;
    start_time: string | null;
    end_time: string | null;
  })[];
  tasks: (Base & {
    project_id: string | null;
    status: string;
    due_date: string | null;
    due_time: string | null;
  })[];
  projects: Base[];
  stages: { project_id: string; end_date: string }[];
};
export function wall(now: Date, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const value = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    dateStyle: 'short',
    timeStyle: 'medium',
    hourCycle: 'h23',
  }).format(now);
  return Date.parse(value.replace(' ', 'T') + 'Z');
}
export function scheduleSlot(s: Workspace['schedules'][number]) {
  return [s.id, s.date, s.period, s.start_time, s.end_time,...(s.end_date?[s.end_date]:[])].join('/');
}
export function reminders<T extends Workspace>(data: T, now: number) {
  const rows: {
    kind: 'schedule' | 'deadline' | 'project';
    id: string;
    slot: string;
    date: string;
    at: number;
    late: boolean;
    trigger: number;
  }[] = [];
  function add(
    kind: (typeof rows)[number]['kind'],
    id: string,
    slot: string,
    date: string,
    end: string,
    start?: string,
    endDate=date,
  ) {
    const stamp = (time: string) => Date.parse(date + 'T' + time + ':00Z');
    const at = Date.parse(endDate+'T'+end+':00Z'),
      late = now >= at;
    const trigger = late
      ? at
      : kind === 'deadline'
        ? at - 86400000
        : start
          ? stamp(start) - 900000
          : Infinity;
    if (now >= trigger && (late || !start || now < stamp(start)))
      rows.push({ kind, id, slot, date, at, late, trigger });
  }
  const projects = data.projects.filter((p) => !p.archived_at);
  const ids = new Set(projects.map((p) => p.id));
  const tasks = data.tasks.filter(
    (t) => !t.archived_at && (!t.project_id || ids.has(t.project_id)),
  );
  const tids = new Set(tasks.map((t) => t.id));
  for (const s of data.schedules) {
    if (s.completed_at || (s.task_id && !tids.has(s.task_id))) continue;
    add(
      'schedule',
      s.id,
      scheduleSlot(s),
      s.date,
      s.end_time ??
        (s.period === 'morning' ? '12:00' : s.period === 'afternoon' ? '18:00' : '24:00'),
      s.start_time ?? undefined,
      s.end_date,
    );
  }
  for (const t of tasks)
    if (t.status !== 'done' && t.due_date)
      add(
        'deadline',
        t.id,
        [t.id, t.due_date, t.due_time].join('/'),
        t.due_date,
        t.due_time ?? '24:00',
      );
  for (const p of projects) {
    const date = data.stages
      .filter((s) => s.project_id === p.id)
      .map((s) => s.end_date)
      .sort()
      .pop();
    const linked = tasks.filter((t) => t.project_id === p.id);
    if (date && (!linked.length || linked.some((t) => t.status !== 'done')))
      add('project', p.id, p.id + '/' + date, date, '24:00');
  }
  return rows.sort((a, b) => (a.late && b.late ? b.at - a.at : a.at - b.at));
}
