import { readFocusRecords } from './focus-records';
import { addDays, localDate, calendarDate } from '../../src/domain/dates';
import type { Data, Task, Schedule } from '../../src/domain/model';
import { metrics } from './day-metrics';
import { scheduleSlot } from '../../supabase/functions/workbench-reminders/rules';
import { uniqueSchedules } from '../../src/domain/records';

type Ledger = Record<string, { actual?: number; delays?: number }>;
const key = (uid: string) => 'wb:growth:v1:' + uid;
export function ledger(uid: string): Ledger {
  const log = rawLedger(uid);
  try {
    const remote = localStorage.getItem('wb:remainder:' + uid);
    const totals: Record<string, number> = remote ? JSON.parse(remote) : {};
    if (!remote) {
      for (const [d, v] of Object.entries(log)) if (v.actual != null) totals[d] = v.actual;
      for (const row of readFocusRecords(uid, true))
        for (const m of row.minutes) totals[m.day] = Math.max(0, (totals[m.day] ?? 0) - m.minutes);
    }
    for (const v of Object.values(log)) delete v.actual;
    for (const row of readFocusRecords(uid))
      for (const m of row.minutes) totals[m.day] = (totals[m.day] ?? 0) + m.minutes;
    for (const [d, n] of Object.entries(totals)) (log[d] ??= {}).actual = n;
  } catch {}
  return log;
}
export function rawLedger(uid: string): Ledger {
  try {
    return JSON.parse(localStorage.getItem(key(uid)) || '{}') ?? {};
  } catch {
    return {};
  }
}
export function logTime(uid: string, date: string, actual?: number) {
  const log = rawLedger(uid);
  log[date] = { ...log[date], actual };
  localStorage.setItem(key(uid), JSON.stringify(log));
}
export function recordDeferrals(uid: string, before: Task[], after: Task[]) {
  try {
    const old = new Map(before.map((t) => [t.id, t]));
    const count = after.filter((t) => {
      const a = old.get(t.id);
      return (
        a?.due_date &&
        t.due_date &&
        t.due_date + 'T' + (t.due_time || '23:59') > a.due_date + 'T' + (a.due_time || '23:59')
      );
    }).length;
    if (!count) return;
    const log = rawLedger(uid),
      day = localDate();
    log[day] = { ...log[day], delays: (log[day]?.delays ?? 0) + count };
    localStorage.setItem(key(uid), JSON.stringify(log));
  } catch {
    /* Statistics must never invalidate a successful cloud write. */
  }
}
export const periods = ['日', '周', '月', '年'];
export function bounds(day: string, period: number) {
  const d = calendarDate(day),
    start =
      period === 0
        ? day
        : period === 1
          ? addDays(day, -((d.getDay() + 6) % 7))
          : period === 2
            ? day.slice(0, 7) + '-01'
            : day.slice(0, 4) + '-01-01';
  return [start, shift(start, period, 1)];
}
export function shift(day: string, period: number, n: number) {
  if (period < 2) return addDays(day, n * (period ? 7 : 1));
  const d = calendarDate(day);
  d.setDate(1);
  d.setMonth(d.getMonth() + n * (period === 2 ? 1 : 12));
  return localDate(d);
}
const mins = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
export function completionDates(uid: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem('wb:completed:' + uid) || '{}') ?? {};
  } catch {
    return {};
  }
}
export function statsTasks(
  tasks: Task[],
  events: Schedule[],
  date: string,
  completed: Record<string, string>,
) {
  const linked = new Set(events.filter(s=>!s.reminder).map((s) => s.task_id));
  return tasks.filter((t) => {
    const day = t.status === 'done' && (completed[t.id] || t.due_date);
    return day ? day === date : t.due_date === date || linked.has(t.id);
  });
}
export function analyze(
  data: Data,
  marks: Record<string, string | undefined>,
  uid: string,
  day: string,
  period: number,
  today: string,
  weekStart?: string,
) {
  const [start, end] =
    period === 1 && weekStart ? [weekStart, addDays(weekStart, 7)] : bounds(day, period);
  const first = start,
    last = end;
  const tasks = new Map(data.tasks.map((t) => [t.id, t])),
    projects = new Map(data.projects.map((p) => [p.id, p.title]));
  const days = new Map<string, { events: Schedule[]; tasks: Set<Task> }>();
  for (let d = first; d < last; d = addDays(d, 1)) days.set(d, { events: [], tasks: new Set() });
  const completed = completionDates(uid);
  for (const t of data.tasks) {
    const date = (t.status === 'done' && completed[t.id]) || t.due_date;
    if (date) days.get(date)?.tasks.add(t);
  }
  const points={done:0,waiting:0,skipped:0}
  for (const s of uniqueSchedules(data.schedules)) {
    if(s.reminder){
      const mark=marks[scheduleSlot(s)]
      if(s.date>=start&&s.date<end&&mark!=='cancel'){
       if(s.completed_at)points.done++
       else if(mark==='skip')points.skipped++
       else points.waiting++
      }
      continue
    }
    if (['skip', 'cancel'].includes(marks[scheduleSlot(s)] || '')) continue;
    const until = s.end_date ?? s.date;
    for (let d = s.date < first ? first : s.date; d <= until && d < last; d = addDays(d, 1)) {
      if (d !== s.date && d === until && s.end_time === '00:00') break;
      const group = days.get(d)!;
      group.events.push(s);
      const t = s.task_id && tasks.get(s.task_id);
      if (t && (t.status !== 'done' || !(completed[t.id] || t.due_date))) group.tasks.add(t);
    }
  }
  const log = ledger(uid),
    byProject = new Map<string, number>(),
    categories = new Map<string, number>();
  const add = (map: Map<string, number>, k: string, n: number) => map.set(k, (map.get(k) ?? 0) + n);

  const schedules = new Map(data.schedules.map((s) => [s.id, s]));
  for (const r of readFocusRecords(uid)) {
    const task = r.taskId ?? schedules.get(r.scheduleId)?.task_id;
    const id = r.projectId ?? (task ? tasks.get(task)?.project_id : null);
    if (!id) continue;
    for (const m of r.minutes)
      if (m.day >= first && m.day < last) add(byProject, projects.get(id) ?? '历史项目', m.minutes);
  }
  const counts = new Map<string, number>();
  const mark = (d: string) => {
    if (d <= today) counts.set(d, (counts.get(d) ?? 0) + 1);
  };
  for (const t of data.tasks) if (t.status === 'done' && completed[t.id]) mark(completed[t.id]);
  for (const event of uniqueSchedules(data.schedules)) {
    if (!event.reminder && event.completed_at && !['skip', 'cancel'].includes(marks[scheduleSlot(event)] || ''))
      mark(localDate(new Date(event.completed_at)));
  }
  const rows = [...days].map(([date, g]) => {
    const m = metrics(date, g.events, [...g.tasks]);
    return { date, ...m, count: counts.get(date) ?? 0, ...log[date] };
  });
  const range = rows.filter((r) => r.date >= start && r.date < end);
  const events = new Set<Schedule>(),
    work = new Set<Task>();
  let planned = 0,
    used = 0,
    actual = 0,
    paired = 0,
    delta = 0,
    logged = 0,
    delays = 0,
    run = 0,
    best = 0;
  for (const row of range) {
    const g = days.get(row.date)!;
    let allocated = 0;
    // First start wins when several categories reserve the same minute.
    for (const s of [...g.events].sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.start_time || '').localeCompare(b.start_time || '') ||
        a.id.localeCompare(b.id),
    )) {
      events.add(s);
      if (!s.start_time || !s.end_time) continue;
      const start = row.date > s.date ? 0 : mins(s.start_time);
      const end = row.date < (s.end_date ?? s.date) ? 1440 : mins(s.end_time);
      const t = s.task_id ? tasks.get(s.task_id) : undefined;
      const project = t?.project_id && projects.get(t.project_id);
      const n = Math.max(0, end - Math.max(start, allocated));
      allocated = Math.max(allocated, end);

      if (n) add(categories, project ? '项目' : t ? '独立任务' : '独立日程', n);
    }
    g.tasks.forEach((t) => work.add(t));
    planned += row.planned;
    used += row.used;
    delays += row.delays ?? 0;
    if (row.actual != null) {
      logged++;
      actual += row.actual;
      paired += row.planned;
      delta += Math.abs(row.actual - row.planned);
    }
    if (row.date <= today) {
      run = row.count ? run + 1 : 0;
      best = Math.max(best, run);
    }
  }
  const summary = {
    events: events.size,
    finished: [...events].filter((s) => s.completed_at).length,
    tasks: work.size,
    checked: [...work].filter((t) => t.status === 'done').length,
    planned,
    used,
    due: 0,
  };
  return {
    start,
    end,
    range,points,
    year: period === 3 ? rows : [],
    summary,
    delays,
    best,
    logged,
    actual,
    paired,
    accuracy: paired ? Math.max(0, Math.round(100 * (1 - delta / paired))) : null,
    projects: [...byProject].sort((a, b) => b[1] - a[1]),
    categories: [...categories],
  };
}
