type Base = { id: string; archived_at?: string | null };
type Workspace = {
  schedules: (Base & {
    task_id?: string | null;
    completed_at?: string | null;
    date: string;
    period: string;
    end_date?: string;
    reminder?:string|null;
    repeat_stop?:string|null;
    alerts?: string | null;
    leave_minutes?: string | null;
    start_time: string | null;
    end_time: string | null;
  })[];
  tasks: (Base & {
    project_id: string | null;
    status: string;
    priority?: string;
    urgency?: string | null;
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
  return [
    s.id,
    s.date,
    s.period,
    s.start_time,
    s.end_time,
    ...(s.reminder?['point']:[]),
    ...(s.end_date ? [s.end_date] : []),
  ].join('/');
}
export function reminders<T extends Workspace>(data: T, now: number, defaults = '15,-1') {
  const rows: {
    kind: 'schedule' | 'deadline' | 'project';
    id: string;
    slot: string;
    date: string;
    at: number;
    late: boolean;
    trigger: number;
    reason?: string;
    point?:boolean;
    sendKey?: string;
  }[] = [];
  function add(
    kind: (typeof rows)[number]['kind'],
    id: string,
    slot: string,
    date: string,
    end: string,
    start?: string,
    endDate = date,
    schedule?: Workspace['schedules'][number],
    advance = 24,
  ) {
    const stamp = (time: string) => Date.parse(date + 'T' + time + ':00Z');
    const at = Date.parse(endDate + 'T' + end + ':00Z'),
      late = now >= at;
    if (schedule) {
      if(schedule.reminder&&start){
        const due=stamp(start)
        const pace=[5,10,15,30,60].includes(Number(schedule.reminder))?Number(schedule.reminder)*60000:0
        const stop=schedule.repeat_stop??'3'
        const limit=stop==='done'?Infinity:stop.includes(':')&&pace?Math.max(0,Math.floor((stamp(stop)-due)/pace)):['1','3','5'].includes(stop)?Number(stop):3
        const index=pace?Math.max(0,Math.min(limit,Math.floor((now-due)/pace))):0
        const advance=(schedule.alerts??'').split(',').map(Number).filter(n=>n>0&&n<=10080&&now>=due-n*60000).sort((a,b)=>a-b)[0]
        if(now<due&&!advance)return
        const trigger=now<due?due-advance*60000:due+index*pace
        rows.push({kind,id,slot,date,point:true,at:due,late:now>=due,trigger,
         reason:now<due?'提前 '+advance+' 分钟':index?'再次提醒':'提醒事项',
         sendKey:slot+':'+trigger})
        return
      }
      const raw = schedule.alerts ?? defaults;
      const offsets = typeof raw === 'string' && raw ? raw.split(',').map(Number) : [];
      if (late && offsets.includes(-1)) {
        rows.push({ kind, id, slot, date, at, late, trigger: at });
        return;
      }
      if (!start) return;
      const begins = stamp(start),
        leave = Number(schedule.leave_minutes);
      const times = [...new Set([...offsets, ...(leave > 0 ? [leave] : [])])]
        .filter(
          (n) =>
            Number.isInteger(n) &&
            n >= 0 &&
            n <= 10080 &&
            now >= begins - n * 60000 &&
            (n === 0 ? now < Math.min(begins + 600000, at) : now < begins),
        )
        .sort((a, b) => a - b);
      if (!times.length) return;
      const n = times[0];
      const reason =
        n === leave && leave > 0
          ? '该出发了'
          : n === 0
            ? '日程开始'
            : n === 1440
              ? '明天此时开始'
              : '提前 ' + n + ' 分钟';
      rows.push({
        kind,
        id,
        slot,
        date,
        at,
        late: false,
        trigger: begins - n * 60000,
        reason,
        sendKey: slot + ':' + (n === 15 ? 'false' : 'lead' + n),
      });
      return;
    }
    const trigger = late
      ? at
      : kind === 'deadline'
        ? at - advance * 3600000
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

  for (const s of data.schedules) {
    if (s.completed_at) continue;
    add(
      'schedule',
      s.id,
      scheduleSlot(s),
      s.date,
      s.end_time ??
        (s.period === 'morning' ? '12:00' : s.period === 'afternoon' ? '18:00' : '24:00'),
      s.start_time ?? undefined,
      s.end_date,
      s,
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
        undefined,
        t.due_date,
        undefined,
        t.priority === 'high' ? (t.urgency === 'urgent' ? 48 : 36) : t.priority === 'low' ? 6 : 24,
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
