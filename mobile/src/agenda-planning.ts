import {bufferMinutes} from './planning-rules';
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
export function occurrenceDates(start: string, until: string, unit: string, step: number, count?:number) {
  if (!start || !until || until < start || !Number.isInteger(step) || step < 1 || step > 365)
    throw Error('请选择有效的重复周期和结束日期');
  if(count!==undefined&&(!Number.isInteger(count)||count<1||count>366))throw Error('重复次数为 1 到 366 次')
  const dates: string[] = [];
  const base = calendarDate(start);
  for (let i = 0; ; i++) {
    let d: string;
    if (['month','last','nth'].includes(unit)) {
      const first = new Date(base.getFullYear(), base.getMonth() + i * step, 1, 12);
      if (first.getFullYear() > 9999) break;
      const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
      if(unit==='nth'){
        const n=1+(base.getDay()-first.getDay()+7)%7+7*Math.floor((base.getDate()-1)/7)
        if(n>last){if(localDate(first)>until)break;continue}
        first.setDate(n)
      }else first.setDate(unit==='last'?last:Math.min(last, base.getDate()));
      d = localDate(first);
    } else d = addDays(start, i * (unit === 'week' ? 7 : 1) * step);
    if (d.length !== 10 || d > until) break;
    if (unit === 'weekday' && [0, 6].includes(calendarDate(d).getDay())) continue;
    dates.push(d);
    if(dates.length===count)break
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
  const series_id=crypto.randomUUID()
  const days = s.end_date ? dayDistance(s.end_date, s.date) : 0;
  if (days < 0 || days > 366 || dates.length * (days + 1) > 1500)
    throw Error('请缩短跨天或重复范围');
  return dates.map((date, i) => ({
    table: 'schedules',
    expected: i ? undefined : change.expected,
    record: {
      ...s,series_id,
      id: i ? crypto.randomUUID() : s.id,
      date,
      ...(days ? { end_date: addDays(date, days) } : {}),
      created_at: i ? s.updated_at : s.created_at,
      completed_at: i ? null : s.completed_at,
    },
  }));
}
function bounds(s: Schedule) {
  if (s.reminder || s.period !== 'exact' || !s.start_time) return;
  const start = Date.parse(s.date + 'T' + s.start_time + ':00Z');
  const end = s.end_time ? Date.parse((s.end_date ?? s.date) + 'T' + s.end_time + ':00Z') : start;
  return [start, end] as const;
}
export function conflictText(proposed: Schedule[], existing: Schedule[],gap=0) {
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
      if (a === c || (a < d+gap && c < b+gap)) {
        conflicts.add(
          row.date +
            ' 与「' +
            other.title +
            '」' +
            other.date +
            ' ' +
            scheduleTime(other) +
            (gap && !(a===c||a<d&&c<b)?' 间隔不足 '+gap/60000+' 分钟':' 时间重叠'),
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

export function guardAssistantTimes(
  changes: WorkspaceChange[],
  result: import('../../src/domain/model').Data, before?:import('../../src/domain/model').Data,
) {
  const ids = new Set(
    changes.flatMap((c) => ('record' in c && c.table === 'schedules' ? [c.record.id] : [])),
  );
  for(const prev of before?.schedules??[]){if(!ids.has(prev.id))continue;const next=result.schedules.find(s=>s.id===prev.id);if(next&&prev.date===next.date&&prev.start_time===next.start_time&&prev.end_time===next.end_time&&prev.end_date===next.end_date&&prev.period===next.period)ids.delete(prev.id)}
  if (!ids.size) return;
  // A shorter interval cannot consume any additional buffer. Still check actual overlap.
  const target = ids.size === 1 ? [...ids][0] : undefined
  const old = target && before?.schedules.find(s=>s.id===target)
  const next = target && result.schedules.find(s=>s.id===target)
  const from = old && bounds(old), to = next && bounds(next)
  const shorter = old && !old.completed_at && from && to && to[0]>=from[0] && to[1]<=from[1]
  const gap=shorter?0:bufferMinutes()*60000;
  const conflict = conflictText(
    result.schedules.filter((s) => ids.has(s.id)),
    result.schedules,gap,
  );
  if (!conflict) return;
  const hint = conflict.split('。可调整')[0];
  const changed = result.schedules.filter((s) => ids.has(s.id));
  for (const row of changed) {
    const range = bounds(row);
    if (!range || row.completed_at || !conflictText([row], result.schedules,gap)) continue;
    const duration = range[1] - range[0];
    if (!duration) continue;
    let next = range[0];
    const occupied = result.schedules
      .filter((s) => s.id !== row.id && !s.completed_at)
      .flatMap((s) => {
        const slot = bounds(s);
        return slot ? [[slot[0]-gap,slot[1]+gap]] : [];
      })
      .sort((a, b) => a[0] - b[0]);
    for (const [start, end] of occupied) {
      if (start >= next + duration) break;
      if (next < end || next === start) next = Math.max(end, start + 60000);
    }
    const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
    if (next > range[0] && stamp(next + duration).startsWith(row.date))
      throw Error(
        hint +
          '。同一天可考虑 ' +
          stamp(next) +
          '–' +
          stamp(next + duration).slice(-5) +
          '，固定时间需先询问用户。',
      );
  }
  throw Error(hint + '。请改用空闲时段。');
}
