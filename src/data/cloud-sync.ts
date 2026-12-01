import { useCallback, useEffect, useRef, useState } from 'react';
import { sessionInvoke } from './session';
import type { Data } from '../domain/model';

export type SyncStatus = {
  phase: 'unlinked' | 'unconfigured' | 'disabled' | 'needs_authorization' | 'ready';
  enabled: boolean;
  synced_at: string | null;
};

export function useCloudSync(data: Data | undefined) {
  const [status, setStatus] = useState<SyncStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const running = useRef(false);

  const run = useCallback(async (work: () => Promise<SyncStatus>) => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      const status = await work();
      if (mounted.current) setStatus(status);
      return true;
    } catch (error) {
      if (mounted.current) setError(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }, []);

  const refresh = useCallback(() => run(() => sessionInvoke('cloud_sync_status')), [run]);
  const upload = useCallback(() => run(() => sessionInvoke('cloud_sync_upload')), [run]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, [refresh]);

  const ready = status?.phase === 'ready';
  const dataLoaded = data !== undefined;
  useEffect(() => {
    if (!ready || !dataLoaded) return;
    let timer: number;
    const update = () => {
      if (!navigator.onLine) return;
      if (running.current) {
        timer = window.setTimeout(update, 700);
      } else {
        void upload();
      }
    };
    timer = window.setTimeout(update, 700);
    return () => window.clearTimeout(timer);
  }, [ready, dataLoaded, data, upload]);

  useEffect(() => {
    if (!ready || !dataLoaded) return;
    const retry = () => {
      if (navigator.onLine) void upload();
    };
    const timer = window.setInterval(retry, 45_000);
    window.addEventListener('online', retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', retry);
    };
  }, [ready, dataLoaded, upload]);

  return {
    status,
    busy,
    error,
    refresh,
    upload,
    setEnabled: (enabled: boolean) =>
      run(() => sessionInvoke('cloud_sync_set_enabled', { enabled })),
    authorize: (email: string, password: string) =>
      run(() => sessionInvoke('cloud_sync_authorize', { email, password })),
  };
}
