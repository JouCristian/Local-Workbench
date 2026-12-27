import { useLayoutEffect, type RefObject } from 'react';
import { focusAssistantComposer, holdKeyboardCaret } from './assistant-keyboard';

export function useAiSettingsKeyboard(input: RefObject<HTMLInputElement | null>, active: boolean) {
  useLayoutEffect(() => {
    const field = input.current;
    const frame = field?.closest<HTMLElement>('.app-frame');
    const screen = field?.closest<HTMLElement>('.screen');
    const viewport = window.visualViewport;
    if (!active || !field || !frame || !screen || !viewport) return;

    const standalone =
      (navigator as Navigator & { standalone?: boolean }).standalone === true ||
      matchMedia('(display-mode: standalone)').matches;
    const restingHeight = () => (standalone ? window.innerHeight : viewport.height);
    let layoutHeight = restingHeight();
    let visibleRest = viewport.height;
    let width = viewport.width;
    let raf = 0;
    let keyboard = false;
    let manualScroll = screen.scrollTop;
    let lastScroll = screen.scrollTop;
    let lastOffset = 0;
    let touch: { x: number; y: number } | undefined;

    const setLength = (name: string, value: number) => {
      const px = `${value}px`;
      if (frame.style.getPropertyValue(name) !== px) frame.style.setProperty(name, px);
    };
    const focused = () => document.activeElement === field;
    function syncPan() {
      if (!frame || !viewport || Math.abs(viewport.scale - 1) > 0.01) return;
      const native = viewport.offsetTop;
      const fallback = Math.max(0, viewport.pageTop - window.scrollY);
      if (Math.abs(native) >= 0.5) lastOffset = native;
      const occluded = viewport.height < visibleRest - 8;
      const top =
        Math.abs(native) >= 0.5
          ? native
          : fallback && (occluded || !lastOffset) && (focused() || keyboard)
            ? fallback
            : 0;
      setLength('--ai-settings-top', top);
    }

    function update() {
      raf = 0;
      if (!frame || !viewport || !field || !screen || Math.abs(viewport.scale - 1) > 0.01) return;
      if (viewport.height < 96) return;
      if (Math.abs(viewport.width - width) > 2) {
        width = viewport.width;
        layoutHeight = restingHeight();
        visibleRest = viewport.height;
        keyboard = false;
      }
      const loss = Math.max(0, visibleRest - viewport.height);
      const wasKeyboard = keyboard;
      keyboard = keyboard ? loss > 4 : focused() && loss > (standalone ? 36 : 80);
      if (!focused() && !keyboard) {
        layoutHeight = restingHeight();
        visibleRest = viewport.height;
        if (loss > 4) lastOffset = 0;
      }
      syncPan();
      const moved = screen.scrollTop - lastScroll;
      if (Math.abs(moved) > 1 && keyboard) manualScroll = Math.max(0, manualScroll + moved);
      setLength('--ai-settings-frame-height', layoutHeight);
      const nextCut = keyboard ? Math.max(0, layoutHeight - viewport.height) : 0;
      const prevCut = frame.style.getPropertyValue('--ai-settings-cut');
      setLength('--ai-settings-cut', nextCut);
      if (keyboard && prevCut !== `${nextCut}px`) holdKeyboardCaret(240);

      if (keyboard) {
        const fieldBottom = field.getBoundingClientRect().bottom + screen.scrollTop;
        const limit = screen.getBoundingClientRect().bottom - 14;
        screen.scrollTop = Math.max(manualScroll, fieldBottom - limit);
      } else if (wasKeyboard) {
        screen.scrollTop = manualScroll;
      }
      lastScroll = screen.scrollTop;
    }

    function schedule() {
      syncPan();
      if (!raf) raf = requestAnimationFrame(update);
    }
    function onFocus() {
      holdKeyboardCaret(460);
      if (!keyboard && screen) manualScroll = lastScroll = screen.scrollTop;
      schedule();
    }
    function touchStart(event: TouchEvent) {
      touch =
        event.touches.length === 1
          ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
          : undefined;
    }
    function touchEnd(event: TouchEvent) {
      const start = touch;
      touch = undefined;
      const end = event.changedTouches[0];
      if (!field || !start || !end || event.touches.length || field.disabled || focused()) return;
      if (!('standalone' in navigator || /iPhone|iPad|iPod/i.test(navigator.userAgent))) return;
      if (Math.hypot(end.clientX - start.x, end.clientY - start.y) > 10) return;
      event.preventDefault();
      focusAssistantComposer(field);
    }

    frame.setAttribute('data-ai-settings-viewport', '');
    setLength('--ai-settings-frame-height', layoutHeight);
    setLength('--ai-settings-cut', 0);
    update();
    field.addEventListener('touchstart', touchStart, { passive: true });
    field.addEventListener('touchend', touchEnd, { passive: false });
    field.addEventListener('focusin', onFocus);
    field.addEventListener('focusout', schedule);
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      field.removeEventListener('touchstart', touchStart);
      field.removeEventListener('touchend', touchEnd);
      field.removeEventListener('focusin', onFocus);
      field.removeEventListener('focusout', schedule);
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule);
      frame.removeAttribute('data-ai-settings-viewport');
      for (const name of ['--ai-settings-frame-height', '--ai-settings-top', '--ai-settings-cut'])
        frame.style.removeProperty(name);
    };
  }, [active, input]);
}
