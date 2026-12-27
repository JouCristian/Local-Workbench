import type { Schedule, Task } from '../../src/domain/model';

export function union(intervals: number[][]) {
  let end = 0,
    total = 0;
  for (const [a, b] of intervals.sort((x, y) => x[0] - y[0])) {
    total += Math.max(0, b - Math.max(end, a));
    end = Math.max(end, b);
  }
  return total;
}
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export function metrics(day: string, events: Schedule[], tasks: Task[]) {
  events=events.filter(s=>!s.reminder)
  const all: number[][] = [],
    done: number[][] = [];
  for (const s of events) {
    if (s.period !== 'exact' || !s.start_time || !s.end_time) continue;
    const a = s.date < day ? 0 : minutes(s.start_time),
      b = (s.end_date ?? s.date) > day ? 1440 : minutes(s.end_time);
    if (b <= a) continue;
    all.push([a, b]);
    if (s.completed_at) done.push([a, b]);
  }
  return {
    events: events.length,
    finished: events.filter((s) => s.completed_at).length,
    tasks: tasks.length,
    checked: tasks.filter((t) => t.status === 'done').length,
    due: tasks.filter((t) => t.due_date === day && t.status !== 'done').length,
    planned: union(all),
    used: union(done),
  };
}
export type Metrics = ReturnType<typeof metrics>;
export function duration(n: number) {
  return n >= 60
    ? Math.floor(n / 60) + ' 小时' + (n % 60 ? ' ' + (n % 60) + ' 分钟' : '')
    : n + ' 分钟';
}
