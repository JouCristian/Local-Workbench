import { useEffect, useRef, useState } from 'react';
import type { Data } from '../../src/domain/model';
import { activeData } from '../../src/domain/records';
import { publishWorkspace, readSyncedWorkspace } from './cloud-auth';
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
  syncedAt?: string;
  commit?: (changes: WorkspaceChange[]) => Promise<void>;
};

export function useCloudWorkspace(
  uid: string | undefined,
  routeKey: string,
  online: boolean,
): WorkspaceView {
  const [current, setCurrent] = useState<{ uid: string; revision?: number; view: WorkspaceView }>();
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
  }, [uid, routeKey, online]);

  if (!uid) return { phase: 'demo' };
  const view = current?.uid === uid ? current.view : undefined;
  if (!online) return { ...view, phase: 'offline' };
  const owner = uid;
  async function commit(changes: WorkspaceChange[]) {
    if (writing.current) throw new Error('上一笔保存仍在进行。');
    if (!navigator.onLine) throw new Error('当前离线，联网后可保存。');
    writing.current = true;
    writeVersion.current++;
    try {
      const { syncedWorkspaceSchema } = await import('./cloud-workspace-schema');
      const row = await readSyncedWorkspace(owner, new AbortController().signal);
      const latest = row === null ? null : syncedWorkspaceSchema.parse(row);
      const document = applyWorkspaceChanges(latest?.workspace ?? emptyWorkspace, changes);
      const result = await publishWorkspace(
        owner,
        latest?.revision ?? 0,
        crypto.randomUUID(),
        document,
      );
      const receipt = syncedWorkspaceSchema.parse({ workspace: document, ...result });
      setCurrent((previous) => {
        if (previous?.uid === owner && (previous.revision ?? 0) > receipt.revision) return previous;
        return {
          uid: owner,
          revision: receipt.revision,
          view: {
            phase: 'ready',
            data: activeData(receipt.workspace),
            syncedAt: receipt.synced_at,
          },
        };
      });
    } finally {
      writing.current = false;
    }
  }
  return { ...view, phase: view?.phase ?? 'loading', commit };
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
