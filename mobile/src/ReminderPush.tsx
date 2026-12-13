import { useState, useEffect } from 'react';
import { requireClient } from './cloud-auth';
export function ReminderPush({ uid }: { uid: string }) {
  const [active, setActive] = useState(false),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(true);
  const supported =
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  useEffect(() => {
    if (!supported) return;
    navigator.serviceWorker.ready
      .then(async (reg) => {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          const { data, error } = await requireClient()
            .from('workbench_push_devices')
            .select('endpoint')
            .eq('owner_id', uid)
            .eq('endpoint', sub.endpoint)
            .maybeSingle();
          if (error) throw error;
          setActive(!!data);
        }
        setBusy(false);
      })
      .catch(() => setMessage('无法读取通知设置，请重新打开'));
  }, [uid, supported]);
  async function toggle() {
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
      setBusy(false);
    }
  }
  return (
    <div className="rem-push">
      <button role="switch" aria-checked={active} disabled={busy} onClick={toggle}>
        系统通知
        <i />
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
