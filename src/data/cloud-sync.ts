import { useCallback, useEffect, useRef, useState } from 'react';
import type { Data } from '../domain/model';
import { sessionInvoke } from './session';

export type SyncStatus = {
  phase: 'unlinked' | 'unconfigured' | 'disabled' | 'ready' | 'sample';
  enabled: boolean;
  synced_at: string | null;
  local_changed: boolean;
};

export function useCloudSync(data: Data, ready: boolean, reload: () => Promise<void>) {
  const [status, setStatus] = useState<SyncStatus>();
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const modifying = useRef(false);
  const mounted = useRef(false);
  const latestReload = useRef(reload);
  latestReload.current = reload;

  useEffect(() => {
    mounted.current = true;
    void sessionInvoke<SyncStatus>('cloud_sync_status').then(
      (value) => {
        if (mounted.current) setStatus(value);
      },
      (cause) => {
        if (mounted.current) setError(String(cause));
      },
    );
    return () => {
      mounted.current = false;
    };
  }, []);

  const sync = useCallback(async () => {
    if (running.current || modifying.current || !navigator.onLine || document.hidden) return;
    running.current = true;
    try {
      const next = await sessionInvoke<SyncStatus>('cloud_sync_upload');
      if (!mounted.current) return;
      if (next.local_changed) await latestReload.current();
      if (!mounted.current || modifying.current) return;
      setStatus((previous) =>
        previous?.phase === next.phase &&
        previous.enabled === next.enabled &&
        previous.synced_at === next.synced_at
          ? previous
          : next,
      );
      setError('');
    } catch (cause) {
      if (mounted.current && !modifying.current) setError(String(cause));
    } finally {
      running.current = false;
    }
  }, []);

  const enabled = status?.enabled;
  useEffect(() => {
    if (!ready || !enabled) return;
    const debounce = window.setTimeout(sync, 650);
    return () => window.clearTimeout(debounce);
  }, [data, enabled, ready, sync]);

  useEffect(() => {
    if (!ready || !enabled) return;
    const refresh = () => void sync();
    const interval = window.setInterval(refresh, 15000);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [enabled, ready, sync]);

  async function setEnabled(next: boolean) {
    if (modifying.current) return false;
    modifying.current = true;
    setChanging(true);
    try {
      const value = await sessionInvoke<SyncStatus>('cloud_sync_set_enabled', { enabled: next });
      if (mounted.current) {
        setStatus(value);
        setError('');
      }
      return value.enabled === next;
    } catch (cause) {
      if (mounted.current) setError(String(cause));
      return false;
    } finally {
      modifying.current = false;
      if (mounted.current) setChanging(false);
    }
  }

  async function resolveConflict(choice: 'local' | 'remote') {
    if (modifying.current) return false;
    modifying.current = true;
    setChanging(true);
    try {
      const next = await sessionInvoke<SyncStatus>('cloud_sync_resolve', { choice });
      if (mounted.current) {
        if (next.local_changed) await latestReload.current();
        setStatus(next);
        setError('');
      }
      return true;
    } catch (cause) {
      if (mounted.current) setError(String(cause));
      return false;
    } finally {
      modifying.current = false;
      if (mounted.current) setChanging(false);
    }
  }

  return { status, changing, error, setEnabled, syncNow: sync, resolveConflict };
}
