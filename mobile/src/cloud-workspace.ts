import { recordDeferrals } from './growth-data';
import { guardAssistantTimes } from './agenda-planning';
import { useEffect, useRef, useState } from 'react';
import type { Data } from '../../src/domain/model';
import { calendarWorkspace } from './calendar-workspace';
import { WorkspacePublishConflict, publishWorkspace, readSyncedWorkspace } from './cloud-auth';
import type { WorkspaceChange } from './workspace-edit';
import {
  applyPendingWorkspaceOps,
  enqueueWorkspaceOp,
  isOfflineOrNetworkError,
  prepareWorkspaceDocument,
  readWorkspaceCache,
  readWorkspaceOutbox,
  finishOp,
  subscribeQueueError,
  subscribePendingCount,
  totalPendingCount,
  writeWorkspaceCache,
  type QueuedWorkspaceOp,
} from './offline-queue';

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
  pendingCount?: number;
  syncNotice?: string;
  retry?: () => void;
  undo?: { revision: number; run: () => Promise<void>; dismiss: () => void };
  inspect?: (signal: AbortSignal) => Promise<WorkspaceSnapshot>;
  commit?: (
    changes: WorkspaceChange[],
    operation?: { submission: string; revision: number | null },
  ) => Promise<void>;
};

export type WorkspaceSnapshot = { data: Data; revision: number; writeId?: string };

export function canCommitWorkspace(view: WorkspaceView): view is WorkspaceView & {
  commit: NonNullable<WorkspaceView['commit']>;
} {
  return (
    Boolean(view.commit) &&
    (view.phase === 'ready' || view.phase === 'offline' || view.phase === 'error')
  );
}

function hydrateFromCache(
  uid: string,
): { uid: string; revision?: number; view: WorkspaceView } | undefined {
  const cached = readWorkspaceCache(uid);
  if (!cached) return undefined;
  const pending = readWorkspaceOutbox(uid);
  const effective = pending.length
    ? applyPendingWorkspaceOps(cached.workspace, pending)
    : cached.workspace;
  return {
    uid,
    revision: cached.revision,
    view: {
      phase: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'ready',
      data: calendarWorkspace(effective),
      allData: effective,
      syncedAt: cached.syncedAt,
    },
  };
}

export function useCloudWorkspace(
  uid: string | undefined,
  routeKey: string,
  online: boolean,
): WorkspaceView {
  const [current, setCurrent] = useState<
    { uid: string; revision?: number; view: WorkspaceView } | undefined
  >(() => (uid ? hydrateFromCache(uid) : undefined));
  const [backup, saveBackup] = useState<{ owner: string; revision: number; data: Data }>();
  const [reload, retry] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingCount, setPendingCount] = useState(() => totalPendingCount(uid));
  const [syncNotice, setSyncNotice] = useState('');
  const writing = useRef(false);
  const flushing = useRef(false);
  const writeVersion = useRef(0);

  useEffect(() => {
    saveBackup(undefined);
    setSyncNotice('');
    if (!uid) {
      setCurrent(undefined);
      setPendingCount(0);
      return;
    }
    setCurrent((prev) => (prev?.uid === uid ? prev : hydrateFromCache(uid)));
    setPendingCount(totalPendingCount(uid));
    return subscribePendingCount(uid, () => {
      setPendingCount(totalPendingCount(uid));
      try {
        if (
          Object.keys(localStorage).some(
            (k) => k.startsWith('wb:conflict:focus:') && k.endsWith(':' + uid),
          )
        )
          setSyncNotice('专注记录有冲突，已保留副本，请到数据同步核对');
      } catch {}
    });
  }, [uid]);

  useEffect(
    () =>
      uid
        ? subscribeQueueError(uid, () =>
            setSyncNotice('本机待同步数据读取异常，请先备份，勿清除缓存'),
          )
        : undefined,
    [uid],
  );
  async function inspectRemote(owner: string, signal: AbortSignal): Promise<WorkspaceSnapshot> {
    const { syncedWorkspaceSchema } = await import('./cloud-workspace-schema');
    const row = await readSyncedWorkspace(owner, signal);
    if (row === null) return { data: emptyWorkspace, revision: 0 };
    const receipt = syncedWorkspaceSchema.parse(row);
    return { data: receipt.workspace, revision: receipt.revision, writeId: receipt.write_id };
  }

  async function flushOutbox(owner: string) {
    if (flushing.current || writing.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    let queue = readWorkspaceOutbox(owner);
    if (!queue.length) return;
    flushing.current = true;
    writeVersion.current++;
    setRefreshing(true);
    let syncedAny = false;
    let skippedConflict = false;
    try {
      const { syncedWorkspaceSchema } = await import('./cloud-workspace-schema');
      let latest = await inspectRemote(owner, AbortSignal.timeout(15000));
      while (queue.length) {
        const op = queue[0];
        if (latest.writeId === op.id) {
          queue = queue.slice(1);
          finishOp(owner, op);
          syncedAny = true;
          continue;
        }
        let document: Data;
        try {
          for (const c of op.changes) {
            if (
              'checkedScheduleVersions' in c &&
              c.checkedScheduleVersions !== undefined &&
              calendarWorkspace(latest.data)
                .schedules.map((s) => s.id + ':' + s.updated_at)
                .sort()
                .join() !== c.checkedScheduleVersions
            )
              throw Error('改期前日程已变化');
            if (
              'id' in c &&
              c.table === 'tasks' &&
              op.links?.[c.id] !== taskLinks(latest.data, c.id)
            )
              throw Error('任务关联日程需要重新核对');
          }
          document = prepareWorkspaceDocument(latest.data, op.changes);
        } catch (e) {
          finishOp(owner, op, e instanceof Error ? e.message : '版本冲突');
          skippedConflict = true;
          queue = queue.slice(1);
          continue;
        }
        const result = await publishWorkspace(
          owner,
          latest.revision,
          op.id,
          document,
          AbortSignal.timeout(18000),
        );
        const receipt = syncedWorkspaceSchema.parse({ workspace: document, ...result });
        // Offline deferrals were counted at enqueue time.
        latest = { data: receipt.workspace, revision: receipt.revision, writeId: op.id };
        queue = queue.slice(1);
        finishOp(owner, op);
        writeWorkspaceCache(owner, {
          revision: receipt.revision,
          syncedAt: receipt.synced_at,
          workspace: receipt.workspace,
        });
        syncedAny = true;
      }
      const remaining = readWorkspaceOutbox(owner);
      const effective = remaining.length
        ? applyPendingWorkspaceOps(latest.data, remaining)
        : latest.data;
      setCurrent({
        uid: owner,
        revision: latest.revision,
        view: {
          phase: 'ready',
          data: calendarWorkspace(effective),
          allData: effective,
          syncedAt: new Date().toISOString(),
        },
      });
      if (skippedConflict) setSyncNotice('离线改动已保留，请到数据同步查看冲突');
      else if (syncedAny) setSyncNotice('已同步离线改动');
    } catch (cause) {
      if (!isOfflineOrNetworkError(cause)) {
        setSyncNotice('同步未完成，本机仍保留待同步改动');
      }
    } finally {
      flushing.current = false;
      setRefreshing(false);
    }
  }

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
      if (document.visibilityState === 'hidden' || writing.current || flushing.current) return;
      if (readWorkspaceOutbox(owner).length > 0) {
        void flushOutbox(owner);
        return;
      }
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
          writeWorkspaceCache(owner, {
            revision: receipt.revision,
            syncedAt: receipt.synced_at,
            workspace: receipt.workspace,
          });
          const pending = readWorkspaceOutbox(owner);
          const effective = pending.length
            ? applyPendingWorkspaceOps(receipt.workspace, pending)
            : receipt.workspace;
          setCurrent((previous) => {
            if (previous?.uid === owner && (previous.revision ?? 0) > receipt.revision)
              return previous;
            if (
              previous?.uid === owner &&
              previous.revision === receipt.revision &&
              previous.view.phase === 'ready' &&
              !pending.length
            ) {
              return previous;
            }
            return {
              uid: owner,
              revision: receipt.revision,
              view: {
                phase: 'ready',
                data: calendarWorkspace(effective),
                allData: effective,
                syncedAt: receipt.synced_at,
              },
            };
          });
        })
        .catch(() => {
          if (stale()) return;
          setCurrent((previous) => ({
            uid: owner,
            revision: previous?.uid === owner ? previous.revision : undefined,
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
    window.addEventListener('online', refresh);
    return () => {
      controller?.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [uid, routeKey, online, reload]);

  if (!uid) return { phase: 'demo' };
  const owner = uid;
  const view = current?.uid === uid ? current.view : undefined;

  async function inspect(signal: AbortSignal): Promise<WorkspaceSnapshot> {
    return inspectRemote(owner, signal);
  }

  function taskLinks(base: Data, id: string) {
    return base.schedules
      .filter((s) => s.task_id === id)
      .map((s) => s.id + ':' + s.updated_at)
      .sort()
      .join();
  }
  function queueLocally(changes: WorkspaceChange[], id = crypto.randomUUID()) {
    const base = view?.allData ?? readWorkspaceCache(owner)?.workspace ?? emptyWorkspace;
    const document = prepareWorkspaceDocument(base, changes);
    const op: QueuedWorkspaceOp = {
      id,
      links: Object.fromEntries(
        changes.flatMap((c) =>
          'id' in c && c.table === 'tasks' ? [[c.id, taskLinks(base, c.id)]] : [],
        ),
      ),
      createdAt: new Date().toISOString(),
      changes,
    };
    enqueueWorkspaceOp(owner, op);
    recordDeferrals(owner, base.tasks, document.tasks);
    const syncedAt = view?.syncedAt ?? new Date().toISOString();
    const rev = current?.revision ?? readWorkspaceCache(owner)?.revision ?? 0;
    setCurrent({
      uid: owner,
      revision: rev,
      view: {
        phase: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'ready',
        data: calendarWorkspace(document),
        allData: document,
        syncedAt,
      },
    });
    setSyncNotice('已暂存本地，联网后自动同步');
  }

  async function write(
    changes: WorkspaceChange[],
    operation?: { submission: string; revision: number | null },
    restore?: Data,
  ) {
    if (writing.current || flushing.current) throw new Error('上一笔保存仍在进行。');
    const allowOfflineQueue = !operation && !restore;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (!allowOfflineQueue) throw new Error('当前离线，联网后可保存。');
      writeVersion.current++;
      queueLocally(changes);
      return;
    }
    writing.current = true;
    writeVersion.current++;
    try {
      const { syncedWorkspaceSchema } = await import('./cloud-workspace-schema');
      // Flush any earlier queued ops first so ordering stays strictly monotonic.
      if (readWorkspaceOutbox(owner).length > 0 && !restore) {
        writing.current = false;
        await flushOutbox(owner);
        writing.current = true;
        if (readWorkspaceOutbox(owner).length > 0) {
          if (allowOfflineQueue) {
            queueLocally(changes);
            return;
          }
          throw new Error('网络不稳定，请稍后重试。');
        }
      }
      let latest: WorkspaceSnapshot;
      try {
        latest = await inspect(AbortSignal.timeout(15000));
      } catch (cause) {
        if (allowOfflineQueue && isOfflineOrNetworkError(cause)) {
          queueLocally(changes);
          return;
        }
        throw cause;
      }
      if (operation && latest.writeId === operation.submission) return;
      if (operation && operation.revision !== null && latest.revision !== operation.revision)
        throw new WorkspacePublishConflict('预览后工作台已更新，请重新核对改动。');
      for (const change of changes) {
        if (
          'checkedScheduleVersions' in change &&
          change.checkedScheduleVersions !== undefined &&
          calendarWorkspace(latest.data)
            .schedules.map((s) => s.id + ':' + s.updated_at)
            .sort()
            .join() !== change.checkedScheduleVersions
        )
          throw new WorkspacePublishConflict('日程已更新，请刷新后重新确认改期。');
      }
      const logical = restore ?? prepareWorkspaceDocument(latest.data, changes);
      if (operation && !restore)
        guardAssistantTimes(changes, calendarWorkspace(logical), latest.data);
      const document = logical;
      const attempt = crypto.randomUUID();
      let result;
      try {
        result = await publishWorkspace(
          owner,
          latest.revision,
          operation?.submission ?? attempt,
          document,
          operation ? AbortSignal.timeout(18000) : undefined,
        );
      } catch (cause) {
        if (
          allowOfflineQueue &&
          !(cause instanceof WorkspacePublishConflict) &&
          isOfflineOrNetworkError(cause)
        ) {
          queueLocally(changes, attempt);
          return;
        }
        throw cause;
      }
      const receipt = syncedWorkspaceSchema.parse({ workspace: document, ...result });
      if (!restore) recordDeferrals(owner, latest.data.tasks, document.tasks);
      writeWorkspaceCache(owner, {
        revision: receipt.revision,
        syncedAt: receipt.synced_at,
        workspace: receipt.workspace,
      });
      saveBackup(restore ? undefined : { owner, revision: receipt.revision, data: latest.data });
      setSyncNotice('');
      setCurrent((previous) => {
        if (previous?.uid === owner && (previous.revision ?? 0) > receipt.revision) return previous;
        return {
          uid: owner,
          revision: receipt.revision,
          view: {
            phase: 'ready',
            data: calendarWorkspace(receipt.workspace),
            allData: receipt.workspace,
            syncedAt: receipt.synced_at,
          },
        };
      });
    } finally {
      writing.current = false;
    }
  }

  const hasLocalData = Boolean(view?.data);
  const canWriteNow = online || hasLocalData;
  const undo =
    online && backup?.owner === owner && backup.revision === current?.revision
      ? {
          revision: backup.revision,
          run: () =>
            write([], { revision: backup.revision, submission: crypto.randomUUID() }, backup.data),
          dismiss: () => saveBackup((old) => (old === backup ? undefined : old)),
        }
      : undefined;

  return {
    ...view,
    phase: !online ? 'offline' : (view?.phase ?? 'loading'),
    commit: canWriteNow ? (changes, op) => write(changes, op) : undefined,
    inspect,
    undo,
    refreshing,
    pendingCount,
    syncNotice: syncNotice || undefined,
    retry: () => {
      if (online && readWorkspaceOutbox(owner).length > 0) void flushOutbox(owner);
      retry((n) => n + 1);
    },
  };
}

export function workspaceLabel(view: WorkspaceView) {
  const pending = view.pendingCount ?? 0;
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
      return pending > 0 ? `待同步 ${pending} 项` : '已同步';
    case 'offline':
      if (pending > 0) return `离线 · ${pending} 项待同步`;
      return view.data ? '离线可用' : '离线 · 无已读数据';
    case 'error':
      if (pending > 0) return `待同步 ${pending} 项`;
      return view.data ? '弱网 · 本地可用' : '云端数据读取失败';
  }
}
