import { useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from './preferences';
import { focusAssistantComposer, keyboardTiming } from './assistant-keyboard';

// The editor is a top-layer dialog. Keep the scrollable page at its resting
// height until WebKit has also finished the keyboard dismissal and focus pan.
export function useMemoryViewport(mode: 'memory' | 'password' | 'form' | undefined) {
  useLayoutEffect(() => {
    if (!mode) return;
    const frame = document.querySelector<HTMLElement>(
      mode !== 'memory' ? '.app-frame' : '.app-frame[data-screen="assistant-memory"]',
    );
    const vv = window.visualViewport;
    if (!frame || !vv) return;
    const root = document.documentElement;
    let width = innerWidth;
    let height = frame.offsetHeight;
    let base = vv.height;
    let raised = false;
    let lastCut = 0;
    let motion: Animation | undefined;
    let pending = 0;
    const schedule = () => {
      if (!pending) pending = requestAnimationFrame(sync);
    };
    const set = (key: string, value: number) => {
      const px = value + 'px';
      if (root.style.getPropertyValue(key) !== px) root.style.setProperty(key, px);
    };
    function sync() {
      pending = 0;
      if (!vv || Math.abs(vv.scale - 1) > 0.01 || vv.height < 96) return;
      const focused = document.activeElement?.matches(
        mode === 'memory' ? '.ai-memory-editor textarea' : '.workbench-sheet :is(input, textarea)',
      );
      if (Math.abs(innerWidth - width) > 2) {
        width = innerWidth;
        height = focused ? Math.max(innerHeight, vv.height) : vv.height;
        base = height;
      }
      raised = (raised || !!focused) && base - vv.height > 5;
      if (!raised && !focused) {
        base = vv.height;
        height = root.dataset.mobileMode === 'standalone' ? innerHeight : vv.height;
      }
      const pan = vv.offsetTop || Math.max(0, vv.pageTop - scrollY);
      set('--memory-pan', pan);
      set('--memory-height', height);
      const cut = raised ? Math.max(0, height - vv.height) : 0;
      if (cut === lastCut) return;
      const timing = keyboardTiming(cut > lastCut, Math.abs(cut - lastCut));
      lastCut = cut;
      const panel = document.querySelector<HTMLElement>(
        '.workbench-sheet[open]:is([data-kind="form"],[data-kind="memory-editor"],[data-kind="password"],[data-kind="assistant-operation-editor"]):not([data-closing]):not(:has(.pwd-confirm)) .workbench-sheet-panel',
      );
      if (!panel || prefersReducedMotion() || root.dataset.pageTransition === 'off') {
        root.style.setProperty('--memory-motion', timing.duration + 'ms ' + timing.easing);
        set('--memory-cut', cut);
        return;
      }
      // Commit the end layout once. Retarget from the current painted position
      // if iOS corrects its keyboard height or reverses during the transition.
      const from = panel.getBoundingClientRect().top;
      motion?.cancel();
      set('--memory-cut', cut);
      const delta = from - panel.getBoundingClientRect().top;
      if (Math.abs(delta) > 0.5) {
        motion = panel.animate([{ translate: '0 ' + delta + 'px' }, { translate: '0 0px' }], {
          ...timing,
          id: 'sheet-keyboard',
          fill: 'none',
        });
      }
    }
    sync();
    root.dataset.memoryViewport = mode;
    vv.addEventListener('resize', schedule);
    vv.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, { passive: true });
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    return () => {
      vv.removeEventListener('resize', schedule);
      vv.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule);
      document.removeEventListener('focusin', schedule);
      document.removeEventListener('focusout', schedule);
      cancelAnimationFrame(pending);
      motion?.cancel();
      delete root.dataset.memoryViewport;
      for (const name of ['--memory-motion', '--memory-height', '--memory-cut', '--memory-pan'])
        root.style.removeProperty(name);
    };
  }, [mode]);
}

export function useMemoryFocus<
  T extends HTMLTextAreaElement | HTMLInputElement = HTMLTextAreaElement,
>() {
  const input = useRef<T>(null);
  useLayoutEffect(() => {
    const el = input.current;
    if (!el || !('standalone' in navigator || /iPad|iPhone|iPod/.test(navigator.userAgent))) return;
    let origin: Touch | undefined;
    const begin = (event: Event) => {
      const e = event as TouchEvent;
      origin = e.touches.length === 1 ? e.touches[0] : undefined;
    };
    const end = (event: Event) => {
      const e = event as TouchEvent;
      const touch = e.changedTouches[0];
      if (
        !origin ||
        !touch ||
        e.touches.length ||
        document.activeElement === el ||
        Math.hypot(touch.clientX - origin.clientX, touch.clientY - origin.clientY) > 10
      )
        return;
      e.preventDefault();
      focusAssistantComposer(el);
    };
    el.addEventListener('touchstart', begin, { passive: true });
    el.addEventListener('touchend', end, { passive: false });
    return () => {
      el.removeEventListener('touchstart', begin);
      el.removeEventListener('touchend', end);
    };
  }, []);
  return input;
}
