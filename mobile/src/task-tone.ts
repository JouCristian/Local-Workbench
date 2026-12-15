import type { Task } from '../../src/domain/model';
import { localDate } from '../../src/domain/dates';
export function taskTone(t: Task) {
  const now = new Date();
  return t.status === 'done'
    ? 'rest'
    : t.due_date &&
        t.due_date + 'T' + (t.due_time ?? '24:00') <
          localDate(now) + 'T' + now.toTimeString().slice(0, 5)
      ? 'urgent'
      : t.status === 'doing'
        ? 'event'
        : t.priority === 'high'
          ? 'deadline'
          : 'task';
}
