import { subscribeFocusRecords, readFocusRecords } from './focus-records';
import { useEffect, useState } from 'react';
import { requireClient } from './cloud-auth';
import { rawLedger, logTime } from './growth-data';

type State = {
  completions: Record<string, string>;
  actual: Record<string, number>;
  delays: Record<string, number>;
  cleared: boolean;
};
export async function growthRequest(
  account: string,
  field?: string,
  item?: string,
  payload?: unknown,
  legacy = false,
) {
  const { data, error } = await requireClient().rpc('workbench_growth', {
    account,
    field,
    item,
    payload,
    legacy,
  });
  if (error) throw error;
  return data;
}
const changes = new EventTarget();
// A slow read must not overwrite a newer save or another screen's fresher snapshot.
const revisions = new Map<string, number>();
function advance(uid: string) {
  const n = (revisions.get(uid) ?? 0) + 1;
  revisions.set(uid, n);
  return n;
}

export function applyFocusTotals(uid: string, actual: Record<string, number>) {
  advance(uid);
  const data = rawLedger(uid);
  for (const d of Object.keys(data)) delete data[d].actual;
  for (const [d, n] of Object.entries(actual)) (data[d] ??= {}).actual = n;
  localStorage.setItem('wb:growth:v1:' + uid, JSON.stringify(data));
  changes.dispatchEvent(new Event(uid));
}
export async function saveMinutes(uid: string, date: string, minutes: number) {
  const saved = await growthRequest(uid, 'actual', date, minutes);
  if (saved !== minutes) throw Error('保存失败');
  advance(uid);
  logTime(uid, date, minutes);
  changes.dispatchEvent(new Event(uid!));
}
export function useGrowthData(uid?: string, revision?: string) {
  const [version, refresh] = useState(0);
  useEffect(() => {
    if (!uid) return;
    const update = () => refresh((v) => v + 1);
    changes.addEventListener(uid, update);
    const stop = subscribeFocusRecords(uid, update);
    const reload = () => void sync().catch(() => {});
    window.addEventListener('online', reload);
    window.addEventListener('focus', reload);
    let active = true;
    async function sync() {
      const seq = advance(uid!);
      const state: State = await growthRequest(uid!);
      if (!active || !state || seq !== revisions.get(uid!)) return;
      const old = rawLedger(uid!);
      const managed = new Set(
        readFocusRecords(uid!, true).flatMap((r) => r.minutes.map((m) => m.day)),
      );
      if (!state.cleared) {
        for (const [date, entry] of Object.entries(old)) {
          for (const field of ['actual', 'delays'] as const) {
            if (!active || seq !== revisions.get(uid!)) return;
            if (
              field === 'actual' &&
              (managed.has(date) || localStorage.getItem('wb:focus-sync:' + uid))
            )
              continue;
            const value = entry[field];
            if (
              value != null &&
              state[field][date] == null &&
              Number.isInteger(value) &&
              value >= 0 &&
              value <= 1440 &&
              /^\d{4}-\d{2}-\d{2}$/.test(date)
            ) {
              const result = await growthRequest(uid!, field, date, value, true);
              if (typeof result === 'number') state[field][date] = result;
            }
          }
        }
      }
      if (!active || seq !== revisions.get(uid!)) return;
      const merged: ReturnType<typeof rawLedger> = {};
      for (const field of ['actual', 'delays'] as const)
        for (const [date, value] of Object.entries(state[field]))
          (merged[date] ??= {})[field] = value;
      const key = 'wb:growth:v1:' + uid;
      const times = 'wb:completed:' + uid;
      if (
        localStorage.getItem(key) !== JSON.stringify(merged) ||
        localStorage.getItem(times) !== JSON.stringify(state.completions)
      ) {
        localStorage.setItem(key, JSON.stringify(merged));
        localStorage.setItem(times, JSON.stringify(state.completions));
        changes.dispatchEvent(new Event(uid!));
      }
    }
    void sync().catch(() => {
      /* Retain last successful snapshot offline. */
    });
    return () => {
      stop();
      active = false;
      changes.removeEventListener(uid, update);
      window.removeEventListener('online', reload);
      window.removeEventListener('focus', reload);
    };
  }, [uid, revision]);
  return version;
}
