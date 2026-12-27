import { localDate } from '../../src/domain/dates';
export type Clock = {
  started: number;
  pausedAt?: number;
  pausedMs: number;
  segments: [number, number][];
  since: number;
};
export function begin(now: number): Clock {
  return { started: now, since: now, pausedMs: 0, segments: [] };
}
export function elapsed(c: Clock, now: number) {
  return Math.max(0, (c.pausedAt ?? now) - c.started - c.pausedMs);
}
export function pause(c: Clock, now: number): Clock {
  if (c.pausedAt != null) return c;
  const at = Math.max(c.since, now);
  return { ...c, pausedAt: at, segments: [...c.segments, [c.since, at]] };
}
export function resume(c: Clock, now: number): Clock {
  if (c.pausedAt == null) return c;
  const at = Math.max(c.pausedAt, now);
  return { ...c, since: at, pausedMs: c.pausedMs + at - c.pausedAt, pausedAt: undefined };
}
export function displayTime(ms: number) {
  const sec = Math.floor(ms / 1000),
    h = Math.floor(sec / 3600);
  return [...(h ? [h] : []), Math.floor(sec / 60) % 60, sec % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}
export function dailyMinutes(c: Clock) {
  const totals = new Map<string, number>();
  for (const [start, end] of c.segments) {
    for (let t = start; t < end; ) {
      const d = new Date(t),
        day = localDate(d);
      d.setHours(24, 0, 0, 0);
      const stop = Math.min(end, d.getTime());
      totals.set(day, (totals.get(day) ?? 0) + stop - t);
      t = stop;
    }
  }
  // Largest remainders keep the sum equal to total completed minutes.
  const rows = [...totals].map(([day, ms]) => ({
    day,
    minutes: Math.floor(ms / 60000),
    remainder: ms % 60000,
  }));
  let extra = Math.floor(rows.reduce((sum, r) => sum + r.remainder, 0) / 60000);
  for (const r of [...rows].sort((a, b) => b.remainder - a.remainder)) {
    if (extra-- <= 0) break;
    r.minutes++;
  }
  return rows.filter((r) => r.minutes > 0);
}
