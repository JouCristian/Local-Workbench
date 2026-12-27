import type { Schedule, Task } from '../../src/domain/model';

export const minutesPerDay = 1440;
export const pixelsPerHour = 72;
export const hitHeight = 44;
export const scheduleCardHeight = 48;
export const clockMinutes = (value: string) =>
  Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
export const clockLabel = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
export const clockPixels = (minute: number) => (minute * pixelsPerHour) / 60;
export const timelineHeight = clockPixels(minutesPerDay);

export type TimedItem =
  | { kind: 'schedule'; item: Schedule; start: number; end: number }
  | { kind: 'deadline'; item: Task; start: number; end: number };

export function layoutDay(schedules: Schedule[], tasks: Task[], day?:string,hour=pixelsPerHour,compact=false) {
  const clockPixels=(t:number)=>t*hour/60;
  const entries: TimedItem[] = [];
  for (const item of schedules) {
    if (item.period !== 'exact' || !item.start_time) continue;
    const start = day&&item.date<day?0:clockMinutes(item.start_time);
    entries.push({
      kind: 'schedule',
      item,
      start,
      end: day&&item.end_date&&day<item.end_date?1440:item.end_time ? clockMinutes(item.end_time) : start,
    });
  }
  for (const item of tasks) {
    if (!item.due_time) continue;
    const start = clockMinutes(item.due_time);
    entries.push({ kind: 'deadline', item, start, end: start });
  }
  entries.sort((a, b) => a.start - b.start || b.end - a.end || a.item.id.localeCompare(b.item.id));
  const layout: (TimedItem & { lane: number; lanes: number })[] = [];
  let bounds: number[] = [];
  let groupStart = 0;
  let groupEnd = 0;
  function closeGroup() {
    for (let index = groupStart; index < layout.length; index++)
      layout[index].lanes = bounds.length;
    groupStart = layout.length;
    bounds = [];
    groupEnd = 0;
  }
  for (const entry of entries) {
    const top = clockPixels(entry.start);
    if (top >= groupEnd) closeGroup();
    let lane = bounds.findIndex((bottom) => bottom <= top);
    if (lane === -1) lane = bounds.length;
    const bottom = top + Math.max(
      compact ? 19 : entry.kind === 'schedule' ? scheduleCardHeight : hitHeight,
      clockPixels(entry.end - entry.start),
    );
    bounds[lane] = bottom;
    groupEnd = Math.max(groupEnd, bottom);
    layout.push({ ...entry, lane, lanes: 1 });
  }
  closeGroup();
  return layout;
}
