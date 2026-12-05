import { useLayoutEffect, useRef, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import { prefersReducedMotion } from './preferences';

export function calendarMotionReduced() {
  return prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off';
}

type Swipe = {
  id: number;
  x: number;
  y: number;
  start: number;
  width: number;
  offset: number;
  moving: boolean;
};

export function useCalendarPager(
  period: string,
  shift: (period: string, direction: number) => string | null,
  onBrowse: (period: string) => void,
) {
  const track = useRef<HTMLDivElement>(null);
  const swipe = useRef<Swipe | null>(null);
  const motion = useRef<Animation | null>(null);
  const suppressClick = useRef(false);

  const viewport = useRef<HTMLDivElement>(null);
  const landing = useRef<{ period: string; offset: number } | null>(null);

  function position(offset: number) {
    return `translate3d(calc(-100% + ${offset}px), 0, 0)`;
  }

  function currentOffset(row: HTMLDivElement, width: number) {
    return new DOMMatrixReadOnly(getComputedStyle(row).transform).m41 + width;
  }

  function settle(from: number, width: number) {
    const row = track.current;
    if (!row) return;
    row.style.removeProperty('transform');
    if (calendarMotionReduced() || Math.abs(from) < 1) return;
    const run = row.animate([{ transform: position(from) }, { transform: position(0) }], {
      duration: 570 + Math.round(190 * Math.min(1, Math.abs(from) / width)),
      easing: 'cubic-bezier(.22,1,.36,1)',
    });
    motion.current = run;
    run.onfinish = () => {
      if (motion.current === run) motion.current = null;
    };
  }

  function start(id: number, x: number, y: number, time: number) {
    const row = track.current;
    const width = viewport.current?.clientWidth;
    suppressClick.current = false;
    if (!row || !width) return;
    swipe.current = { id, x, y, start: time, width, offset: 0, moving: false };
  }

  function move(id: number, x: number, y: number) {
    const gesture = swipe.current;
    const row = track.current;
    if (!gesture || !row || id !== gesture.id) return false;
    const dx = x - gesture.x;
    const dy = y - gesture.y;
    if (!gesture.moving) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 5) return false;
      if (Math.abs(dx) < Math.abs(dy)) {
        swipe.current = null;
        return false;
      }
      gesture.offset = currentOffset(row, gesture.width);
      motion.current?.cancel();
      motion.current = null;
      gesture.moving = true;
      suppressClick.current = true;
    }
    if (!calendarMotionReduced()) {
      const { width, offset } = gesture;
      row.style.transform = position(Math.max(-width, Math.min(width, offset + dx)));
    }
    return true;
  }

  function browse(direction: number, actual: number, width: number) {
    const next = direction ? shift(period, direction) : null;
    if (!next) {
      settle(actual, width);
      return;
    }
    landing.current = { period: next, offset: actual + direction * width };
    onBrowse(next);
  }

  function browseFromButton(direction: number) {
    const row = track.current;
    const width = viewport.current?.clientWidth;
    if (row && width) browse(direction, currentOffset(row, width), width);
  }

  function finish(id: number, x: number, time: number, cancelled = false) {
    const gesture = swipe.current;
    const row = track.current;
    if (!gesture || !row || id !== gesture.id) return;
    swipe.current = null;
    if (!gesture.moving) return;
    const dx = x - gesture.x;
    const actual = currentOffset(row, gesture.width);
    const distance = Math.abs(dx);
    const velocity = distance / Math.max(1, time - gesture.start);
    const direction =
      !cancelled && (distance >= gesture.width * 0.2 || (distance >= 20 && velocity > 0.32))
        ? dx < 0
          ? 1
          : -1
        : 0;
    browse(direction, actual, gesture.width);
  }

  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const completed = landing.current;
    landing.current = null;
    if (completed?.period === period) settle(completed.offset, node.clientWidth);

    // iOS can cancel Pointer Events as it negotiates a scroll on an anchor.
    // Claim horizontal touches at their original target before that happens.
    function touchStart(event: TouchEvent) {
      const finger = event.touches[0];
      if (event.touches.length === 1)
        start(finger.identifier, finger.clientX, finger.clientY, event.timeStamp);
      else if (swipe.current) finish(swipe.current.id, swipe.current.x, event.timeStamp, true);
    }
    function touchMove(event: TouchEvent) {
      const finger = Array.from(event.changedTouches).find(
        (touch) => touch.identifier === swipe.current?.id,
      );
      if (finger && move(finger.identifier, finger.clientX, finger.clientY) && event.cancelable)
        event.preventDefault();
    }
    function touchEnd(event: TouchEvent) {
      const finger = Array.from(event.changedTouches).find(
        (touch) => touch.identifier === swipe.current?.id,
      );
      if (!finger) return;
      if (swipe.current?.moving && event.cancelable) event.preventDefault();
      finish(finger.identifier, finger.clientX, event.timeStamp, event.type === 'touchcancel');
    }
    node.addEventListener('touchstart', touchStart, { passive: true });
    node.addEventListener('touchmove', touchMove, { passive: false });
    node.addEventListener('touchend', touchEnd, { passive: false });
    node.addEventListener('touchcancel', touchEnd);
    const row = track.current;
    return () => {
      node.removeEventListener('touchstart', touchStart);
      node.removeEventListener('touchmove', touchMove);
      node.removeEventListener('touchend', touchEnd);
      node.removeEventListener('touchcancel', touchEnd);
      motion.current?.cancel();
      motion.current = null;
      swipe.current = null;
      row?.style.removeProperty('transform');
    };
  }, [period, shift, onBrowse]);

  function desktopFinish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    if (event.pointerType !== 'touch')
      finish(event.pointerId, event.clientX, event.timeStamp, cancelled);
  }

  return {
    track,
    browse: browseFromButton,
    gestureProps: {
      ref: viewport,
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== 'touch' && event.isPrimary && event.button === 0)
          start(event.pointerId, event.clientX, event.clientY, event.timeStamp);
      },
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== 'touch' && move(event.pointerId, event.clientX, event.clientY))
          event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerUp: (event: PointerEvent<HTMLDivElement>) => desktopFinish(event),
      onPointerCancel: (event: PointerEvent<HTMLDivElement>) => desktopFinish(event, true),
      onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) => desktopFinish(event, true),
      onPointerLeave: (event: PointerEvent<HTMLDivElement>) => {
        if (!swipe.current?.moving) desktopFinish(event, true);
      },
      onDragStart: (event: DragEvent<HTMLDivElement>) => event.preventDefault(),
      onClickCapture: (event: MouseEvent<HTMLDivElement>) => {
        if (suppressClick.current && event.detail !== 0) {
          event.preventDefault();
          event.stopPropagation();
          suppressClick.current = false;
        }
      },
    },
  };
}
