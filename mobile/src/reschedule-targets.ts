import { addDays, dayDistance, calendarDate, formatDate } from '../../src/domain/dates';
export function quickRescheduleTargets(base: string, todayStr: string) {
  const anchor = base > todayStr ? base : todayStr;
  const nextDate = addDays(anchor, 1);
  const nextLabel = base <= todayStr ? '推到明天' : '顺延一天';
  const dow = calendarDate(anchor).getDay(); // 0=Sun..6=Sat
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
