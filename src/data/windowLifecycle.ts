import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

/** Minimize/restore, not every Alt+Tab. Visibility and native events coalesce. */
export function onWindowRestored(restored: () => void) {
  let disposed = false,
    hidden = document.hidden,
    minimized = false,
    last = -Infinity;
  let sequence = 0;
  const stops: (() => void)[] = [];
  const notify = () => {
    if (!disposed && performance.now() - last > 500) {
      last = performance.now();
      restored();
    }
  };
  const visibility = () => {
    const wasHidden = hidden;
    hidden = document.hidden;
    if (wasHidden && !hidden) notify();
  };
  document.addEventListener('visibilitychange', visibility);
  if (isTauri()) {
    const window = getCurrentWindow();
    const check = async () => {
      const version = ++sequence;
      try {
        const value = await window.isMinimized();
        if (disposed || version !== sequence) return;
        const wasMinimized = minimized;
        minimized = value;
        if (wasMinimized && !value) notify();
      } catch {
        /* Visibility remains available if a window query fails. */
      }
    };
    const add = (pending: Promise<() => void>) =>
      void pending
        .then((stop) => {
          if (disposed) stop();
          else stops.push(stop);
        })
        .catch(() => {});
    add(window.onResized(() => void check()));
    add(window.onFocusChanged(() => void check()));
    void check();
  }
  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', visibility);
    stops.forEach((stop) => stop());
  };
}
