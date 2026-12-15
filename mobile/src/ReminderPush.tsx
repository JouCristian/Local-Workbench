import { Bell, BellOff } from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import { requireClient } from './cloud-auth';
export function useReminderPush(uid?: string) {
  const [titles, setTitles] = useState(false);
  const [changing, change] = useState(false);
  async function changeTitles() {
    if (!uid || changing || busy) return;
    change(true);
    const next = !titles;
    setTitles(next);
    try {
      const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      if (!sub) throw Error();
      await requireClient()
        .from('workbench_push_devices')
        .update({ show_title: next })
        .eq('owner_id', uid)
        .eq('endpoint', sub.endpoint)
        .select('show_title')
        .single()
        .throwOnError();
      setMessage('');
    } catch {
      setTitles(!next);
      setMessage('通知标题设置未保存，请重试');
    } finally {
      change(false);
    }
  }
  const key = 'workbench:push:' + uid;
  const [pending, setPending] = useState<boolean>();
  const generation = useRef(0);
  const desired = useRef(false);
  const mounted = useRef(true);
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
    mounted.current = true;
    let live = true;
    function verify() {
      if (writing.current || document.hidden) return;
      const request = ++generation.current;
      navigator.serviceWorker.ready
        .then(async (reg) => {
          const sub = await reg.pushManager.getSubscription();
          let enabled = false,
            details = false;
          if (sub && Notification.permission === 'granted') {
            const { data, error } = await requireClient()
              .from('workbench_push_devices')
              .select('endpoint,show_title,item_links')
              .eq('owner_id', uid!)
              .eq('endpoint', sub.endpoint)
              .maybeSingle();
            if (error) throw error;
            enabled = !!data;
            if (data && !data.item_links && live)
              await requireClient()
                .from('workbench_push_devices')
                .update({ item_links: true })
                .eq('owner_id', uid!)
                .eq('endpoint', sub.endpoint)
                .throwOnError();
            details = !!data?.show_title;
          }
          if (live && request === generation.current) {
            setActive(enabled);
            setTitles(details);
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
      mounted.current = false;
      live = false;
      window.removeEventListener('online', verify);
      document.removeEventListener('visibilitychange', verify);
    };
  }, [uid, supported]);
  async function toggle(next: boolean) {
    if (!uid || !supported || active === undefined) return;
    desired.current = next;
    setPending(next);
    if (writing.current) return;
    writing.current = true;
    let confirmed = active;
    generation.current++;
    setBusy(true);
    setMessage('');
    try {
      while (mounted.current && desired.current !== confirmed) {
        const enable = desired.current;
        if (enable && (await Notification.requestPermission()) !== 'granted') {
          if (desired.current) setMessage('请在系统设置中允许通知');
          return;
        }
        const reg = await navigator.serviceWorker.ready;
        if (!mounted.current || desired.current !== enable) continue;
        const table = requireClient().from('workbench_push_devices');
        const old = await reg.pushManager.getSubscription();
        if (!mounted.current || desired.current !== enable) continue;
        if (!enable) {
          if (old) {
            await table.delete().eq('owner_id', uid).eq('endpoint', old.endpoint).throwOnError();
            // The server has removed the endpoint even if the browser has already expired it.
            await old.unsubscribe().catch(() => false);
          }
          confirmed = false;
          setActive(false);
        } else {
          if (old) await old.unsubscribe();
          const res = await fetch(
            import.meta.env.VITE_SUPABASE_URL + '/functions/v1/workbench-reminders',
          );
          const { key } = await res.json();
          if (!mounted.current || !desired.current) continue;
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
                item_links: true,
                zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              })
              .throwOnError();
          } catch (e) {
            await sub.unsubscribe();
            throw e;
          }
          confirmed = true;
          setActive(true);
          setTitles(false);
        }
      }
    } catch {
      if (desired.current !== confirmed) setMessage('通知设置未完成，请检查网络和系统权限后重试');
    } finally {
      writing.current = false;
      setPending(undefined);
      setBusy(false);
    }
  }
  return {
    active: pending ?? active,
    busy,
    message,
    supported,
    toggle,
    titles,
    changeTitles,
    changing,
  };
}
export function ReminderPush({
  active,
  busy,
  message,
  supported,
  toggle,
  titles,
  changeTitles,
  changing,
}: ReturnType<typeof useReminderPush>) {
  return (
    <div className="rem-push">
      <div className="rem-push-row" aria-busy={busy}>
        <span>系统通知</span>
        {supported && active !== undefined ? (
          <button
            className="ai-bell"
            role="switch"
            aria-label="系统通知"
            aria-checked={active}
            onClick={() => toggle(!active)}
          >
            <span>
              <BellOff />
              已关闭
            </span>
            <span>
              <Bell />
              已开启
            </span>
          </button>
        ) : (
          <span>{supported ? '核实中…' : '未支持'}</span>
        )}
      </div>

      {active && (
        <div className="rem-push-row">
          <span>通知显示事项标题</span>
          <button
            className="ai-bell"
            role="switch"
            aria-label="通知显示事项标题"
            aria-checked={titles}
            disabled={changing || busy}
            onClick={changeTitles}
          >
            <span>
              <BellOff />
              已关闭
            </span>
            <span>
              <Bell />
              已开启
            </span>
          </button>
        </div>
      )}
      <small role="status">
        {message ||
          (!supported
            ? 'iOS 16.4 及以上请添加到主屏幕后打开'
            : '提前 15 分钟提醒日程、提前 24 小时提醒任务。早 8 点计划，晚 9 点回顾，23:00–08:00 免打扰。')}
      </small>
    </div>
  );
}
