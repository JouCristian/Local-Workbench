import {
  addDays,
  calendarDate,
  dayDistance,
  localDate,
  scheduleTime,
} from '../../src/domain/dates';
import type { Schedule } from '../../src/domain/model';
import type { WorkspaceChange } from './workspace-edit';

export function onDay(s: Schedule, d: string) {
  return (
    s.date === d ||
    !!(s.end_date && s.date < d && (d < s.end_date || (d === s.end_date && s.end_time !== '00:00')))
  );
}
export function occurrenceDates(start: string, until: string, unit: string, step: number) {
  if (!start || !until || until < start || !Number.isInteger(step) || step < 1 || step > 365)
    throw Error('请选择有效的重复周期和结束日期');
  const dates: string[] = [];
  const base = calendarDate(start);
  for (let i = 0; ; i++) {
    let d: string;
    if (unit === 'month') {
      const first = new Date(base.getFullYear(), base.getMonth() + i * step, 1, 12);
      if (first.getFullYear() > 9999) break;
      const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
      first.setDate(Math.min(last, base.getDate()));
      d = localDate(first);
    } else d = addDays(start, i * (unit === 'week' ? 7 : 1) * step);
    if (d.length !== 10 || d > until) break;
    if (unit === 'weekday' && [0, 6].includes(calendarDate(d).getDay())) continue;
    dates.push(d);
    if (dates.length > 366) throw Error('一次最多生成 366 次，请缩短重复范围');
  }
  if (!dates.length) throw Error('所选日期内没有工作日');
  return dates;
}
export function expandSeries(change: WorkspaceChange, dates: string[]): WorkspaceChange[] {
  if (!('record' in change) || !dates.length) return [change];
  if (change.table === 'tasks') {
    const task = change.record;
    return dates.map((d, i) => ({
      table: 'tasks',
      expected: i ? undefined : change.expected,
      record: {
        ...task,
        id: i ? crypto.randomUUID() : task.id,
        title: task.title.trim() + ' · ' + d,
        due_date: d,
        status: i ? 'todo' : task.status,
        created_at: i ? task.updated_at : task.created_at,
      },
    }));
  }
  if (change.table !== 'schedules') return [change];
  const s = change.record;
  const days = s.end_date ? dayDistance(s.end_date, s.date) : 0;
  if (days < 0 || days > 366 || dates.length * (days + 1) > 1500)
    throw Error('请缩短跨天或重复范围');
  return dates.map((date, i) => ({
    table: 'schedules',
    expected: i ? undefined : change.expected,
    record: {
      ...s,
      id: i ? crypto.randomUUID() : s.id,
      date,
      ...(days ? { end_date: addDays(date, days) } : {}),
      created_at: i ? s.updated_at : s.created_at,
      completed_at: i ? null : s.completed_at,
    },
  }));
}
function bounds(s: Schedule) {
  if (s.period !== 'exact' || !s.start_time) return;
  const start = Date.parse(s.date + 'T' + s.start_time + ':00Z');
  const end = s.end_time ? Date.parse((s.end_date ?? s.date) + 'T' + s.end_time + ':00Z') : start;
  return [start, end] as const;
}
export function conflictText(proposed: Schedule[], existing: Schedule[]) {
  const ids = new Set(proposed.map((s) => s.id));
  const others = existing.filter((s) => !ids.has(s.id) && !s.completed_at);
  const conflicts = new Set<string>();
  for (const row of proposed) {
    const times = bounds(row);
    if (!times || row.completed_at) continue;
    const [a, b] = times;
    for (const other of others) {
      const interval = bounds(other);
      if (!interval) continue;
      const [c, d] = interval;
      if (a === c || (a < d && c < b)) {
        conflicts.add(
          row.date +
            ' 与「' +
            other.title +
            '」' +
            other.date +
            ' ' +
            scheduleTime(other) +
            ' 时间重叠',
        );
      }
    }
    others.push(row);
  }
  if (!conflicts.size) return '';
  return (
    Array.from(conflicts).slice(0, 2).join('；') +
    (conflicts.size > 2 ? '，共 ' + conflicts.size + ' 处冲突' : '') +
    '。可调整时间，或再次确认保存。'
  );
}
