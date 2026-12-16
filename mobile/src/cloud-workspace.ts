import { guardAssistantTimes } from './agenda-planning';
import { splitSpans } from '../../supabase/functions/workbench-reminders/spans';
import { scheduleIdentity } from '../../src/domain/records';
import { useEffect, useRef, useState } from 'react';
import type { Data } from '../../src/domain/model';
import { activeData } from '../../src/domain/records';
import { WorkspacePublishConflict, publishWorkspace, readSyncedWorkspace } from './cloud-auth';
import { applyWorkspaceChanges, type WorkspaceChange } from './workspace-edit';

export const emptyWorkspace: Data = {
  projects: [],
  stages: [],
  tasks: [],
  schedules: [],
  events: [],
};

export type WorkspaceView = {
  phase: 'demo' | 'loading' | 'account' | 'empty' | 'ready' | 'offline' | 'error';
  data?: Data;
  allData?: Data;
  syncedAt?: string;
  refreshing?: boolean;
  retry?: () => void;
  undo?: { revision: number; run: () => Promise<void>; dismiss: () => void };
  inspect?: (signal: AbortSignal) => Promise<WorkspaceSnapshot>;
  commit?: (
    changes: WorkspaceChange[],
    operation?: { submission: string; revision: number | null },
  ) => Promise<void>;
};

export type WorkspaceSnapshot = { data: Data; revision: number; writeId?: string };

export function useCloudWorkspace(
  uid: string | undefined,
  routeKey: string,
  online: boolean,
): WorkspaceView {
  const [current, setCurrent] = useState<{ uid: string; revision?: number; view: WorkspaceView }>();
  const [backup, saveBackup] = useState<{ owner: string; revision: number; data: Data }>();
  const [reload, retry] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => saveBackup(undefined), [uid]);
  const writing = useRef(false);
  const writeVersion = useRef(0);
  useEffect(() => {
    if (!uid) {
      setCurrent(undefined);
      return;
    }
    if (!online) return;
    const owner = uid;
    let controller: AbortController;
    let revision: number | undefined;
    function refresh() {
      if (document.visibilityState === 'hidden' || writing.current) return;
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      const started = writeVersion.current;
      const delay = window.setTimeout(() => {
        if (!signal.aborted) setRefreshing(true);
      }, 450);
      const stale = () => signal.aborted || started !== writeVersion.current;
      void readSyncedWorkspace(owner, signal, revision)
        .then(async (row) => {
          if (stale()) return;
          if (row === undefined) {
            setCurrent((previous) =>
              previous?.uid === owner && previous.view.phase === 'error'
                ? { ...previous, view: { ...previous.view, phase: 'ready' } }
                : previous,
            );
            return;
          }
          if (row === null) {
            revision = undefined;
            setCurrent((previous) =>
              previous?.uid === owner && previous.revision
                ? previous
                : { uid: owner, view: { phase: 'empty' } },
            );
            return;
          }
          const { syncedWorkspaceSchema } = await import('./cloud-workspace-schema');
          if (stale()) return;
          const receipt = syncedWorkspaceSchema.parse(row);
          revision = receipt.revision;
          setCurrent((previous) => {
            if (previous?.uid === owner && (previous.revision ?? 0) > receipt.revision)
              return previous;
            if (
              previous?.uid === owner &&
              previous.revision === receipt.revision &&
              previous.view.phase === 'ready'
            ) {
              return previous;
            }
            return {
              uid: owner,
              revision: receipt.revision,
              view: {
                phase: 'ready',
                data: activeData(receipt.workspace),
                allData: receipt.workspace,
                syncedAt: receipt.synced_at,
              },
            };
          });
        })
        .catch(() => {
          if (stale()) return;
          setCurrent((previous) => ({
            uid: owner,
            view: { ...(previous?.uid === owner ? previous.view : {}), phase: 'error' },
          }));
        })
        .finally(() => {
          clearTimeout(delay);
          if (!signal.aborted) setRefreshing(false);
        });
    }
    refresh();
    const interval = window.setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      controller?.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [uid, routeKey, online, reload]);

  if (!uid) return { phase: 'demo' };
  const view = current?.uid === uid ? current.view : undefined;
  if (!online) return { ...view, phase: 'offline' };
  const owner = uid;
  async function inspect(signal: AbortSignal): Promise<WorkspaceSnapshot> {
    const { syncedWorkspaceSchema } = await import('./cloud-workspace-schema');
    const row = await readSyncedWorkspace(owner, signal);
    if (row === null) return { data: emptyWorkspace, revision: 0 };
    const receipt = syncedWorkspaceSchema.parse(row);
    return { data: receipt.workspace, revision: receipt.revision, writeId: receipt.write_id };
  }
  async function write(
    changes: WorkspaceChange[],
    operation?: { submission: string; revision: number | null },
    restore?: Data,
  ) {
    if (writing.current) throw new Error('上一笔保存仍在进行。');
    if (!navigator.onLine) throw new Error('当前离线，联网后可保存。');
    writing.current = true;
    writeVersion.current++;
    try {
      const { syncedWorkspaceSchema } = await import('./cloud-workspace-schema');
      const latest = await inspect(AbortSignal.timeout(15000));
      if (operation && latest.writeId === operation.submission) return;
      if (operation && operation.revision !== null && latest.revision !== operation.revision)
        throw new WorkspacePublishConflict('预览后工作台已更新，请重新核对改动。');
      const logical = restore ?? applyWorkspaceChanges(latest.data, changes);
      if (operation && !restore) guardAssistantTimes(changes, activeData(logical),latest.data);
      const schedules = splitSpans(logical.schedules);
      const originals = new Set(logical.schedules.map((s) => s.id));
      const seen = new Set(logical.schedules.map(scheduleIdentity));
      for (const s of schedules)
        if (!originals.has(s.id)) {
          const slot = scheduleIdentity(s);
          if (seen.has(slot)) throw Error('跨天时段与同一事项的零点安排重复，请调整时间。');
          seen.add(slot);
        }
      const document = { ...logical, schedules };
      const result = await publishWorkspace(
        owner,
        latest.revision,
        operation?.submission ?? crypto.randomUUID(),
        document,
        operation ? AbortSignal.timeout(18000) : undefined,
      );
      const receipt = syncedWorkspaceSchema.parse({ workspace: document, ...result });
      saveBackup(restore ? undefined : { owner, revision: receipt.revision, data: latest.data });
      setCurrent((previous) => {
        if (previous?.uid === owner && (previous.revision ?? 0) > receipt.revision) return previous;
        return {
          uid: owner,
          revision: receipt.revision,
          view: {
            phase: 'ready',
            data: activeData(receipt.workspace),
            allData: receipt.workspace,
            syncedAt: receipt.synced_at,
          },
        };
      });
    } finally {
      writing.current = false;
    }
  }
  const undo =
    backup?.owner === owner && backup.revision === current?.revision
      ? {
          revision: backup.revision,
          run: () =>
            write([], { revision: backup.revision, submission: crypto.randomUUID() }, backup.data),
          dismiss: () => saveBackup((old) => (old === backup ? undefined : old)),
        }
      : undefined;
  return {
    ...view,
    phase: view?.phase ?? 'loading',
    commit: (changes, op) => write(changes, op),
    inspect,
    undo,
    refreshing,
    retry: () => retry((n) => n + 1),
  };
}

export function workspaceLabel(view: WorkspaceView) {
  switch (view.phase) {
    case 'demo':
      return '演示数据';
    case 'loading':
      return '正在读取云端';
    case 'account':
      return '等待完成云端账户设置';
    case 'empty':
      return '等待 Windows 首次同步';
    case 'ready':
      return '已同步';
    case 'offline':
      return view.data ? '离线 · 上次读取' : '离线 · 无已读数据';
    case 'error':
      return view.data ? '刷新失败 · 上次读取' : '云端数据读取失败';
  }
}
