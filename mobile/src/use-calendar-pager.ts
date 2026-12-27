import { useLayoutEffect, useRef, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import { prefersReducedMotion } from './preferences';

export function calendarMotionReduced() {
  return prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off';
}

export function calendarSwipeTiming(
  distance: number,
  width: number,
  velocity = 0,
): KeyframeAnimationOptions {
  // Match the slope at release, then decelerate over the remaining travel.
  const travel = Math.min(1, Math.abs(distance) / Math.max(1, width));
  const toward = Math.max(0, -Math.sign(distance) * velocity);
  const duration = Math.round(320 + 235 * Math.sqrt(travel) - Math.min(70, toward * 55));
  const initial = Math.max(
    0.06,
    Math.min(
      0.58,
      (-Math.sign(distance) * velocity * duration * 0.3) / Math.max(1, Math.abs(distance)),
    ),
  );
  return {
    duration,
    easing: 'cubic-bezier(.30,' + initial + ',.32,1)',
  };
}

export function calendarSwipeCommitted(
  distance: number,
  elapsed: number,
  width: number,
  speed: number,
) {
  return (
    Math.abs(distance) >= Math.min(45, width * 0.18) ||
    (elapsed > 0 && Math.abs(distance) >= 16 && speed * Math.sign(distance) > 0.45)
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
  drawn: number;
  reduced: boolean;
  lastX: number;
  lastTime: number;
  speed: number;
  moving: boolean;
};

export function useCalendarPager(
  period: string,
  shift: (period: string, direction: number) => string | null,
  onBrowse: (period: string) => void,
  timeline=false,
) {
  const track = useRef<HTMLDivElement>(null);
  const swipe = useRef<Swipe | null>(null);
  const motion = useRef<Animation | null>(null);
  const suppressClick = useRef(false);

  const viewport = useRef<HTMLDivElement>(null);
  const releaseSpeed = useRef(0);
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
    const speed = releaseSpeed.current;
    releaseSpeed.current = 0;
    if (calendarMotionReduced() || Math.abs(from) < 1) return;
    const timing=calendarSwipeTiming(from,width,timeline?speed*.76:speed)
    if(timeline)timing.duration=Number(timing.duration)+85
    const run = row.animate(
      [{ transform: position(from) }, { transform: position(0) }],
      timing,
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
    swipe.current = {
      id,
      x,
      y,
      start: time,
      lastX: x,
      lastTime: performance.now(),
      speed: 0,
      width,
      offset: 0,
      drawn: 0,
      reduced:calendarMotionReduced(),
      moving: false,
    };
  }

  function move(id: number, x: number, y: number) {
    const gesture = swipe.current;
    const row = track.current;
    if (!gesture || !row || id !== gesture.id) return false;
    if(timeline&&!gesture.moving&&row.querySelector('[data-lifted]')){swipe.current=null;return false}
    const dx = x - gesture.x;
    const dy = y - gesture.y;
    if (!gesture.moving) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 5) return false;
      if (Math.abs(dx) < Math.abs(dy) * 1.25) {
        swipe.current = null;
        return false;
      }
      gesture.offset = motion.current || row.style.transform ? currentOffset(row, gesture.width) : 0;
      motion.current?.cancel();
      motion.current = null;
      gesture.moving = true;
      suppressClick.current = true;
    }
    const now = performance.now(),
      dt = now - gesture.lastTime;
    if (dt > 0) {
      const sample = (x - gesture.lastX) / Math.max(dt, 8);
      const weight = gesture.lastX === gesture.x || dt > 70 ? 1 : 1 - Math.exp(-dt / 19);
      gesture.speed += (sample - gesture.speed) * weight;
      gesture.lastTime = now;
      gesture.lastX = x;
    }
    if (!gesture.reduced) {
      const { width, offset } = gesture;
      const d = offset + dx,
        over = Math.max(0, Math.abs(d) - width * 0.88);
      gesture.drawn=Math.sign(d)*(Math.min(Math.abs(d),width*.88)+width*.12*(1-Math.exp(-over/(width*.12))))
      row.style.transform=position(gesture.drawn);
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
    const actual = gesture.drawn;
    const age = performance.now() - gesture.lastTime;
    const speed = gesture.speed * Math.max(0, Math.min(1, (95 - age) / 65));
    const reversed = speed * Math.sign(dx) < -0.35;
    // Re-grabbing a settling page should first unwind its remaining travel.
    const distance=timeline&&gesture.offset&&actual*dx<0?0:dx;
    const direction =
      !cancelled &&
      !reversed &&
      calendarSwipeCommitted(distance, time - gesture.start, gesture.width, speed)
        ? dx < 0
          ? 1
          : -1
        : 0;
    releaseSpeed.current = speed;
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
  }, [period, shift, onBrowse,timeline]);

  function desktopFinish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    if (event.pointerType !== 'touch')
      finish(event.pointerId, event.clientX, event.timeStamp, cancelled);
  }

  return {
    track,
    browse: browseFromButton,
    jump: (target: string, direction: number) => {
      const width = viewport.current?.clientWidth;
      if (width && direction) landing.current = { period: target, offset: direction * width };
      onBrowse(target);
    },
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
