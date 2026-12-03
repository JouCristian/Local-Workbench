import { useEffect, useState } from 'react';
import type { Data } from '../../src/domain/model';
import { activeData } from '../../src/domain/records';
import { readSyncedWorkspace } from './cloud-auth';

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
};

export function useCloudWorkspace(
  uid: string | undefined,
  routeKey: string,
  online: boolean,
): WorkspaceView {
  const [current, setCurrent] = useState<{ uid: string; revision?: number; view: WorkspaceView }>();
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
      if (document.visibilityState === 'hidden') return;
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      void readSyncedWorkspace(owner, signal, revision)
        .then(async (row) => {
          if (signal.aborted) return;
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
            setCurrent({ uid: owner, view: { phase: 'empty' } });
            return;
          }
          const { syncedWorkspaceSchema } = await import('./cloud-workspace-schema');
          if (signal.aborted) return;
          const receipt = syncedWorkspaceSchema.parse(row);
          revision = receipt.revision;
          setCurrent((previous) => {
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
          if (signal.aborted) return;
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
  return online ? (view ?? { phase: 'loading' }) : { ...view, phase: 'offline' };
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
