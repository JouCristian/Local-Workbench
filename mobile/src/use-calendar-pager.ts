import { useLayoutEffect, useRef, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import { prefersReducedMotion } from './preferences';

export function calendarMotionReduced() {
  return prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off';
}

export function calendarSwipeTiming(distance: number, width: number): KeyframeAnimationOptions {
  return {
    duration: 570 + Math.round(190 * Math.min(1, Math.abs(distance) / width)),
    easing: 'cubic-bezier(.22,1,.36,1)',
  };
}

export function calendarSwipeCommitted(distance: number, elapsed: number, width: number) {
  return (
    Math.abs(distance) >= width * 0.2 ||
    (Math.abs(distance) >= 20 && Math.abs(distance) / Math.max(1, elapsed) > 0.32)
  );
}

export function bindCalendarSwipeTouches(
  node: HTMLElement,
  gesture: {
    start: (finger: Touch, event: TouchEvent) => void;
    current: () => { id: number; moving: boolean } | null;
    move: (id: number, x: number, y: number) => boolean;
    finish: (id: number, x: number, time: number, cancelled?: boolean) => void;
  },
) {
  function start(event: TouchEvent) {
    if (event.touches.length === 1) gesture.start(event.touches[0], event);
    else {
      const moving = gesture.current();
      if (moving) gesture.finish(moving.id, 0, event.timeStamp, true);
    }
  }
  function fingerFor(event: TouchEvent) {
    return Array.from(event.changedTouches).find(
      (finger) => finger.identifier === gesture.current()?.id,
    );
  }
  function move(event: TouchEvent) {
    const finger = fingerFor(event);
    if (
      finger &&
      gesture.move(finger.identifier, finger.clientX, finger.clientY) &&
      event.cancelable
    )
      event.preventDefault();
  }
  function end(event: TouchEvent) {
    const finger = fingerFor(event);
    if (!finger) return;
    if (gesture.current()?.moving && event.cancelable) event.preventDefault();
    gesture.finish(
      finger.identifier,
      finger.clientX,
      event.timeStamp,
      event.type === 'touchcancel',
    );
  }
  // Negotiate horizontal swipes before WebKit cancels pointer events for a scroll.
  node.addEventListener('touchstart', start, { passive: true });
  node.addEventListener('touchmove', move, { passive: false });
  node.addEventListener('touchend', end, { passive: false });
  node.addEventListener('touchcancel', end);
  return () => {
    node.removeEventListener('touchstart', start);
    node.removeEventListener('touchmove', move);
    node.removeEventListener('touchend', end);
    node.removeEventListener('touchcancel', end);
  };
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
    const run = row.animate(
      [{ transform: position(from) }, { transform: position(0) }],
      calendarSwipeTiming(from, width),
    );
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
    const direction =
      !cancelled && calendarSwipeCommitted(dx, time - gesture.start, gesture.width)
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

    const unbind = bindCalendarSwipeTouches(node, {
      start: (finger, event) =>
        start(finger.identifier, finger.clientX, finger.clientY, event.timeStamp),
      current: () => swipe.current,
      move,
      finish,
    });
    const row = track.current;
    return () => {
      unbind();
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
