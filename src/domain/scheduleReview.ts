import type { Data, Schedule } from './model';
import { localDate } from './dates';
import { activeData } from './records';

/** A start time is not an end time; fuzzy periods never acquire invented hours. */
export function scheduleHasEnded(schedule: Schedule, now: Date): boolean {
  if (schedule.completed_at) return false;
  const today = localDate(now);
  if (schedule.date !== today) return schedule.date < today;
  if (schedule.period !== 'exact' || !schedule.end_time) return false;
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return schedule.end_time <= clock;
}

export const reviewKey = (schedule: Schedule) => JSON.stringify([schedule.id, schedule.updated_at]);

export function endedSchedules(data: Data, now: Date, dismissed: Set<string>) {
  return activeData(data)
    .schedules.filter(
      (schedule) => scheduleHasEnded(schedule, now) && !dismissed.has(reviewKey(schedule)),
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.end_time ?? '').localeCompare(b.end_time ?? '') ||
        a.id.localeCompare(b.id),
    );
}
