import { useState, useEffect, useRef } from 'react';
import { requireClient } from './cloud-auth';
export function useReminderPush(uid?: string) {
  const key = 'workbench:push:' + uid;
  const [pending, setPending] = useState<boolean>();
  const generation = useRef(0);
  const writing = useRef(false);
  const [active, update] = useState<boolean | undefined>(() => {
    try {
      const last = uid && localStorage.getItem(key);
      if (last) return last === 'yes';
    } catch {}
  });
  const [message, setMessage] = useState(''),
    [busy, setBusy] = useState(true);
  function setActive(value: boolean) {
    update(value);
    try {
      localStorage.setItem(key, value ? 'yes' : 'no');
    } catch {}
  }
  const supported =
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  useEffect(() => {
    if (!supported || !uid) return;
    let live = true;
    function verify() {
      if (writing.current || document.hidden) return;
      const request = ++generation.current;
      navigator.serviceWorker.ready
        .then(async (reg) => {
          const sub = await reg.pushManager.getSubscription();
          let enabled = false;
          if (sub && Notification.permission === 'granted') {
            const { data, error } = await requireClient()
              .from('workbench_push_devices')
              .select('endpoint')
              .eq('owner_id', uid!)
              .eq('endpoint', sub.endpoint)
              .maybeSingle();
            if (error) throw error;
            enabled = !!data;
          }
          if (live && request === generation.current) {
            setActive(enabled);
            setMessage('');
            setBusy(false);
          }
        })
        .catch(() => {
          if (live && request === generation.current)
            setMessage('暂时无法核实通知设置，联网后重试');
        });
    }
    verify();
    window.addEventListener('online', verify);
    document.addEventListener('visibilitychange', verify);
    return () => {
      live = false;
      window.removeEventListener('online', verify);
      document.removeEventListener('visibilitychange', verify);
    };
  }, [uid, supported]);
  async function toggle() {
    if (!uid || !supported || active === undefined || writing.current) return;
    writing.current = true;
    setPending(!active);
    generation.current++;
    setBusy(true);
    setMessage('');
    try {
      if (!active && (await Notification.requestPermission()) !== 'granted') {
        setMessage('请在系统设置中允许通知');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const table = requireClient().from('workbench_push_devices');
      const old = await reg.pushManager.getSubscription();
      if (active) {
        if (old) {
          await table.delete().eq('owner_id', uid).eq('endpoint', old.endpoint).throwOnError();
          await old.unsubscribe();
        }
        setActive(false);
      } else {
        if (old) await old.unsubscribe();
        const res = await fetch(
          import.meta.env.VITE_SUPABASE_URL + '/functions/v1/workbench-reminders',
        );
        const { key } = await res.json();
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
        try {
          if (
            ![
              'web.push.apple.com',
              'fcm.googleapis.com',
              'updates.push.services.mozilla.com',
            ].includes(new URL(sub.endpoint).hostname)
          )
            throw Error();
          await table
            .insert({
              owner_id: uid,
              endpoint: sub.endpoint,
              keys: sub.toJSON().keys,
              zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            })
            .throwOnError();
        } catch (e) {
          await sub.unsubscribe();
          throw e;
        }
        setActive(true);
      }
    } catch {
      setMessage('通知设置未完成，请检查网络和系统权限后重试');
    } finally {
      writing.current = false;
      setPending(undefined);
      setBusy(false);
    }
  }
  return { active: pending ?? active, pending, busy, message, supported, toggle };
}
export function ReminderPush({
  pending,
  active,
  busy,
  message,
  supported,
  toggle,
}: ReturnType<typeof useReminderPush>) {
  return (
    <div className="rem-push">
      <button
        role={active === undefined ? undefined : 'switch'}
        aria-checked={active}
        data-pending={pending !== undefined || undefined}
        aria-busy={busy}
        disabled={!supported || active === undefined || pending !== undefined}
        onClick={toggle}
      >
        系统通知
        {active === undefined ? <span>{supported ? '核实中…' : '未支持'}</span> : <i />}
      </button>
      <small role="status">
        {message ||
          (!supported
            ? 'iOS 16.4 及以上请添加到主屏幕后打开'
            : '提前 15 分钟提醒日程、提前 24 小时提醒任务。早 8 点计划，晚 9 点回顾，23:00–08:00 免打扰。')}
      </small>
    </div>
  );
}
