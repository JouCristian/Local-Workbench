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

  useLayoutEffect(() => {
    return () => {
      const view = track.current;
      motion.current?.cancel();
      motion.current = null;
      swipe.current = null;
      view?.style.removeProperty('transform');
    };
  }, [date]);

  function start(event: PointerEvent<HTMLDivElement>) {
    suppressClick.current = false;
    if (!event.isPrimary || event.button !== 0 || motion.current) return;
    swipe.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      start: event.timeStamp,
      width: event.currentTarget.clientWidth,
      moving: false,
    };
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const gesture = swipe.current;
    const row = track.current;
    if (!gesture || !row || event.pointerId !== gesture.id) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.moving) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      if (Math.abs(dx) <= Math.abs(dy)) {
        swipe.current = null;
        return;
      }
      gesture.moving = true;
      suppressClick.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (!prefersReducedMotion())
      row.style.transform = position(Math.max(-gesture.width, Math.min(gesture.width, dx)));
  }

  function position(offset: number) {
    return `translate3d(calc(-100% + ${offset}px),0,0)`;
  }

  function finish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const gesture = swipe.current;
    const row = track.current;
    if (!gesture || !row || event.pointerId !== gesture.id) return;
    swipe.current = null;
    if (!gesture.moving) return;
    const dx = event.clientX - gesture.x;
    const distance = Math.abs(dx);
    const velocity = distance / Math.max(1, event.timeStamp - gesture.start);
    const direction =
      !cancelled && (distance > gesture.width * 0.27 || (distance > 28 && velocity > 0.45))
        ? dx < 0
          ? 1
          : -1
        : 0;
    const next = addDays(date, 7 * direction);
    const valid = next >= '1900-01-01' && next.length === 10;
    const offset = valid ? -direction * gesture.width : 0;
    const navigate = () => {
      if (valid && direction) location.hash = scheduleLink(next);
    };
    if (prefersReducedMotion()) {
      navigate();
      return;
    }
    const animation = row.animate(
      [{ transform: getComputedStyle(row).transform }, { transform: position(offset) }],
      { duration: 320, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' },
    );
    motion.current = animation;
    animation.onfinish = () => {
      row.style.transform = position(offset);
      animation.cancel();
      motion.current = null;
      navigate();
    };
  }

  return (
    <div className="schedule-week agenda-week" aria-label="周日历">
      <a className="agenda-week-prev" href={scheduleLink(addDays(date, -7))} aria-label="上一周">
        <ChevronLeft />
      </a>
      <div
        className="agenda-week-viewport"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={(event) => finish(event)}
        onPointerCancel={(event) => finish(event, true)}
        onLostPointerCapture={(event) => finish(event, true)}
        onPointerLeave={(event) => {
          if (!swipe.current?.moving) finish(event, true);
        }}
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
