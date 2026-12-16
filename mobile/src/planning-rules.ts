import type { Task } from '../../src/domain/model';
export const level = (t: Task) =>
  t.priority === 'high' && t.urgency === 'urgent' ? 'urgent' : t.priority;
const rank = { urgent: 0, high: 1, medium: 2, low: 3 };
export const priorityOrder = (a: Task, b: Task) =>
  rank[level(a)] - rank[level(b)] ||
  (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') ||
  (a.due_time ?? '24:00').localeCompare(b.due_time ?? '24:00');
export function bufferMinutes() {
  try {
    return Math.min(120, Math.max(0, Number(localStorage.getItem('wb:plan-buffer') ?? 10) || 0));
  } catch {
    return 10;
  }
}
