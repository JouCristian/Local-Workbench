import { localDate } from '../../src/domain/dates';
import { dailyMinutes } from './focus-time';
import {
  enqueueFocusOp,
  isOfflineOrNetworkError,
  readFocusOutbox,
  finishOp,
} from './offline-queue';

export type FocusDayMinutes = { day: string; minutes: number };
export type FocusRecord = {
  id: string;
  scheduleId: string;
  version?: string;
  projectId?: string | null;
  title?: string;
  segments?: [number, number][];
  original?: Pick<FocusRecord, 'started' | 'ended' | 'duration' | 'minutes' | 'segments'>;
  source?: 'manual' | 'timer';
  pausedMs?: number;
  scheduleTitle?: string;
  taskId?: string | null;
  started: number;
  ended: number;
  duration: number;
  minutes: FocusDayMinutes[];
};

const bus = new EventTarget();
const keyOf = (scope: string) => 'wb:focus-records:' + scope;

export function readFocusRecords(scope: string, base = false): FocusRecord[] {
  try {
    const raw = JSON.parse(localStorage.getItem(keyOf(scope)) || '{}') as Record<
      string,
      Partial<FocusRecord>
    >;
    if (!raw || typeof raw !== 'object') return [];
    if (!base)
      for (const op of readFocusOutbox(scope)) {
        if (op.action === 'delete') delete raw[op.id];
        else raw[op.id] = op.entry;
      }
    const list: FocusRecord[] = [];
    for (const [id, entry] of Object.entries(raw)) {
      if (!entry || typeof entry !== 'object') continue;
      const started = typeof entry.started === 'number' ? entry.started : 0;
      const duration = typeof entry.duration === 'number' ? Math.max(0, entry.duration) : 0;
      const ended =
        typeof entry.ended === 'number' && entry.ended >= started
          ? entry.ended
          : started + duration;
      if (!started) continue;
      const mins = Array.isArray(entry.minutes)
        ? entry.minutes.filter((m): m is FocusDayMinutes =>
            Boolean(
              m && typeof m.day === 'string' && typeof m.minutes === 'number' && m.minutes > 0,
            ),
          )
        : dailyMinutes({
            started,
            pausedAt: ended,
            pausedMs: 0,
            since: started,
            segments: [[started, duration ? Math.min(ended, started + duration) : ended]],
          });
      list.push({
        ...entry,
        id,
        scheduleId: typeof entry.scheduleId === 'string' ? entry.scheduleId : '',
        scheduleTitle: typeof entry.scheduleTitle === 'string' ? entry.scheduleTitle : undefined,
        taskId: typeof entry.taskId === 'string' ? entry.taskId : null,
        started,
        ended,
        duration:
          duration ||
          mins.reduce((sum, m) => sum + m.minutes * 60000, 0) ||
          Math.max(0, ended - started),
        minutes: mins,
      });
    }
    return list.sort((a, b) => a.started - b.started);
  } catch {
    return [];
  }
}

export function subscribeFocusRecords(scope: string, listener: () => void) {
  bus.addEventListener(scope, listener);
  const storage = (e: StorageEvent) => {
    if (
      e.key === keyOf(scope) ||
      (e.key?.startsWith('wb:pending:focus:') && e.key.endsWith(':' + scope)) ||
      e.key === meta(scope)
    )
      listener();
  };
  window.addEventListener('storage', storage);
  return () => {
    bus.removeEventListener(scope, listener);
    window.removeEventListener('storage', storage);
  };
}

const pad2 = (n: number) => String(n).padStart(2, '0');
export function formatHHmm(ms: number) {
  const d = new Date(ms);
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

export type DayFocusSlot = {
  record: FocusRecord;
  dayMinutes: number;
  startTime: string;
  endTime: string;
  crossesNextDay: boolean;
  rangeLabel: string;
};

export function focusRecordsForDay(
  scope: string,
  day: string,
  _validScheduleIds?: Set<string>,
): DayFocusSlot[] {
  const records = readFocusRecords(scope);
  const out: DayFocusSlot[] = [];
  for (const record of records) {
    const hit = record.minutes.find((m) => m.day === day && m.minutes > 0);
    if (!hit) continue;
    const dayMinutes = hit.minutes;
    const startDay = localDate(new Date(record.started)),
      endDay = localDate(new Date(record.ended));
    const startTime = formatHHmm(record.started),
      endTime = formatHHmm(record.ended);
    const crossesNextDay = endDay > startDay;
    const rangeLabel =
      (startDay < day ? startDay.slice(5) + ' ' : '') +
      startTime +
      ' – ' +
      (endDay > day ? endDay.slice(5) + ' ' : '') +
      endTime;
    out.push({
      record,
      dayMinutes,
      startTime,
      endTime,
      crossesNextDay,
      rangeLabel,
    });
  }
  return out;
}

export type FocusSessionEntry = {
  id: string;
  date: string;
  start_time: string;
  end_time: string;
  crosses_next_day: boolean;
  minutes: number;
  schedule_id: string;
  schedule_title: string;
  task_id: string | null;
};

export function focusRecordsInRange(
  scope: string,
  fromDay: string,
  toDay: string,
  _validScheduleIds?: Set<string>,
  scheduleId?: string,
): FocusSessionEntry[] {
  const records = readFocusRecords(scope);
  const out: FocusSessionEntry[] = [];
  for (const record of records) {
    if (scheduleId && record.scheduleId !== scheduleId) continue;
    const startDay = localDate(new Date(record.started));
    const endDay = localDate(new Date(record.ended));
    const matchedDays = record.minutes.filter(
      (m) => m.day >= fromDay && m.day <= toDay && m.minutes > 0,
    );
    if (!matchedDays.length) continue;
    const totalMinutes = matchedDays.reduce((sum, m) => sum + m.minutes, 0);
    out.push({
      id: record.id,
      date: startDay,
      start_time: formatHHmm(record.started),
      end_time: formatHHmm(record.ended),
      crosses_next_day: endDay > startDay,
      minutes: totalMinutes,
      schedule_id: record.scheduleId,
      schedule_title: record.title ?? record.scheduleTitle ?? '专注记录',
      task_id: record.taskId ?? null,
    });
  }
  return out;
}

export function parseLocalDateTime(day: string, hhmm: string): number {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
}

type Span = [number, number];
export function spans(r: FocusRecord): Span[] {
  return r.segments ?? [[r.started, r.ended]];
}
export function overlaps(a: FocusRecord, b: FocusRecord) {
  return a.id !== b.id && spans(a).some(([s, e]) => spans(b).some(([x, y]) => x < e && y > s));
}
export function withSpans(
  r: FocusRecord,
  parts: Span[],
  started = r.started,
  ended = r.ended,
): FocusRecord {
  if (!Number.isFinite(started + ended) || started >= ended) throw Error('结束时间需晚于开始时间');
  if (ended > Date.now() + 1000) throw Error('不能记录未来的专注');
  if (ended - started > 86400000 && ended - started > r.ended - r.started)
    throw Error('单次补录不能超过 24 小时');
  const segments: Span[] = [];
  for (const [a, b] of [...parts].sort((x, y) => x[0] - y[0])) {
    const s = Math.max(a, started),
      e = Math.min(b, ended);
    if (s >= e) continue;
    const last = segments.at(-1);
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else segments.push([s, e]);
  }
  const duration = segments.reduce((n, [a, b]) => n + b - a, 0);
  if (duration < 60000) throw Error('有效专注至少需要 1 分钟');
  const pausedMs = ended - started - duration;
  return {
    ...r,
    started,
    ended,
    segments,
    duration,
    pausedMs,
    minutes: dailyMinutes({ started, segments, pausedMs, pausedAt: ended, since: started }),
  };
}
export function resize(r: FocusRecord, s: number, e: number) {
  if (!r.segments && r.ended - r.started > r.duration)
    throw Error('旧记录缺少暂停位置，请先明确选择按整段重算');
  return withSpans(r, [[s, r.started], ...spans(r), [r.ended, e]], s, e);
}
export function gaps(r: FocusRecord) {
  const result: Span[] = [];
  let pos = r.started;
  for (const [s, e] of spans(r)) {
    if (s > pos) result.push([pos, s]);
    pos = e;
  }
  if (pos < r.ended) result.push([pos, r.ended]);
  return result;
}
export function snapshot({ started, ended, minutes, segments, duration }: FocusRecord) {
  return { started, ended, minutes, segments, duration };
}
export function manual(day: string): FocusRecord {
  const ended = Math.min(Math.floor(Date.now() / 60000) * 60000, parseLocalDateTime(day, '23:59'));
  const started = Math.max(ended - 1800000, parseLocalDateTime(day, '00:00'));
  return {
    id: crypto.randomUUID(),
    source: 'manual',
    started,
    ended,
    duration: Math.max(0, ended - started),
    scheduleId: '',
    title: '自由专注',
    minutes: [],
    segments: [[started, ended]],
  };
}
const meta = (uid: string) => 'wb:focus-sync:' + uid;
type Cloud = {
  revision: number;
  epoch: number;
  records: Record<string, FocusRecord | null>;
  actual: Record<string, number>;
};
function state(uid: string): { revision: number; epoch: number } | null {
  return JSON.parse(localStorage.getItem(meta(uid)) || 'null');
}
async function exchange(
  uid: string,
  action: string,
  entry?: unknown,
  previous?: string,
  originalEpoch?: number,
): Promise<void> {
  const [{ requireClient }, { applyFocusTotals }] = await Promise.all([
    import('./cloud-auth'),
    import('./growth-sync'),
  ]);
  const before = state(uid);
  const { data, error } = await requireClient().rpc('workbench_focus_sync', {
    known:
      localStorage.getItem(keyOf(uid)) && localStorage.getItem('wb:remainder:' + uid)
        ? before?.revision
        : undefined,
    account: uid,
    action,
    entry,
    previous,
    epoch: originalEpoch ?? before?.epoch,
  });
  if (error) {
    const reasons: Record<string, string> = {
      invalid_focus: '记录格式异常，请检查专注明细',
      focus_reset: '数据已清空，请刷新页面',
      focus_changed: '记录已在其他设备更改，请重新打开',
      focus_total: '每日总时长不一致，请先核对历史记录',
      focus_overlap: '与已有专注时间重叠，请调整起止时间',
    };
    throw Object.assign(Error(reasons[error.message] ?? '同步失败，请检查网络后重试'), {
      code: error.message,
    });
  }
  if (data === null) return;
  const cloud = data as Cloud & { patch?: Cloud['records'] };
  const current = state(uid);
  if (before && !current) throw Error('账户数据已重置，请刷新后再试');
  if (current && current.revision > cloud.revision) return;
  if (cloud.patch) {
    if (current?.revision !== before?.revision || !localStorage.getItem(keyOf(uid)))
      return exchange(uid, 'read');
    cloud.records = { ...JSON.parse(localStorage.getItem(keyOf(uid))!), ...cloud.patch };
  }
  if (action === 'import' && Array.isArray(entry)) {
    const unmatched = entry.filter(
      (r) =>
        !cloud.records[r.id] ||
        cloud.records[r.id]?.started !== r.started ||
        cloud.records[r.id]?.duration !== r.duration,
    );
    if (unmatched.length) {
      const k = 'wb:focus-unmatched:' + uid;
      const previous = JSON.parse(localStorage.getItem(k) || '[]') as FocusRecord[];
      localStorage.setItem(
        k,
        JSON.stringify([...new Map([...previous, ...unmatched].map((r) => [r.id, r])).values()]),
      );
    }
  }
  const remainder = { ...cloud.actual };
  for (const r of Object.values(cloud.records))
    if (r)
      for (const m of r.minutes)
        remainder[m.day] = Math.max(0, (remainder[m.day] ?? 0) - m.minutes);
  const remainderKey = 'wb:remainder:' + uid;
  const rows = JSON.stringify(
    Object.fromEntries(Object.entries(cloud.records).filter(([, v]) => v)),
  );
  const changed = localStorage.getItem(keyOf(uid)) !== rows;
  localStorage.setItem(keyOf(uid), rows);
  localStorage.setItem(remainderKey, JSON.stringify(remainder));
  applyFocusTotals(uid, cloud.actual);
  localStorage.setItem(meta(uid), JSON.stringify({ revision: cloud.revision, epoch: cloud.epoch }));
  if (changed) bus.dispatchEvent(new Event(uid));
}
const pending = new Map<string, Promise<void>>();
const focusBusinessErrors = new Set([
  'invalid_focus',
  'focus_reset',
  'focus_changed',
  'focus_total',
  'focus_overlap',
]);

async function flushFocusOutbox(uid: string) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  let queue = readFocusOutbox(uid);
  if (!queue.length) return;
  while (queue.length) {
    const op = queue[0];
    try {
      await exchange(uid, op.action, op.entry, op.previous, op.epoch ?? 0);
      finishOp(uid, op);
    } catch (e) {
      if (!(e instanceof Error && 'code' in e && focusBusinessErrors.has(String(e.code)))) throw e;
      finishOp(uid, op, e.message);
      localStorage.removeItem('wb:remainder:' + uid);
      await exchange(uid, 'read');
    } finally {
      queue = queue.slice(1);
      bus.dispatchEvent(new Event(uid));
    }
  }
}

export function syncFocus(uid: string) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve();
  const p = pending.get(uid);
  if (p) return p;
  const job = (async () => {
    const legacy = state(uid)
      ? []
      : readFocusRecords(uid, true).map((r) => ({ ...r, version: r.version ?? 'legacy' }));
    await exchange(uid, legacy.length ? 'import' : 'read', legacy.length ? legacy : undefined);
    await flushFocusOutbox(uid);
  })().finally(() => pending.delete(uid));
  pending.set(uid, job);
  return job;
}

async function commitFocusLocally(
  scope: string,
  uid: string | undefined,
  all: FocusRecord[],
  old: FocusRecord | undefined,
  next: FocusRecord,
  remove: boolean,
  previous?: string,
) {
  const rows = Object.fromEntries(all.map((x) => [x.id, x]));
  if (remove) delete rows[next.id];
  else rows[next.id] = next;
  if (!uid) localStorage.setItem(keyOf(scope), JSON.stringify(rows));
  else {
    enqueueFocusOp(uid, {
      epoch: state(uid)?.epoch ?? 0,
      id: next.id,
      action: remove ? 'delete' : 'save',
      entry: next,
      previous,
      queuedAt: new Date().toISOString(),
    });
  }
  bus.dispatchEvent(new Event(scope));
}

export async function persist(
  scope: string,
  uid: string | undefined,
  r: FocusRecord,
  remove = false,
) {
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (uid && online && !state(uid)) {
    try {
      await syncFocus(uid);
    } catch {
      // Proceed locally if network is unavailable.
    }
  }
  const all = readFocusRecords(scope);
  const old = all.find((x) => x.id === r.id);
  if (!remove) {
    if (r.duration < 60000 || !r.minutes.length)
      throw Error('请调整起止时间，有效专注至少需要 1 分钟');
    const conflict = all.find((b) => overlaps(r, b));
    if (conflict && (!old || JSON.stringify(spans(old)) !== JSON.stringify(spans(r))))
      throw Error(
        '与「' + (conflict.title || conflict.scheduleTitle || '自由专注') + '」重叠，请调整时间',
      );
  }
  const version = JSON.stringify([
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
  const next = { ...r, version: await fingerprint(version) };
  const previous = r.version ?? (r.source ? undefined : old ? 'legacy' : undefined);
  if (uid) {
    if (!online || readFocusOutbox(uid).length > 0) {
      await commitFocusLocally(scope, uid, all, old, next, remove, previous);
      return;
    }
    try {
      await exchange(uid, remove ? 'delete' : 'save', next, previous);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      const isBusiness =
        focusBusinessErrors.has(msg) || /已清空|其他设备更改|总时长不一致|重叠/.test(msg);
      if (!isBusiness && (isOfflineOrNetworkError(e) || msg.includes('检查网络'))) {
        await commitFocusLocally(scope, uid, all, old, next, remove, previous);
        return;
      }
      void syncFocus(uid).catch(() => {});
      throw e;
    }
  } else {
    await commitFocusLocally(scope, undefined, all, old, next, remove);
  }
}
async function fingerprint(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, '0')).join('');
}
export function deleteFocusRecord(scope: string, uid: string | undefined, record: FocusRecord) {
  return persist(scope, uid, record, true);
}

export async function importCheckpoint(uid: string, r: FocusRecord) {
  await exchange(uid, 'import', [{ ...r, version: 'legacy' }]);
}
