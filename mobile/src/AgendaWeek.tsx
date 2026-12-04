import { useLayoutEffect, useRef, type CSSProperties, type PointerEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays } from '../../src/domain/dates';
import { scheduleLink } from './navigation';
import { prefersReducedMotion } from './preferences';
import { DateCell, startOfWeek, weekdays } from './SchedulePage';

type Swipe = {
  id: number;
  x: number;
  y: number;
  start: number;
  width: number;
  offset: number;
  moving: boolean;
};

export function AgendaWeek({
  date,
  today,
  marks,
}: {
  date: string;
  today: string;
  marks: Map<string, Set<string>>;
}) {
  const week = startOfWeek(date);
  const dayIndex = weekdays.findIndex((_, index) => addDays(week, index) === date);
  const track = useRef<HTMLDivElement>(null);
  const swipe = useRef<Swipe | null>(null);
  const motion = useRef<Animation | null>(null);
  const suppressClick = useRef(false);

  const viewport = useRef<HTMLDivElement>(null);
  const landing = useRef<{ date: string; offset: number } | null>(null);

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
    if (prefersReducedMotion() || Math.abs(from) < 1) return;
    const run = row.animate([{ transform: position(from) }, { transform: position(0) }], {
      duration: 260 + Math.round(120 * Math.min(1, Math.abs(from) / width)),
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
    if (!prefersReducedMotion()) {
      const { width, offset } = gesture;
      row.style.transform = position(Math.max(-width, Math.min(width, offset + dx)));
    }
    return true;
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
    const next = addDays(date, 7 * direction);
    if (direction && next >= '1900-01-01' && next.length === 10) {
      landing.current = { date: next, offset: actual + direction * gesture.width };
      location.hash = scheduleLink(next);
    } else {
      settle(actual, gesture.width);
    }
  }

  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const completed = landing.current;
    landing.current = null;
    if (completed?.date === date) settle(completed.offset, node.clientWidth);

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
  }, [date]);

  function desktopFinish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    if (event.pointerType !== 'touch')
      finish(event.pointerId, event.clientX, event.timeStamp, cancelled);
  }

  return (
    <div className="schedule-week agenda-week" aria-label="周日历">
      <a className="agenda-week-prev" href={scheduleLink(addDays(date, -7))} aria-label="上一周">
        <ChevronLeft />
      </a>
      <div
        className="agenda-week-viewport"
        ref={viewport}
        onPointerDown={(event) => {
          if (event.pointerType !== 'touch' && event.isPrimary && event.button === 0)
            start(event.pointerId, event.clientX, event.clientY, event.timeStamp);
        }}
        onPointerMove={(event) => {
          if (event.pointerType !== 'touch' && move(event.pointerId, event.clientX, event.clientY))
            event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerUp={(event) => desktopFinish(event)}
        onPointerCancel={(event) => desktopFinish(event, true)}
        onLostPointerCapture={(event) => desktopFinish(event, true)}
        onPointerLeave={(event) => {
          if (!swipe.current?.moving) desktopFinish(event, true);
        }}
        onDragStart={(event) => event.preventDefault()}
        onClickCapture={(event) => {
          if (suppressClick.current && event.detail !== 0) {
            event.preventDefault();
            event.stopPropagation();
            suppressClick.current = false;
          }
        }}
      >
        <div className="agenda-week-track" ref={track}>
          {[-1, 0, 1].map((offset) => (
            <div
              key={offset}
              className="schedule-week-grid"
              role="group"
              aria-label="选择本周日期"
              aria-hidden={offset !== 0 || undefined}
              inert={offset !== 0}
              style={{ '--agenda-day': dayIndex } as CSSProperties}
            >
              <span className="agenda-capsule" aria-hidden="true" />
              {weekdays.map((weekday, index) => (
                <DateCell
                  key={weekday}
                  weekday={weekday}
                  day={addDays(week, index + offset * 7)}
                  date={addDays(date, offset * 7)}
                  today={today}
                  marks={marks}
                  preview={offset !== 0}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <a className="agenda-week-next" href={scheduleLink(addDays(date, 7))} aria-label="下一周">
        <ChevronRight />
      </a>
    </div>
  );
}
