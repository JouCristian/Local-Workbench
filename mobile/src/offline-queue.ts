import type { Data } from '../../src/domain/model';
import { splitSpans } from '../../supabase/functions/workbench-reminders/spans';
import { scheduleIdentity } from '../../src/domain/records';
import { applyWorkspaceChanges, type WorkspaceChange } from './workspace-edit';
import type { FocusRecord } from './focus-records';

export type CachedWorkspace = {
  revision: number;
  syncedAt: string;
  workspace: Data;
};

export type QueuedWorkspaceOp = {
  id: string;
  createdAt: string;
  changes: WorkspaceChange[];
  links?: Record<string, string>;
};

export type QueuedFocusOp = {
  id: string;
  action: 'save' | 'delete';
  entry: FocusRecord;
  previous?: string;
  queuedAt: string;
  token?: string;
  epoch?: number;
};

const bus = new EventTarget();
const wsCacheKey = (uid: string) => 'wb:ws-cache:' + uid;
const wsOutboxKey = (uid: string) => 'wb:ws-outbox:' + uid;
const focusOutboxKey = (uid: string) => 'wb:focus-outbox:' + uid;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function readWorkspaceCache(uid: string): CachedWorkspace | null {
  const cached = readJson<CachedWorkspace | null>(wsCacheKey(uid), null);
  if (
    !cached ||
    typeof cached !== 'object' ||
    typeof cached.revision !== 'number' ||
    !cached.workspace ||
    !Array.isArray(cached.workspace.schedules)
  ) {
    return null;
  }
  return cached;
}

export function writeWorkspaceCache(uid: string, snapshot: CachedWorkspace) {
  writeJson(wsCacheKey(uid), snapshot);
}

type Kind = 'ws' | 'focus';
type Op = QueuedWorkspaceOp | QueuedFocusOp;
const opKey = (uid: string, k: Kind, o: Op) =>
  'wb:pending:' +
  k +
  ':' +
  ('entry' in o ? (o.token ?? o.id + '-' + o.queuedAt) : o.id) +
  ':' +
  uid;
function notify(uid: string, k: Kind) {
  bus.dispatchEvent(new Event(k + ':' + uid));
}
function put(key: string, value: unknown) {
  if (!writeJson(key, value)) throw Error('本机存储不足或不可用，改动未保存。请释放空间后重试。');
}
function items<T extends Op>(uid: string, k: Kind) {
  const old = k === 'ws' ? wsOutboxKey(uid) : focusOutboxKey(uid);
  const map = new Map<string, T>();
  try {
    const raw = localStorage.getItem(old);
    if (raw) {
      const rows = JSON.parse(raw) as T[];
      for (const op of rows) map.set(opKey(uid, k, op), op);
    }
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith('wb:pending:' + k + ':') || !key.endsWith(':' + uid)) continue;
      const value = localStorage.getItem(key);
      if (value) map.set(key, JSON.parse(value));
    }
  } catch {
    queueMicrotask(() => bus.dispatchEvent(new Event('error:' + uid)));
  }
  return [...map.values()].sort((a, b) =>
    ('entry' in a ? a.queuedAt : a.createdAt).localeCompare(
      'entry' in b ? b.queuedAt : b.createdAt,
    ),
  );
}
export const readWorkspaceOutbox = (uid: string) => items<QueuedWorkspaceOp>(uid, 'ws');
export const readFocusOutbox = (uid: string) => items<QueuedFocusOp>(uid, 'focus');
export function enqueueWorkspaceOp(uid: string, op: QueuedWorkspaceOp) {
  put(opKey(uid, 'ws', op), op);
  notify(uid, 'ws');
}
export function enqueueFocusOp(uid: string, op: QueuedFocusOp) {
  op.token = crypto.randomUUID();
  put(opKey(uid, 'focus', op), op);
  notify(uid, 'focus');
}
export function finishOp(uid: string, op: Op, reason?: string) {
  const k = 'entry' in op ? 'focus' : 'ws';
  const key = opKey(uid, k, op);
  const old = k === 'ws' ? wsOutboxKey(uid) : focusOutboxKey(uid);
  const legacy = localStorage.getItem(old);
  if (reason) put(key.replace('wb:pending:', 'wb:conflict:'), { reason, op });
  if (legacy) {
    const rest = (JSON.parse(legacy) as Op[]).filter((x) => opKey(uid, k, x) !== key);
    if (rest.length) put(old, rest);
    else localStorage.removeItem(old);
  }
  localStorage.removeItem(key);
  notify(uid, k);
}
export function subscribeQueueError(uid: string, fn: () => void) {
  bus.addEventListener('error:' + uid, fn);
  return () => bus.removeEventListener('error:' + uid, fn);
}
function subscribe(uid: string, k: Kind, listener: () => void) {
  const channel = k + ':' + uid;
  const storage = (e: StorageEvent) => {
    if (e.key?.endsWith(':' + uid) && e.key.startsWith('wb:pending:' + k + ':')) listener();
  };
  bus.addEventListener(channel, listener);
  window.addEventListener('storage', storage);
  return () => {
    bus.removeEventListener(channel, listener);
    window.removeEventListener('storage', storage);
  };
}
export const subscribeWorkspaceOutbox = (uid: string, fn: () => void) => subscribe(uid, 'ws', fn);
export const subscribeFocusOutbox = (uid: string, fn: () => void) => subscribe(uid, 'focus', fn);

export function totalPendingCount(uid?: string): number {
  if (!uid) return 0;
  return readWorkspaceOutbox(uid).length + readFocusOutbox(uid).length;
}

export function subscribePendingCount(uid: string, listener: () => void) {
  const u1 = subscribeWorkspaceOutbox(uid, listener);
  const u2 = subscribeFocusOutbox(uid, listener);
  return () => {
    u1();
    u2();
  };
}

export function isOfflineOrNetworkError(cause: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (!cause) return false;
  const name =
    typeof cause === 'object' && 'name' in cause ? String((cause as { name?: unknown }).name) : '';
  const message =
    cause instanceof Error
      ? cause.message
      : typeof cause === 'object' && 'message' in cause
        ? String((cause as { message?: unknown }).message)
        : String(cause);
  if (name === 'AbortError' || name === 'TimeoutError' || name === 'TypeError') return true;
  return /network|failed to fetch|load failed|fetch|timeout|timed out|offline|离线|网络|连接|ECONN|502|503|504/i.test(
    message,
  );
}

export function prepareWorkspaceDocument(base: Data, changes: WorkspaceChange[]): Data {
  const logical = applyWorkspaceChanges(base, changes);
  const schedules = splitSpans(logical.schedules);
  const originals = new Set(logical.schedules.map((s) => s.id));
  const seen = new Set(logical.schedules.map(scheduleIdentity));
  for (const s of schedules) {
    if (!originals.has(s.id)) {
      const slot = scheduleIdentity(s);
      if (seen.has(slot)) throw Error('跨天时段与同一事项的零点安排重复，请调整时间。');
      seen.add(slot);
    }
  }
  return { ...logical, schedules };
}

export function applyPendingWorkspaceOps(base: Data, ops: QueuedWorkspaceOp[]): Data {
  let doc = base;
  for (const op of ops) {
    try {
      doc = prepareWorkspaceDocument(doc, op.changes);
    } catch {
      // Skip unapplicable stale entry during preview hydration; flush reconciles it cleanly.
    }
  }
  return doc;
}
