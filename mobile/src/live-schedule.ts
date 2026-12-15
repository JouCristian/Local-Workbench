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
