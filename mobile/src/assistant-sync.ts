import { useEffect } from 'react';
import { deepSeekHistoryKey } from './demo-storage';
export type Kind = 'history' | 'memory';
type Base = { version: string | null; epoch: number; hash: string };
const key = (uid: string, k: Kind) => 'wb:assistant-sync:' + k + ':' + uid;
const states = new Map<string, string>();
const jobs = new Set<string>();
export function status(uid: string, k: Kind) {
  return states.get(key(uid, k)) ?? '等待同步';
}
function report(id: string, text: string) {
  if (states.get(id) === text) return;
  states.set(id, text);
  window.dispatchEvent(new Event('wb-sync-state'));
}
const canonical = (obj: unknown) =>
  JSON.stringify(obj, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
async function hash(value: unknown) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(value))),
    ),
  ).join('-');
}
export async function syncAssistant(uid: string, k: Kind, choose?: 'local' | 'remote') {
  const id = key(uid, k);
  if (jobs.has(id)) return;
  jobs.add(id);
  try {
    if (!navigator.onLine) {
      report(id, '离线，联网后继续');
      return;
    }
    const { requireClient } = await import('./cloud-auth');
    const storage = deepSeekHistoryKey + ':cloud:' + uid + (k === 'memory' ? ':preferences' : '');
    const baseKey = 'wb:assistant-base:' + k + ':' + uid;
    const base: Base | null = JSON.parse(localStorage.getItem(baseKey) || 'null');
    const raw = localStorage.getItem(storage);
    const rpc = async (known: string | null, payload?: unknown, epoch?: number) => {
      const { data, error } = await requireClient().rpc('workbench_assistant_sync', {
        account: uid,
        kind: k,
        known,
        payload,
        epoch,
      });
      if (error || !data) throw Error();
      return data as { epoch: number; version: string | null; value: unknown };
    };
    const remote = await rpc(choose || !raw ? null : (base?.version ?? null));
    if (!raw && !remote.value && !remote.version) {
      report(id, '已同步');
      return;
    }
    const schema =
      k === 'history'
        ? (await import('./assistant-conversations')).storeSchema
        : (await import('./assistant-profile')).profile;
    const parse = (value: unknown) => schema.parse(value);
    const local = raw ? parse(JSON.parse(raw)) : null;
    const digest = await hash(local);
    const unchanged = () => raw === localStorage.getItem(storage);
    if (!unchanged()) return;
    if (
      base &&
      remote.version === base.version &&
      base.epoch === remote.epoch &&
      digest === base.hash &&
      !choose
    ) {
      report(id, '已同步');
      return;
    }
    const changed = !!base && (base.version !== remote.version || base.epoch !== remote.epoch);
    let value = local,
      version = remote.version;
    const foreign = remote.value ? parse(remote.value) : null;
    const conflict =
      !!local &&
      ((!base && !!version) ||
        (changed && digest !== base?.hash) ||
        (!base && remote.epoch > 0 && !version) ||
        (!version && changed));
    if (conflict && digest !== (await hash(foreign))) {
      if (!choose) {
        report(id, '需要核对');
        return;
      }
      if (!unchanged()) return;
      localStorage.setItem(
        'wb:conflict:ai-' + k + '-' + crypto.randomUUID() + ':' + uid,
        JSON.stringify({ reason: 'AI 同步前备份', op: choose === 'local' ? foreign : local }),
      );
    }
    if (!unchanged()) return;
    if (choose === 'remote' || (!choose && foreign && (changed || !base || !local))) {
      value = foreign;
      if (value) localStorage.setItem(storage, JSON.stringify(value));
      else localStorage.removeItem(storage);
      window.dispatchEvent(
        new StorageEvent('storage', { key: storage, newValue: localStorage.getItem(storage) }),
      );
    } else if (
      local &&
      (choose === 'local' || !base || digest !== base.hash) &&
      (!foreign || digest !== (await hash(foreign)))
    ) {
      if (!unchanged()) return;
      version = (await rpc(remote.version, local, remote.epoch)).version;
    }
    localStorage.setItem(
      baseKey,
      JSON.stringify({ version, epoch: remote.epoch, hash: await hash(value) }),
    );
    report(id, '已同步');
  } catch {
    report(id, '同步未完成，点按重试');
  } finally {
    jobs.delete(id);
  }
}
export function useAssistantSync(uid?: string) {
  useEffect(() => {
    if (!uid) return;
    const run = () => {
      if (!document.hidden)
        for (const k of ['history', 'memory'] as const) void syncAssistant(uid, k);
    };
    const timer = window.setInterval(run, 60000);
    let delay = window.setTimeout(run, 1200);
    const later = (event: Event) => {
      const kind = event instanceof CustomEvent ? event.detail : undefined;
      if (kind === 'memory' || kind === 'history') report(key(uid, kind), '等待同步');
      clearTimeout(delay);
      delay = window.setTimeout(run, 1600);
    };
    window.addEventListener('wb-ai-change', later);
    window.addEventListener('online', run);
    document.addEventListener('visibilitychange', run);
    return () => {
      clearTimeout(delay);
      clearInterval(timer);
      window.removeEventListener('wb-ai-change', later);
      window.removeEventListener('online', run);
      document.removeEventListener('visibilitychange', run);
    };
  }, [uid]);
}
