import { Bell, BellOff } from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import { requireClient } from './cloud-auth';
export function useReminderPush(uid?: string) {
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
                zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              })
              .throwOnError();
          } catch (e) {
            await sub.unsubscribe();
            throw e;
          }
          confirmed = true;
          setActive(true);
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
  const [testing, test] = useState(false);
  async function probe() {
    if (testing || busy || !active) return;
    test(true);
    setMessage('正在向本机发送测试通知…');
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub || Notification.permission !== 'granted') {
        setMessage('请检查系统通知权限，重新开启通知');
        return;
      }
      const { data, error } = await requireClient().functions.invoke('workbench-reminders', {
        body: { endpoint: sub.endpoint },
      });
      if (error) throw error;
      const states: Record<string, string> = {
        accepted: '推送服务已接收。请查看通知中心，若没有横幅，请检查通知设置与专注模式。',
        expired: '订阅已过期，请关闭再开启系统通知',
        wait: '请等待一分钟后再试',
        device: '本机订阅未登记，请重新开启系统通知',
        auth: '请重新登录后再试',
      };
      setMessage(states[data.state] ?? '远程投递失败，请重新开启通知后再试');
    } catch {
      setMessage('测试未完成，请检查网络后重试');
    } finally {
      test(false);
    }
  }
  return { active: pending ?? active, busy, message, supported, toggle, probe, testing };
}
export function ReminderPush({
  active,
  busy,
  message,
  supported,
  toggle,
  probe,
  testing,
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
      {supported && active && (
        <button className="test-alert" disabled={busy || testing} onClick={probe}>
          {testing ? '正在测试…' : '发送测试通知'}
        </button>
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
