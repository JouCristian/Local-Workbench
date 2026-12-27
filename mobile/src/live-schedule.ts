import { bufferMinutes } from './planning-rules';
import type { Schedule } from '../../src/domain/model';
export const timeOf = (s: Schedule, end = false) =>
  new Date(
    (end ? (s.end_date ?? s.date) : s.date) + 'T' + (end ? s.end_time : s.start_time) + ':00',
  ).getTime();
export function liveSchedule(todaySchedules: Schedule[], now: Date) {
  const live = todaySchedules
    .filter(
      (s) =>
        !s.completed_at &&
        s.start_time &&
        s.end_time &&
        timeOf(s) <= +now &&
        timeOf(s, true) > +now,
    )
    .sort((a, b) => timeOf(a, true) - timeOf(b, true))[0];
  const percent = live
    ? Math.min(99, Math.floor((100 * (+now - timeOf(live))) / (timeOf(live, true) - timeOf(live))))
    : 0;
  return { live, percent };
}

export function nextFreeSlot(rows: Schedule[], day: string, now: Date) {
  const minute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const clock = (n: number) =>
    String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  let cursor = Math.ceil((now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60) / 5) * 5;
  const buffer = bufferMinutes();
  const dayOffset = (d: string) => (Date.parse(d) - Date.parse(day)) / 60000;
  const busy: number[][] = [];
  for (const s of rows) {
    if (s.completed_at || s.reminder) continue;
    const base = dayOffset(s.date);
    const period =
      s.period === 'morning'
        ? [0, 720]
        : s.period === 'afternoon'
          ? [720, 1080]
          : s.period === 'evening'
            ? [1080, 1440]
            : null;
    if (!s.start_time && !period) continue;
    const start = base + (s.start_time ? minute(s.start_time) : period![0]);
    const end = s.end_time
      ? dayOffset(s.end_date ?? s.date) + minute(s.end_time)
      : period
        ? base + period[1]
        : start + 30;
    const left = Math.max(0, start - buffer - Number(s.leave_minutes || 0));
    const right = Math.min(1440, (end > start ? end : start + 30) + buffer);
    if (right > left) busy.push([left, right]);
  }
  busy.sort((a, b) => a[0] - b[0]);
  for (const [start, end] of [...busy, [1440, 1440]]) {
    if (start - cursor >= 15)
      return { start: clock(cursor), end: clock(start), minutes: start - cursor };
    cursor = Math.max(cursor, Math.ceil(end / 5) * 5);
  }
  return null;
}
