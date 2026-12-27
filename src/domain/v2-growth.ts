import { addDays, calendarDate, localDate } from './dates';
import type { Data, Schedule, Task } from './model';
import { uniqueSchedules } from './records';
import type { FocusRecord, GrowthBundle } from '../data/v2';
import { isPointReminder, scheduleSlotKey } from './v2-planning';

export function unionIntervals(intervals: [number, number][]): number {
  let end = 0;
  let total = 0;
  for (const [a, b] of [...intervals].sort((x, y) => x[0] - y[0])) {
    total += Math.max(0, b - Math.max(end, a));
    end = Math.max(end, b);
  }
  return total;
}

const hhmmToMins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export type DayMetricRow = {
  date: string;
  events: number;
  finished: number;
  tasks: number;
  checked: number;
  planned: number;
  used: number;
  actual: number | null;
  delays: number;
  count: number;
};

export function dayMetrics(day: string, schedules: Schedule[], tasks: Task[]) {
  const normal = schedules.filter((s) => !isPointReminder(s));
  const all: [number, number][] = [];
  const done: [number, number][] = [];
  for (const s of normal) {
    if (s.period !== 'exact' || !s.start_time || !s.end_time) continue;
    const a = s.date < day ? 0 : hhmmToMins(s.start_time);
    const b = (s.end_date ?? s.date) > day ? 1440 : hhmmToMins(s.end_time);
    if (b <= a) continue;
    all.push([a, b]);
    if (s.completed_at) done.push([a, b]);
  }
  return {
    events: normal.length,
    finished: normal.filter((s) => s.completed_at).length,
    tasks: tasks.length,
    checked: tasks.filter((t) => t.status === 'done').length,
    planned: unionIntervals(all),
    used: unionIntervals(done),
  };
}

/** Period: 1 = week, 2 = month, 3 = year */
export function periodBounds(day: string, period: 1 | 2 | 3, customWeekStart?: string): [string, string] {
  if (period === 1) {
    if (customWeekStart) return [customWeekStart, addDays(customWeekStart, 7)];
    const d = calendarDate(day);
    const mon = addDays(day, -((d.getDay() + 6) % 7));
    return [mon, addDays(mon, 7)];
  }
  if (period === 2) {
    const start = `${day.slice(0, 7)}-01`;
    const d = calendarDate(start);
    d.setMonth(d.getMonth() + 1);
    return [start, localDate(d)];
  }
  const year = Number(day.slice(0, 4));
  return [`${year}-01-01`, `${year + 1}-01-01`];
}

export function shiftPeriodDay(day: string, period: 1 | 2 | 3, delta: number): string {
  if (period === 1) return addDays(day, delta * 7);
  const d = calendarDate(day);
  d.setDate(1);
  d.setMonth(d.getMonth() + delta * (period === 2 ? 1 : 12));
  return localDate(d);
}

/** Compute daily actual focus minutes map from FocusRecords + legacy ledger totals (deduplicated). */
export function computeActualMinutesByDay(
  focusRecords: FocusRecord[],
  growth: GrowthBundle,
): Record<string, number> {
  const fromFocus: Record<string, number> = {};
  for (const r of focusRecords) {
    for (const m of r.minutes) {
      if (m.minutes > 0) fromFocus[m.day] = (fromFocus[m.day] ?? 0) + m.minutes;
    }
  }
  const merged: Record<string, number> = {};
  for (const [d, entry] of Object.entries(growth.ledger)) {
    if (typeof entry.actual === 'number' && entry.actual > 0) merged[d] = entry.actual;
  }
  for (const [d, mins] of Object.entries(fromFocus)) {
    merged[d] = Math.max(merged[d] ?? 0, mins);
  }
  return merged;
}

export function analyzeGrowthPeriod(
  data: Data, // Pass FULL data (including archived items so archived history is preserved!)
  marks: Record<string, string | undefined>,
  focusRecords: FocusRecord[],
  growth: GrowthBundle,
  anchorDay: string,
  period: 1 | 2 | 3,
  today: string,
  customWeekStart?: string,
) {
  const [start, end] = periodBounds(anchorDay, period, customWeekStart);
  const tasksById = new Map(data.tasks.map((t) => [t.id, t]));
  const projectsById = new Map(data.projects.map((p) => [p.id, p.title]));
  const schedulesById = new Map(data.schedules.map((s) => [s.id, s]));

  const days = new Map<string, { events: Schedule[]; tasks: Set<Task> }>();
  for (let d = start; d < end; d = addDays(d, 1)) {
    days.set(d, { events: [], tasks: new Set() });
  }

  for (const t of data.tasks) {
    const attrDay = (t.status === 'done' && growth.completions[t.id]) || t.due_date;
    if (attrDay) days.get(attrDay)?.tasks.add(t);
  }

  const points = { done: 0, waiting: 0, skipped: 0 };
  for (const s of uniqueSchedules(data.schedules)) {
    const mark = marks[scheduleSlotKey(s)];
    if (isPointReminder(s)) {
      if (s.date >= start && s.date < end && mark !== 'cancel') {
        if (s.completed_at) points.done++;
        else if (mark === 'skip') points.skipped++;
        else points.waiting++;
      }
      continue;
    }
    if (mark === 'skip' || mark === 'cancel') continue;
    const until = s.end_date ?? s.date;
    for (let d = s.date < start ? start : s.date; d <= until && d < end; d = addDays(d, 1)) {
      if (d !== s.date && d === until && s.end_time === '00:00') break;
      const g = days.get(d);
      if (!g) continue;
      g.events.push(s);
      const t = s.task_id ? tasksById.get(s.task_id) : undefined;
      if (t && (t.status !== 'done' || !(growth.completions[t.id] || t.due_date))) {
        g.tasks.add(t);
      }
    }
  }

  const actualByDay = computeActualMinutesByDay(focusRecords, growth);

  // Project actual focus investment (strictly from real focus records!)
  const byProject = new Map<string, number>();
  for (const r of focusRecords) {
    const taskId = r.taskId ?? schedulesById.get(r.scheduleId)?.task_id ?? null;
    const pid = r.projectId ?? (taskId ? tasksById.get(taskId)?.project_id : null);
    const label = pid ? (projectsById.get(pid) ?? '历史项目') : '独立专注';
    for (const m of r.minutes) {
      if (m.day >= start && m.day < end && m.minutes > 0) {
        byProject.set(label, (byProject.get(label) ?? 0) + m.minutes);
      }
    }
  }

  // Activity counts for streaks & heatmap
  const counts = new Map<string, number>();
  const bump = (d: string) => {
    if (d <= today) counts.set(d, (counts.get(d) ?? 0) + 1);
  };
  for (const t of data.tasks) {
    if (t.status === 'done' && growth.completions[t.id]) bump(growth.completions[t.id]);
  }
  for (const s of uniqueSchedules(data.schedules)) {
    if (!isPointReminder(s) && s.completed_at && !['skip', 'cancel'].includes(marks[scheduleSlotKey(s)] ?? '')) {
      bump(localDate(new Date(s.completed_at)));
    }
  }
  for (const r of focusRecords) {
    for (const m of r.minutes) {
      if (m.minutes >= 5) bump(m.day);
    }
  }

  const categories = new Map<string, number>();
  const rows: DayMetricRow[] = [];
  const uniqueEvents = new Set<Schedule>();
  const uniqueTasks = new Set<Task>();
  let planned = 0;
  let used = 0;
  let actual = 0;
  let paired = 0;
  let delta = 0;
  let delays = 0;
  let run = 0;
  let bestStreak = 0;

  for (const [date, g] of days) {
    const m = dayMetrics(date, g.events, [...g.tasks]);
    const dayActual = actualByDay[date] ?? null;
    const dayDelays = growth.ledger[date]?.delays ?? 0;
    const dayCount = counts.get(date) ?? 0;
    rows.push({
      date,
      ...m,
      actual: dayActual,
      delays: dayDelays,
      count: dayCount,
    });

    // Category planned time allocation (deduplicating overlapping slots)
    let allocated = 0;
    for (const s of [...g.events].sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.start_time ?? '').localeCompare(b.start_time ?? '') ||
        a.id.localeCompare(b.id),
    )) {
      uniqueEvents.add(s);
      if (!s.start_time || !s.end_time) continue;
      const a = date > s.date ? 0 : hhmmToMins(s.start_time);
      const b = date < (s.end_date ?? s.date) ? 1440 : hhmmToMins(s.end_time);
      const mins = Math.max(0, b - Math.max(a, allocated));
      allocated = Math.max(allocated, b);
      if (mins > 0) {
        const t = s.task_id ? tasksById.get(s.task_id) : undefined;
        const cat = t?.project_id ? '项目' : t ? '独立任务' : '独立日程';
        categories.set(cat, (categories.get(cat) ?? 0) + mins);
      }
    }

    g.tasks.forEach((t) => uniqueTasks.add(t));
    planned += m.planned;
    used += m.used;
    delays += dayDelays;
    if (dayActual != null) {
      actual += dayActual;
      paired += m.planned;
      delta += Math.abs(dayActual - m.planned);
    }
    if (date <= today) {
      run = dayCount > 0 ? run + 1 : 0;
      bestStreak = Math.max(bestStreak, run);
    }
  }

  const finishedEvents = [...uniqueEvents].filter((s) => s.completed_at).length;
  const checkedTasks = [...uniqueTasks].filter((t) => t.status === 'done').length;
  const utilizationPct = planned > 0 ? Math.round((actual / planned) * 100) : actual > 0 ? 100 : 0;
  const accuracyPct =
    paired > 0 ? Math.max(0, Math.round(100 * (1 - delta / paired))) : null;

  return {
    start,
    end,
    rows,
    points,
    summary: {
      events: uniqueEvents.size,
      finished: finishedEvents,
      scheduleRate: uniqueEvents.size ? Math.round((finishedEvents / uniqueEvents.size) * 100) : 0,
      tasks: uniqueTasks.size,
      checked: checkedTasks,
      taskRate: uniqueTasks.size ? Math.round((checkedTasks / uniqueTasks.size) * 100) : 0,
      planned,
      used,
      actual,
      utilizationPct,
      delays,
      bestStreak,
      currentStreak: run,
      accuracyPct,
    },
    projects: [...byProject.entries()].sort((a, b) => b[1] - a[1]),
    categories: [...categories.entries()].sort((a, b) => b[1] - a[1]),
  };
}
