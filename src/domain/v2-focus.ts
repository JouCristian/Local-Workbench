import { localDate } from './dates';
import type { FocusDayMinutes, FocusRecord } from '../data/v2';

export type FocusClock = {
  started: number;
  pausedAt?: number;
  pausedMs: number;
  segments: [number, number][];
  since: number;
};

export type FocusModeKind = 'stopwatch' | 'countdown' | 'schedule' | 'pomodoro';

export type ActiveFocusCheckpoint = {
  id: string;
  mode: FocusModeKind;
  clock: FocusClock;
  targetMs: number; // 0 for stopwatch
  scheduleId: string;
  taskId: string | null;
  projectId: string | null;
  title: string;
  scheduleTitle?: string;
  plannedEndMs?: number | null;
  pomodoroPhase?: 'work' | 'short_break' | 'long_break';
  pomodoroRound?: number;
  pomodoroWorkMin?: number;
  pomodoroBreakMin?: number;
  pomodoroLongBreakMin?: number;
};

export function beginClock(now = Date.now()): FocusClock {
  return { started: now, since: now, pausedMs: 0, segments: [] };
}

export function elapsedClockMs(c: FocusClock, now = Date.now()): number {
  return Math.max(0, (c.pausedAt ?? now) - c.started - c.pausedMs);
}

export function pauseClock(c: FocusClock, now = Date.now()): FocusClock {
  if (c.pausedAt != null) return c;
  const at = Math.max(c.since, now);
  return { ...c, pausedAt: at, segments: [...c.segments, [c.since, at]] };
}

export function resumeClock(c: FocusClock, now = Date.now()): FocusClock {
  if (c.pausedAt == null) return c;
  const at = Math.max(c.pausedAt, now);
  return { ...c, since: at, pausedMs: c.pausedMs + (at - c.pausedAt), pausedAt: undefined };
}

export function finishClock(c: FocusClock, now = Date.now()): {
  started: number;
  ended: number;
  duration: number;
  pausedMs: number;
  segments: [number, number][];
  minutes: FocusDayMinutes[];
} {
  const closed = c.pausedAt != null ? c : pauseClock(c, now);
  const ended = closed.pausedAt ?? now;
  const segments = normalizeSegments(closed.segments, closed.started, ended);
  const duration = segments.reduce((sum, [a, b]) => sum + (b - a), 0);
  const pausedMs = Math.max(0, ended - closed.started - duration);
  const minutes = computeDailyMinutes(segments);
  return { started: closed.started, ended, duration, pausedMs, segments, minutes };
}

export function displayClockTime(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor(sec / 60) % 60;
  const s = sec % 60;
  return (h > 0 ? [h, m, s] : [m, s]).map((n) => String(n).padStart(2, '0')).join(':');
}

export function formatHHmm(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function parseLocalDateTime(day: string, hhmm: string): number {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
}

/** Split effective segments across local calendar days with largest-remainder rounding so sum === total minutes. */
export function computeDailyMinutes(segments: [number, number][]): FocusDayMinutes[] {
  const totals = new Map<string, number>();
  for (const [start, end] of segments) {
    for (let t = start; t < end; ) {
      const d = new Date(t);
      const day = localDate(d);
      d.setHours(24, 0, 0, 0);
      const stop = Math.min(end, d.getTime());
      totals.set(day, (totals.get(day) ?? 0) + (stop - t));
      t = stop;
    }
  }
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
  return rows
    .filter((r) => r.minutes > 0)
    .map(({ day, minutes }) => ({ day, minutes }));
}

export function normalizeSegments(
  parts: [number, number][],
  started: number,
  ended: number,
): [number, number][] {
  const merged: [number, number][] = [];
  for (const [a, b] of [...parts].sort((x, y) => x[0] - y[0])) {
    const s = Math.max(a, started);
    const e = Math.min(b, ended);
    if (s >= e) continue;
    const last = merged.at(-1);
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

export function focusSpans(r: FocusRecord): [number, number][] {
  if (r.segments && r.segments.length > 0) return r.segments;
  // Never inflate a legacy paused record into its full wall span when segments are absent.
  const effectiveEnd = r.duration > 0 ? Math.min(r.ended, r.started + r.duration) : r.ended;
  return [[r.started, effectiveEnd]];
}

export function focusOverlaps(a: FocusRecord, b: FocusRecord): boolean {
  if (a.id === b.id) return false;
  return focusSpans(a).some(([s, e]) => focusSpans(b).some(([x, y]) => x < e && y > s));
}

/**
 * Rebuild a FocusRecord with explicit effective segments.
 * Preserves pause exclusion accurately: e.g. 114m span with 61m pause => 53m duration!
 */
export function buildFocusRecordWithSpans(
  base: FocusRecord,
  parts: [number, number][],
  started = base.started,
  ended = base.ended,
): FocusRecord {
  if (!Number.isFinite(started + ended) || started >= ended) {
    throw new Error('结束时间需晚于开始时间');
  }
  if (ended > Date.now() + 2000) {
    throw new Error('不能记录未来的专注');
  }
  if (ended - started > 86400000 && ended - started > base.ended - base.started) {
    throw new Error('单次记录跨度不能超过 24 小时');
  }
  const segments = normalizeSegments(parts, started, ended);
  const duration = segments.reduce((sum, [a, b]) => sum + (b - a), 0);
  if (duration < 60000) {
    throw new Error('有效专注至少需要 1 分钟');
  }
  const pausedMs = Math.max(0, ended - started - duration);
  return {
    ...base,
    started,
    ended,
    segments,
    duration,
    pausedMs,
    minutes: computeDailyMinutes(segments),
  };
}

/**
 * Edit start/end of a record while PRESERVING internal pause gaps.
 * Example: 114m span with 61m pause (53m effective). Editing without restoring pauses keeps pauses excluded!
 */
export function resizeFocusRecord(record: FocusRecord, newStarted: number, newEnded: number): FocusRecord {
  if (!record.segments?.length && record.ended - record.started - record.duration >= 60000) {
    throw new Error('旧记录缺少暂停分段位置，请先明确选择「补回全部暂停」或保留原时长');
  }
  const existing = focusSpans(record);
  const parts: [number, number][] = [
    ...(newStarted < record.started ? ([[newStarted, record.started]] as [number, number][]) : []),
    ...existing,
    ...(newEnded > record.ended ? ([[record.ended, newEnded]] as [number, number][]) : []),
  ];
  return buildFocusRecordWithSpans(record, parts, newStarted, newEnded);
}

/** Explicitly restore all paused time into effective focus duration (user-triggered only). */
export function restoreAllPauses(record: FocusRecord): FocusRecord {
  return buildFocusRecordWithSpans(record, [[record.started, record.ended]], record.started, record.ended);
}

/** Truncate focus record to a planned end timestamp (preserves pause exclusions before cutoff). */
export function truncateFocusRecord(record: FocusRecord, cutoffMs: number): FocusRecord {
  if (cutoffMs <= record.started + 60000) {
    throw new Error('截断时间太早，有效专注不足 1 分钟');
  }
  return buildFocusRecordWithSpans(record, focusSpans(record), record.started, Math.min(record.ended, cutoffMs));
}

export function createManualFocusRecord(day: string, startHHmm: string, endHHmm: string, endDay = day): FocusRecord {
  const started = parseLocalDateTime(day, startHHmm);
  const ended = parseLocalDateTime(endDay, endHHmm);
  return buildFocusRecordWithSpans(
    {
      id: crypto.randomUUID(),
      scheduleId: '',
      taskId: null,
      projectId: null,
      title: '自由专注',
      source: 'manual',
      started,
      ended,
      duration: Math.max(0, ended - started),
      pausedMs: 0,
      segments: [[started, ended]],
      minutes: [],
    },
    [[started, ended]],
    started,
    ended,
  );
}

export async function computeFocusVersion(r: FocusRecord): Promise<string> {
  const raw = JSON.stringify([
    r.id,
    r.version ?? '',
    r.started,
    r.ended,
    r.segments,
    r.scheduleId,
    r.taskId,
    r.projectId,
    r.title,
  ]);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

const CHECKPOINT_KEY = 'wb:desktop:active-focus:v1';

export function readActiveCheckpoint(): ActiveFocusCheckpoint | null {
  try {
    const raw = localStorage.getItem(CHECKPOINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveFocusCheckpoint;
    if (!parsed?.id || !parsed.clock?.started) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveActiveCheckpoint(cp: ActiveFocusCheckpoint | null) {
  try {
    if (!cp) localStorage.removeItem(CHECKPOINT_KEY);
    else localStorage.setItem(CHECKPOINT_KEY, JSON.stringify(cp));
  } catch {
    /* ignore */
  }
}
