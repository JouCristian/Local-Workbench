import { useCallback, useEffect, useRef, useState } from 'react';
import { sessionInvoke } from './session';

export type SyncStatus = {
  phase: 'unlinked' | 'unconfigured' | 'disabled' | 'ready';
  enabled: boolean;
  synced_at: string | null;
};

export function useCloudSync() {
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
      const next = await work();
      if (mounted.current) setStatus(next);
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

  return {
    status,
    busy,
    error,
    refresh,
    upload,
    setEnabled: (enabled: boolean) =>
      run(() => sessionInvoke('cloud_sync_set_enabled', { enabled })),
  };
}
