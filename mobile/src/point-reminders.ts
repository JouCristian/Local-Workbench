import { addDays, localDate } from '../../src/domain/dates';
import type { Schedule } from '../../src/domain/model';
export function atMinute(date: Date) {
  return {
    date: localDate(date),
    time:
      String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0'),
  };
}
export function afterMinutes(minutes: number, now = new Date()) {
  return atMinute(new Date(now.getTime() + minutes * 60000));
}
export function pointState(s: Schedule, now: Date) {
  return s.completed_at
    ? '已完成'
    : s.date + 'T' + s.start_time <= localDate(now) + 'T' + atMinute(now).time
      ? '待处理'
      : s.snoozed
        ? '已稍后提醒'
        : '待提醒';
}
const digits = '零一二三四五六七八九';
function integer(text: string) {
  if (/^\d+$/.test(text)) return Number(text);
  if (text === '两') return 2;
  const [t, u] = text.split('十');
  return u === undefined
    ? digits.indexOf(t)
    : (t ? digits.indexOf(t) : 1) * 10 + (u ? digits.indexOf(u) : 0);
}
export function parsePoint(input: string, day: string, now = new Date()) {
  const text = input.trim().replace(/^提醒我\s*/, '');
  const relative = /^(半小时|\d+\s*(?:分钟|小时))(?:之)?后\s*(?:提醒我)?\s*(.+)$/.exec(text);
  if (relative) {
    const n =
      relative[1] === '半小时'
        ? 30
        : parseInt(relative[1]) * (relative[1].includes('小时') ? 60 : 1);
    if (n > 0 && n <= 10080) return { ...afterMinutes(n, now), title: relative[2].trim() };
  }
  const m =
    /^(今天|明天|后天)?\s*(早上|上午|中午|下午|晚上|凌晨)?\s*([零一二两三四五六七八九十\d]{1,3})(?:[:：](\d{2})|点(半|[零一二三四五六七八九十\d]{1,3}分?)?)\s*(?:提醒我)?\s*(.+)$/.exec(
      text,
    );
  if (!m) return;
  let h = integer(m[3]);
  const min = m[5] === '半' ? 30 : integer((m[4] || m[5] || '0').replace('分', ''));
  if (['下午', '晚上', '中午'].includes(m[2]) && h < 12) h += 12;
  if (m[2] === '凌晨' && h === 12) h = 0;
  if (h < 0 || h > 23 || min < 0 || min > 59 || !m[6].trim()) return;
  return {
    date: m[1] ? addDays(localDate(now), ['今天', '明天', '后天'].indexOf(m[1])) : day,
    time: String(h).padStart(2, '0') + ':' + String(min).padStart(2, '0'),
    title: m[6].trim(),
  };
}
export function habit(rows: Schedule[], day: string) {
  const counts = new Map<string, Set<string>>();
  for (const r of rows)
    if (
      r.reminder &&
      r.completed_at &&
      r.start_time &&
      r.date < day &&
      r.date >= addDays(day, -30)
    ) {
      const days = counts.get(r.start_time) ?? new Set<string>();
      days.add(r.date);
      counts.set(r.start_time, days);
    }
  return [...counts]
    .filter(([, days]) => days.size >= 3)
    .sort((a, b) => b[1].size - a[1].size)[0]?.[0];
}
