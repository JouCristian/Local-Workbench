import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
export function useTimelineZoom(
  view: RefObject<HTMLDivElement | null>,
  key: string,
  clear: () => void,
) {
  const [hour, zoom] = useState(() => {
    try {
      const n = Number(localStorage.getItem(key));
      if (n >= 48 && n <= 160) return n;
    } catch {}
    return 72;
  });
  const anchor = useRef<{ axis: HTMLElement; panel: HTMLElement; ratio: number; y: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    const a = anchor.current;
    if (!a) return;
    a.panel.scrollTop += a.axis.getBoundingClientRect().top + a.ratio * hour * 24 - a.y;
    anchor.current = null;
  }, [hour]);
  useLayoutEffect(() => {
    const node = view.current;
    if (!node) return;
    let base = 0,
      scale = hour,
      current = hour,
      frame = 0;
    let position: NonNullable<typeof anchor.current> | undefined;
    const distance = (t: TouchList) =>
      Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    function start(e: TouchEvent) {
      if (e.touches.length !== 2) return;
      clear();
      const panel = node?.querySelector<HTMLElement>('[data-agenda-committed]'),
        axis = panel?.querySelector<HTMLElement>('.agenda-axis');
      if (!axis || !panel) return;
      e.preventDefault();
      const y = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const rect = axis.getBoundingClientRect();
      position = { axis, panel, ratio: (y - rect.top) / rect.height, y };
      base = Math.max(1, distance(e.touches));
      scale = rect.height / 24;
    }
    function move(e: TouchEvent) {
      if (!position || e.touches.length !== 2) return;
      e.preventDefault();
      current = Math.round(Math.min(160, Math.max(48, (scale * distance(e.touches)) / base)));
      const point = { ...position, y: (e.touches[0].clientY + e.touches[1].clientY) / 2 };
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        anchor.current = point;
        zoom(current);
      });
    }
    function end() {
      if (!position) return;
      position = undefined;
      try {
        localStorage.setItem(key, String(current));
      } catch {}
    }
    node.addEventListener('touchstart', start, { passive: false });
    node.addEventListener('touchmove', move, { passive: false });
    node.addEventListener('touchend', end);
    node.addEventListener('touchcancel', end);
    return () => {
      cancelAnimationFrame(frame);
      node.removeEventListener('touchstart', start);
      node.removeEventListener('touchmove', move);
      node.removeEventListener('touchend', end);
      node.removeEventListener('touchcancel', end);
    };
  }, [view, key]);
  return hour;
}
