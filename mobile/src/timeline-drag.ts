import {flushSync} from 'react-dom'
import { useEffect, useRef, type PointerEvent as ReactPointer } from 'react';
import type { Schedule } from '../../src/domain/model';
const fmt = (n: number) =>
  String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
export function dragRange(
  start: number,
  end: number | null,
  delta: number,
  edge: 'move' | 'top' | 'bottom',
) {
  const d = Math.round(delta / 5) * 5;
  if (edge === 'top' && end !== null)
    return [Math.max(0, Math.min(end - 1, start + d)), end] as const;
  if (edge === 'bottom' && end !== null)
    return [start, Math.max(start + 1, Math.min(1439, end + d))] as const;
  const shift = Math.max(-start, Math.min(1439 - (end ?? start), d));
  return [start + shift, end === null ? null : end + shift] as const;
}
export function useTimelineDrag(key: string, hour: number, drop: (row: Schedule) => void) {
  const cleanup = useRef<() => void>(() => {});
  const block = useRef(0);
  useEffect(() => () => cleanup.current(), [key, hour]);
  function press(e: ReactPointer<HTMLButtonElement>, row: Schedule, start: number, end: number) {
    cleanup.current();
    if (
      !e.isPrimary ||
      e.button !== 0 ||
      row.completed_at ||
      !row.start_time ||
      (row.end_date && row.end_date !== row.date)
    )
      return;
    const node = e.currentTarget,
      panel = node.closest<HTMLElement>('.agenda-scroll')!;
    const x = e.clientX,
      y = e.clientY,
      rect = node.getBoundingClientRect(),
      origin = panel.scrollTop;
    const finish = row.end_time ? end : null;
    const edge =
      finish && y - rect.top < 12 ? 'top' : finish && rect.bottom - y < 12 ? 'bottom' : 'move';
    const abort = new AbortController(),
      options = { signal: abort.signal };
    let active = false,
      frame = 0,
      pos = y,
      first = start,
      last = finish;
    const tag = document.createElement('output');
    tag.className = 'drag-clock';
    const timer = window.setTimeout(() => {
      active = true;
      node.dataset.lifted = '';
      node.append(tag);
      render();
    }, 360);
    function render() {
      const bounds = panel.getBoundingClientRect();
      const step = pos < bounds.top + 44 ? -4 : pos > bounds.bottom - 44 ? 4 : 0;
      if (step) panel.scrollTop += step;
      const [a, b] = dragRange(
        start,
        finish,
        ((pos - y + panel.scrollTop - origin) * 60) / hour,
        edge,
      );
      first = a;
      last = b;
      node.style.translate = '0 ' + ((a - start) * hour) / 60 + 'px';
      if (b !== null) node.style.height = Math.max(44, ((b - a) * hour) / 60) + 'px';
      tag.textContent = fmt(a) + (b !== null ? ' – ' + fmt(b) : '');
      frame = step ? requestAnimationFrame(render) : 0;
    }
    function clear() {
      if (abort.signal.aborted) return;
      abort.abort();
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      if (active) {
        block.current = performance.now() + 420;
        tag.remove();
        delete node.dataset.lifted;
        node.style.translate = '';
        node.style.height = height;
      }
    }
    const height = node.style.height;
    cleanup.current = clear;
    function move(cx: number, cy: number) {
      if (!active) {
        if (Math.hypot(cx - x, cy - y) > 9) clear();
        return;
      }
      pos = cy;
      if (!frame) frame = requestAnimationFrame(render);
    }
    function release() {
      if (active) {
        cancelAnimationFrame(frame);
        render();
      }
      clear();
      if (active && (first !== start || last !== finish))
        flushSync(()=>drop({ ...row, start_time: fmt(first), end_time: last === null ? null : fmt(last) }));
    }
    window.addEventListener('blur', clear, options);
    if (e.pointerType === 'touch') {
      document.addEventListener(
        'touchstart',
        (ev) => {
          if (ev.touches.length !== 1) clear();
        },
        options,
      );
      document.addEventListener(
        'touchmove',
        (ev) => {
          if (ev.touches.length !== 1) return clear();
          if (active && ev.cancelable) ev.preventDefault();
          move(ev.touches[0].clientX, ev.touches[0].clientY);
        },
        { ...options, passive: false },
      );
      document.addEventListener('touchend', release, options);
      document.addEventListener('touchcancel', clear, options);
    } else {
      window.addEventListener('pointermove', (ev) => move(ev.clientX, ev.clientY), options);
      window.addEventListener('pointerup', release, options);
      window.addEventListener('pointercancel', clear, options);
    }
  }
  return { press, blocked: () => performance.now() < block.current };
}
