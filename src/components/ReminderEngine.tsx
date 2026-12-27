import { useEffect, useRef } from 'react';
import { useStore } from '../state';
import { useV2 } from '../v2-state';
import { evaluateDueReminders } from '../domain/v2-planning';

/**
 * Desktop background reminder engine:
 * - Evaluates due point reminders & schedule alerts every 15s and on window focus/wake.
 * - Handles system sleep cleanly: avoids spamming dozens of stale alerts after long wakeups.
 * - Fires native OS notifications (when enabled & permitted) + subtle in-app toast.
 */
export function ReminderEngine() {
  const { data, notify } = useStore();
  const { reminders, reminderNotify } = useV2();
  const firedRef = useRef<Set<string>>(new Set());
  const lastTickRef = useRef<number>(Date.now());

  useEffect(() => {
    if (!reminderNotify) return;

    function fireNative(title: string, body: string) {
      if (typeof Notification !== 'undefined') {
        if (Notification.permission === 'granted') {
          try {
            new Notification(title, { body, silent: false });
          } catch {
            /* fallback to toast */
          }
        } else if (Notification.permission === 'default') {
          void Notification.requestPermission().catch(() => {});
        }
      }
      notify(`${title}${body ? ` · ${body}` : ''}`);
    }

    function tick() {
      const now = new Date();
      const nowMs = now.getTime();
      const gapMs = nowMs - lastTickRef.current;
      lastTickRef.current = nowMs;
      const wokeFromSleep = gapMs > 5 * 60 * 1000;

      const due = evaluateDueReminders(data, reminders.marks, reminders.alerts, now);
      const fresh = due.filter((item) => !firedRef.current.has(item.key));
      if (!fresh.length) return;

      // Split recent alerts (< 30 min old) from stale missed alerts (> 30 min old)
      const recent = fresh.filter((item) => nowMs - item.fireAtMs <= 30 * 60 * 1000);
      const stale = fresh.filter((item) => nowMs - item.fireAtMs > 30 * 60 * 1000);

      for (const item of fresh) firedRef.current.add(item.key);

      if (wokeFromSleep && fresh.length > 2) {
        fireNative(`唤醒提醒：有 ${fresh.length} 条待处理提醒`, '请打开提醒中心查看');
        return;
      }

      if (stale.length > 0 && recent.length === 0) {
        if (stale.length === 1) {
          fireNative(stale[0].title, stale[0].body);
        } else {
          fireNative(`有 ${stale.length} 条待处理提醒`, stale[0].title);
        }
        return;
      }

      for (const item of recent.slice(0, 3)) {
        fireNative(item.title, item.body);
      }
    }

    tick();
    const timer = window.setInterval(tick, 15000);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [data, reminders.marks, reminders.alerts, reminderNotify, notify]);

  return null;
}
