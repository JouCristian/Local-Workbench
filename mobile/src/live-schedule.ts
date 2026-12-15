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
  const busy = rows
    .filter((s) => !s.completed_at && s.date <= day && (s.end_date ?? s.date) >= day)
    .map((s) => {
      if (!s.start_time) {
        if (s.period === 'morning') return [0, 720];
        if (s.period === 'afternoon') return [720, 1080];
        if (s.period === 'evening') return [1080, 1440];
        // Untimed items do not reserve a clock interval.
        return [0, 0];
      }
      const start = s.date < day ? 0 : minute(s.start_time);
      return [
        start,
        s.end_date && s.end_date > day ? 1440 : s.end_time ? minute(s.end_time) : start + 1,
      ];
    })
    .sort((a, b) => a[0] - b[0]);
  for (const [start, end] of [...busy, [1439, 1440]]) {
    if (start - cursor >= 15)
      return { start: clock(cursor), end: clock(start), minutes: start - cursor };
    cursor = Math.max(cursor, Math.ceil(end / 5) * 5);
  }
  return null;
}
