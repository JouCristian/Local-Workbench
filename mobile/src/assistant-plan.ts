import type { Schedule } from '../../src/domain/model';
import type { MobileOperation } from './assistant-operations';
import { addDays } from '../../src/domain/dates';

// Perform calendar arithmetic in wall-clock minutes, independent of host DST.
export const at = (date: string, time: string) => Date.parse(date + 'T' + time + ':00Z') / 60000;
const stamp = (t: number) => new Date(t * 60000).toISOString().slice(0, 16).split('T');

export function shifted(s: Schedule, minutes: number) {
  if(s.reminder&&s.start_time&&Number.isInteger(minutes)){
    const [date,start_time]=stamp(at(s.date,s.start_time)+minutes)
    return {date,start_time,end_time:null,end_date:null}
  }
  if (!s.start_time || !s.end_time || s.period !== 'exact' || !Number.isInteger(minutes))
    throw Error('需要明确的起止时间。');
  const [date, start_time] = stamp(at(s.date, s.start_time) + minutes);
  const [end, end_time] = stamp(at(s.end_date ?? s.date, s.end_time) + minutes);
  return { date, start_time, end_time, end_date: end === date ? null : end };
}

export const rangeText = (s: Record<string, string | null>) =>
  s.reminder?s.start_time??'':s.start_time
    ? s.start_time +
      '–' +
      (s.end_date && s.date && s.end_date !== s.date
        ? addDays(s.date, 1) === s.end_date
          ? '次日 '
          : s.end_date + ' '
        : '') +
      (s.end_time || '未定')
    : '';

export function timing(op: MobileOperation) {
  return op.items.map((i) => {
    const pick = (r: typeof i.after) =>
      r &&
      Object.fromEntries(
        Object.entries(r).filter(([k]) =>
          [
            'title',
            'date',
            'start_time',
            'end_time',
            'end_date',
            'due_date',
            'due_time',
            'period',
            'status',
            'priority',
            'task_id',
            'project_id',
            'stage_id',
          ].includes(k),
        ),
      );
    return {
      table: i.table,
      action: i.action,
      before: pick(i.before),
      after: pick(i.after),
      fields: Object.keys(op.actions.find((a) => a.key === i.key)?.fields ?? {}),
    };
  });
}
