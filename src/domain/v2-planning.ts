import { addDays, calendarDate, dayDistance, localDate, scheduleTime } from './dates';
import type { Data, Schedule, Task } from './model';
import { activeData, uniqueSchedules } from './records';
import { formatDate, timeMinutes } from '../presentation/view';

export const isPointReminder = (s: Schedule) => Boolean(s.reminder);

export function scheduleOnDay(s: Schedule, day: string): boolean {
  if (s.date === day) return true;
  if (!s.end_date) return false;
  return s.date < day && (day < s.end_date || (day === s.end_date && s.end_time !== '00:00'));
}

export function scheduleSlotKey(s: Schedule): string {
  return [
    s.id,
    s.date,
    s.period,
    s.start_time ?? '',
    s.end_time ?? '',
    ...(s.reminder ? ['point'] : []),
    ...(s.end_date ? [s.end_date] : []),
  ].join('/');
}

export function taskPriorityLevel(t: Task): 'urgent' | 'high' | 'medium' | 'low' {
  return t.urgency === 'urgent' ? 'urgent' : t.priority;
}

const priorityRank: Record<'urgent' | 'high' | 'medium' | 'low', number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function compareTaskUrgency(a: Task, b: Task): number {
  return (
    priorityRank[taskPriorityLevel(a)] - priorityRank[taskPriorityLevel(b)] ||
    (a.due_date ?? '9999-12-31').localeCompare(b.due_date ?? '9999-12-31') ||
    (a.due_time ?? '23:59').localeCompare(b.due_time ?? '23:59')
  );
}

export function formatMinutesLabel(minutes: number): string {
  if (minutes <= 0) return '0 分钟';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} 分钟`;
  return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}

export function atMinute(date: Date) {
  return {
    date: localDate(date),
    time: `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`,
  };
}

export function afterMinutes(minutes: number, now = new Date()) {
  return atMinute(new Date(now.getTime() + minutes * 60000));
}

export function pointReminderState(
  s: Schedule,
  now = new Date(),
  mark?: string,
): '已完成' | '已跳过' | '已取消' | '待处理' | '已稍后提醒' | '待提醒' {
  if (s.completed_at) return '已完成';
  if (mark === 'cancel') return '已取消';
  if (mark === 'skip') return '已跳过';
  const current = atMinute(now);
  if (`${s.date}T${s.start_time ?? '00:00'}` <= `${current.date}T${current.time}`) return '待处理';
  if (s.snoozed === 'yes') return '已稍后提醒';
  return '待提醒';
}

const cnDigits = '零一二三四五六七八九';
function parseCnInt(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  if (text === '两') return 2;
  const [t, u] = text.split('十');
  return u === undefined
    ? cnDigits.indexOf(t)
    : (t ? cnDigits.indexOf(t) : 1) * 10 + (u ? cnDigits.indexOf(u) : 0);
}

export function parseNaturalPointReminder(input: string, fallbackDay: string, now = new Date()) {
  const text = input.trim().replace(/^提醒我\s*/, '');
  const relative = /^(半小时|\d+\s*(?:分钟|小时))(?:之)?后\s*(?:提醒我)?\s*(.+)$/.exec(text);
  if (relative) {
    const n =
      relative[1] === '半小时'
        ? 30
        : parseInt(relative[1], 10) * (relative[1].includes('小时') ? 60 : 1);
    if (n > 0 && n <= 10080) return { ...afterMinutes(n, now), title: relative[2].trim() };
  }
  const m =
    /^(今天|明天|后天)?\s*(早上|上午|中午|下午|晚上|凌晨)?\s*([零一二两三四五六七八九十\d]{1,3})(?:[:：](\d{2})|点(半|[零一二三四五六七八九十\d]{1,3}分?)?)\s*(?:提醒我)?\s*(.+)$/.exec(
      text,
    );
  if (!m) return null;
  let h = parseCnInt(m[3]);
  const min = m[5] === '半' ? 30 : parseCnInt((m[4] || m[5] || '0').replace('分', ''));
  if (['下午', '晚上', '中午'].includes(m[2]) && h < 12) h += 12;
  if (m[2] === '凌晨' && h === 12) h = 0;
  if (h < 0 || h > 23 || min < 0 || min > 59 || !m[6].trim()) return null;
  return {
    date: m[1] ? addDays(localDate(now), ['今天', '明天', '后天'].indexOf(m[1])) : fallbackDay,
    time: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
    title: m[6].trim(),
  };
}

function scheduleBoundsMs(s: Schedule): [number, number] | null {
  if (s.reminder || s.period !== 'exact' || !s.start_time) return null;
  const start = Date.parse(`${s.date}T${s.start_time}:00Z`);
  const end = s.end_time ? Date.parse(`${s.end_date ?? s.date}T${s.end_time}:00Z`) : start + 30 * 60000;
  return [start, Math.max(start, end)];
}

/** Check time overlaps before saving any schedule edit or quick reschedule. */
export function checkScheduleConflicts(
  proposed: Schedule[],
  existing: Schedule[],
  bufferMins = 0,
  marks: Record<string, string | undefined> = {},
): string {
  const ids = new Set(proposed.map((s) => s.id));
  const others = existing.filter(
    (s) =>
      !ids.has(s.id) &&
      !s.completed_at &&
      !s.reminder &&
      !['skip', 'cancel'].includes(marks[scheduleSlotKey(s)] ?? ''),
  );
  const gap = Math.max(0, bufferMins) * 60000;
  const conflicts: string[] = [];
  for (const row of proposed) {
    if (row.completed_at || row.reminder) continue;
    const range = scheduleBoundsMs(row);
    if (!range) continue;
    const [a, b] = range;
    for (const other of others) {
      const interval = scheduleBoundsMs(other);
      if (!interval) continue;
      const [c, d] = interval;
      const directOverlap = a === c || (a < d && c < b);
      const bufferViolation = gap > 0 && a < d + gap && c < b + gap;
      if (directOverlap || bufferViolation) {
        conflicts.push(
          `${row.date} 与「${other.title}」(${other.date} ${scheduleTime(other)})${
            directOverlap ? ' 时间重叠' : ` 间隔不足 ${bufferMins} 分钟`
          }`,
        );
      }
    }
    others.push(row);
  }
  if (!conflicts.length) return '';
  return (
    conflicts.slice(0, 2).join('；') +
    (conflicts.length > 2 ? `，共 ${conflicts.length} 处冲突` : '')
  );
}

export function quickRescheduleTargets(base: string, todayStr: string) {
  const anchor = base > todayStr ? base : todayStr;
  const nextDate = addDays(anchor, 1);
  const nextLabel = base <= todayStr ? '推到明天' : '顺延一天';
  const dow = calendarDate(anchor).getDay();
  let laterDate: string;
  let laterLabel: string;
  if (dow === 5 || dow === 6) {
    const daysToMon = dow === 5 ? 3 : 2;
    laterDate = addDays(anchor, daysToMon);
    laterLabel =
      dayDistance(laterDate, todayStr) <= 8 - (calendarDate(todayStr).getDay() || 7)
        ? '推到下周一'
        : formatDate(laterDate, laterDate.slice(0, 4) !== todayStr.slice(0, 4));
  } else {
    const daysToSat = (6 - dow + 7) % 7;
    laterDate = addDays(anchor, daysToSat);
    const todayDow = calendarDate(todayStr).getDay() || 7;
    const thisSat = addDays(todayStr, 6 - todayDow);
    laterLabel =
      laterDate === thisSat
        ? '推到本周六'
        : laterDate === addDays(thisSat, 7)
          ? '推到下周六'
          : formatDate(laterDate, laterDate.slice(0, 4) !== todayStr.slice(0, 4));
  }
  return [
    { key: 'next' as const, date: nextDate, label: nextLabel },
    { key: 'later' as const, date: laterDate, label: laterLabel },
  ];
}

export type FreeSlot = {
  date: string;
  start: string;
  end: string;
  minutes: number;
};

/** Compute the next available free time slot on `day` respecting AI buffer minutes, overlapping schedules, and untimed schedules. */
export function findNextFreeSlot(
  data: Data,
  day: string,
  now = new Date(),
  bufferMins = 10,
  marks: Record<string, string | undefined> = {},
  minMinutes = 20,
): FreeSlot | null {
  const active = activeData(data);
  const todayStr = localDate(now);
  const dayStart =
    day === todayStr
      ? Math.max(8 * 60, Math.ceil((now.getHours() * 60 + now.getMinutes() + 5) / 5) * 5)
      : 8 * 60;
  const dayEnd = 23 * 60;
  if (dayStart >= dayEnd - minMinutes) return null;

  const busy: [number, number][] = [];
  for (const s of uniqueSchedules(active.schedules)) {
    if (s.reminder || s.completed_at) continue;
    if (['skip', 'cancel'].includes(marks[scheduleSlotKey(s)] ?? '')) continue;
    if (!scheduleOnDay(s, day)) continue;
    if (s.period !== 'exact' || !s.start_time) continue;
    const startMin = s.date < day ? 0 : timeMinutes(s.start_time);
    const endMin =
      s.end_date && s.end_date > day
        ? 1440
        : s.end_time
          ? timeMinutes(s.end_time)
          : Math.min(1440, startMin + 45);
    if (endMin <= startMin) continue;
    busy.push([Math.max(0, startMin - bufferMins), Math.min(1440, endMin + bufferMins)]);
  }
  busy.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [a, b] of busy) {
    const last = merged.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }

  let cursor = dayStart;
  for (const [a, b] of merged) {
    if (a - cursor >= minMinutes) {
      return {
        date: day,
        start: minutesToHHmm(cursor),
        end: minutesToHHmm(Math.min(a, dayEnd)),
        minutes: Math.min(a, dayEnd) - cursor,
      };
    }
    if (b > cursor) cursor = b;
    if (cursor >= dayEnd) return null;
  }
  if (dayEnd - cursor >= minMinutes) {
    return {
      date: day,
      start: minutesToHHmm(cursor),
      end: minutesToHHmm(dayEnd),
      minutes: dayEnd - cursor,
    };
  }
  return null;
}

export function minutesToHHmm(mins: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.round(mins)));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

/** Find a smart postponed slot for a schedule (tries later today, then next 7 days). */
export function smartPostponeSlot(
  schedule: Schedule,
  data: Data,
  now = new Date(),
  bufferMins = 10,
  marks: Record<string, string | undefined> = {},
): { date: string; start_time: string; end_time: string | null; end_date?: string } | null {
  const duration =
    schedule.period === 'exact' && schedule.start_time && schedule.end_time && !schedule.end_date
      ? Math.max(15, timeMinutes(schedule.end_time) - timeMinutes(schedule.start_time))
      : 60;
  const filtered: Data = {
    ...data,
    schedules: data.schedules.filter((s) => s.id !== schedule.id),
  };
  const todayStr = localDate(now);
  const startDay = schedule.date >= todayStr ? schedule.date : todayStr;
  for (let offset = 0; offset <= 7; offset++) {
    const d = addDays(startDay, offset);
    const slot = findNextFreeSlot(filtered, d, now, bufferMins, marks, duration);
    if (slot) {
      const startM = timeMinutes(slot.start);
      const endM = Math.min(23 * 60 + 55, startM + duration);
      return {
        date: d,
        start_time: slot.start,
        end_time: schedule.end_time ? minutesToHHmm(endM) : null,
      };
    }
  }
  return null;
}

export type RepeatUnit = 'day' | 'weekday' | 'week' | 'month';

export function generateSeriesDates(
  start: string,
  unit: RepeatUnit,
  step: number,
  count: number,
  until?: string,
): string[] {
  const maxCount = Math.max(1, Math.min(180, count));
  const dates: string[] = [];
  const base = calendarDate(start);
  for (let i = 0; dates.length < maxCount && i < 1000; i++) {
    let d: string;
    if (unit === 'month') {
      const first = new Date(base.getFullYear(), base.getMonth() + i * step, 1, 12);
      const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
      first.setDate(Math.min(last, base.getDate()));
      d = localDate(first);
    } else {
      d = addDays(start, i * (unit === 'week' ? 7 : 1) * step);
    }
    if (until && d > until) break;
    if (unit === 'weekday' && [0, 6].includes(calendarDate(d).getDay())) continue;
    dates.push(d);
  }
  return dates;
}

export function expandScheduleSeries(base: Schedule, dates: string[]): Schedule[] {
  const seriesId = base.series_id ?? crypto.randomUUID();
  const spanDays = base.end_date ? dayDistance(base.end_date, base.date) : 0;
  return dates.map((date, idx) => ({
    ...base,
    id: idx === 0 ? base.id : crypto.randomUUID(),
    series_id: seriesId,
    date,
    ...(spanDays > 0 ? { end_date: addDays(date, spanDays) } : {}),
    completed_at: idx === 0 ? base.completed_at : null,
    created_at: idx === 0 ? base.created_at : base.updated_at,
  }));
}

export type DueReminderAlert = {
  key: string;
  kind: 'point' | 'schedule' | 'deadline';
  title: string;
  body: string;
  fireAtMs: number;
  schedule?: Schedule;
  task?: Task;
};

/** Evaluate active reminders due around `now` (ignoring completed, deleted, skipped, or cancelled items). */
export function evaluateDueReminders(
  data: Data,
  marks: Record<string, string | undefined>,
  defaultAlertsCsv: string,
  now = new Date(),
): DueReminderAlert[] {
  const active = activeData(data);
  const today = localDate(now);
  const tomorrow = addDays(today, 1);
  const nowMs = now.getTime();
  const alerts: DueReminderAlert[] = [];

  const defaultOffsets = defaultAlertsCsv
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n >= -1 && n <= 10080);

  for (const s of uniqueSchedules(active.schedules)) {
    if (s.completed_at) continue;
    const mark = marks[scheduleSlotKey(s)];
    if (mark === 'skip' || mark === 'cancel' || mark === 'ignore') continue;
    if (s.date > tomorrow || s.date < addDays(today, -1)) continue;
    if (s.period !== 'exact' || !s.start_time) continue;

    const [y, m, d] = s.date.split('-').map(Number);
    const [hh, mm] = s.start_time.split(':').map(Number);
    const startMs = new Date(y, m - 1, d, hh, mm, 0, 0).getTime();

    if (s.reminder) {
      // Point reminder (once or repeating interval until repeat_stop)
      const intervalMin = s.reminder === 'once' ? 0 : Number(s.reminder);
      if (nowMs >= startMs) {
        if (!intervalMin) {
          alerts.push({
            key: `point:${s.id}:${s.updated_at}:0`,
            kind: 'point',
            title: `提醒：${s.title}`,
            body: `${s.date} ${s.start_time}${s.notes ? ` · ${s.notes.slice(0, 60)}` : ''}`,
            fireAtMs: startMs,
            schedule: s,
          });
        } else {
          const stepMs = intervalMin * 60000;
          const elapsedSteps = Math.floor((nowMs - startMs) / stepMs);
          let maxSteps = 20;
          if (s.repeat_stop === '1' || s.repeat_stop === '3' || s.repeat_stop === '5') {
            maxSteps = Number(s.repeat_stop) - 1;
          } else if (s.repeat_stop && /^\d{2}:\d{2}$/.test(s.repeat_stop)) {
            const [sh, sm] = s.repeat_stop.split(':').map(Number);
            const stopMs = new Date(y, m - 1, d, sh, sm, 0, 0).getTime();
            if (nowMs > stopMs) continue;
          }
          const idx = Math.min(elapsedSteps, maxSteps);
          const fireMs = startMs + idx * stepMs;
          if (idx <= maxSteps && fireMs <= nowMs) {
            alerts.push({
              key: `point:${s.id}:${s.updated_at}:${idx}`,
              kind: 'point',
              title: `持续提醒：${s.title}`,
              body: `每 ${intervalMin} 分钟提醒 · 原定 ${s.start_time}`,
              fireAtMs: fireMs,
              schedule: s,
            });
          }
        }
      }
      continue;
    }

    // Normal schedule alerts
    const offsets =
      s.alerts !== undefined && s.alerts !== null
        ? s.alerts
            .split(',')
            .map((v) => Number(v.trim()))
            .filter((n) => Number.isFinite(n))
        : defaultOffsets;
    const leaveMins = s.leave_minutes ? Number(s.leave_minutes) : 0;

    for (const off of offsets) {
      const actualMinBefore = off === -1 ? leaveMins : off;
      if (off === -1 && leaveMins <= 0) continue;
      const fireMs = startMs - actualMinBefore * 60000;
      if (nowMs >= fireMs && nowMs - fireMs <= 20 * 60000) {
        alerts.push({
          key: `sched:${s.id}:${s.updated_at}:${off}`,
          kind: 'schedule',
          title:
            off === -1
              ? `出发提醒：${s.title}`
              : actualMinBefore === 0
                ? `日程开始：${s.title}`
                : `${actualMinBefore} 分钟后：${s.title}`,
          body: `${s.start_time}${s.end_time ? `–${s.end_time}` : ''}${s.place ? ` · ${s.place}` : ''}`,
          fireAtMs: fireMs,
          schedule: s,
        });
      }
    }
  }

  return alerts.sort((a, b) => a.fireAtMs - b.fireAtMs);
}
