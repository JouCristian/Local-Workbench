import { useLayoutEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { ScheduleMonth } from './SchedulePage';
import { prefersReducedMotion } from './preferences';
import { screenTiming } from './screen-motion';
import type { WorkspaceView } from './cloud-workspace';

export function AgendaMonthDrawer({
  date,
  today,
  workspace,
  surface,
  open,
  onDismiss,
  onClosed,
}: {
  date: string;
  today: string;
  workspace: WorkspaceView;
  surface: RefObject<HTMLDivElement | null>;
  open: boolean;
  onDismiss: (day?: string) => void;
  onClosed: () => void;
}) {
  const drawer = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const glass = useRef<HTMLDivElement>(null);
  const underlay = useRef<HTMLDivElement | null>(null);
  const dock = useRef<HTMLElement | null>(null);
  const motion = useRef<Animation[]>([]);
  const drag = useRef<{
    id: number;
    y: number;
    time: number;
    height: number;
    from: number;
    reduced: boolean;
  } | null>(null);
  const progress = useRef(0);
  const height = useRef(1);
  const pendingFrame = useRef(0);

  function reducedMotion() {
    return prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off';
  }

  function elements() {
    return [panel.current, glass.current, underlay.current, dock.current] as const;
  }

  function frames(value: number, reduced: boolean) {
    const covered = reduced ? 0 : value;
    return [
      {
        opacity: value,
        transform: reduced ? 'none' : `translate3d(0, ${(value - 1) * height.current}px, 0)`,
      },
      { opacity: value },
      {
        transform: `translate3d(0, ${covered * 12}px, 0)`,
        filter: covered ? `blur(${covered * 8}px)` : 'none',
      },
      { transform: `translate3d(0, ${covered * 8}px, 0)` },
    ];
  }

  function draw(value: number, reduced: boolean) {
    progress.current = value;
    const styles = frames(value, reduced);
    elements().forEach((element, index) => {
      if (element) Object.assign(element.style, styles[index]);
    });
  }

  function freeze(reduced: boolean) {
    cancelAnimationFrame(pendingFrame.current);
    if (!motion.current.length || !glass.current) return;
    const shown = Number(getComputedStyle(glass.current).opacity);
    motion.current.forEach((animation) => animation.cancel());
    motion.current = [];
    draw(shown, reduced);
  }

  function settle(target: number, done?: () => void) {
    const reduced = reducedMotion();
    freeze(reduced);
    if (!panel.current || !glass.current) return;
    const start = frames(progress.current, reduced);
    const end = frames(target, reduced);
    const timing = screenTiming(target ? 'push' : 'pop');
    if (reduced) timing.duration = 100;
    draw(target, reduced);
    // Panel, tint and the single blurred surface share the browser's animation clock.
    const animations = elements().flatMap((element, index) =>
      element ? [element.animate([start[index], end[index]], timing)] : [],
    );
    motion.current = animations;
    void Promise.all(animations.map((animation) => animation.finished)).then(
      () => {
        if (motion.current !== animations) return;
        motion.current = [];
        animations.forEach((animation) => animation.cancel());
        done?.();
      },
      () => {},
    );
  }

  useLayoutEffect(() => {
    const app = surface.current;
    const top = app?.querySelector<HTMLElement>('.schedule-top-nav');
    const overlay = drawer.current;
    const calendar = panel.current;
    if (!app || !top || !overlay || !calendar) return;
    underlay.current = app.querySelector<HTMLDivElement>(':scope > .screen-stack');
    dock.current = app.querySelector<HTMLElement>(':scope > .tab-bar');
    const original = [underlay.current, dock.current].flatMap((element) =>
      element
        ? [{ element, transform: element.style.transform, filter: element.style.filter }]
        : [],
    );
    const updateGeometry = () => {
      overlay.style.setProperty('--month-top', `${top.offsetTop + top.offsetHeight}px`);
      height.current = Math.max(1, calendar.offsetHeight);
    };
    updateGeometry();
    const observer = new ResizeObserver(updateGeometry);
    observer.observe(top);
    observer.observe(calendar);
    overlay.focus({ preventScroll: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(pendingFrame.current);
      motion.current.forEach((animation) => animation.cancel());
      motion.current = [];
      original.forEach(({ element, transform, filter }) => {
        element.style.transform = transform;
        element.style.filter = filter;
      });
      if (document.activeElement === document.body || overlay.contains(document.activeElement))
        app.querySelector<HTMLElement>('.schedule-month-link')?.focus({ preventScroll: true });
    };
  }, [surface]);

  useLayoutEffect(() => {
    drag.current = null;
    settle(open ? 1 : 0, open ? undefined : onClosed);
  }, [open]);

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!open || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    const reduced = reducedMotion();
    freeze(reduced);
    drag.current = {
      id: event.pointerId,
      y: event.clientY,
      time: event.timeStamp,
      height: height.current,
      from: progress.current,
      reduced,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function dragProgress(gesture: NonNullable<typeof drag.current>, position: number) {
    return Math.max(0, Math.min(1, gesture.from - (gesture.y - position) / gesture.height));
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId || gesture.reduced) return;
    const next = dragProgress(gesture, event.clientY);
    cancelAnimationFrame(pendingFrame.current);
    pendingFrame.current = requestAnimationFrame(() => draw(next, false));
  }

  function finish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId) return;
    drag.current = null;
    cancelAnimationFrame(pendingFrame.current);
    const distance = gesture.y - event.clientY;
    if (!cancelled && !gesture.reduced) draw(dragProgress(gesture, event.clientY), false);
    if (
      !cancelled &&
      (distance > gesture.height * 0.22 ||
        (distance > 30 && distance / Math.max(1, event.timeStamp - gesture.time) > 0.36))
    )
      onDismiss();
    else settle(1);
  }

  return (
    <div
      ref={drawer}
      id="agenda-month-drawer"
      className="agenda-month-drawer"
      role="dialog"
      aria-label="月历"
      tabIndex={-1}
      data-closing={!open || undefined}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onDismiss();
      }}
    >
      <div
        ref={glass}
        className="agenda-month-glass"
        aria-hidden="true"
        onClick={() => onDismiss()}
      />
      <div ref={panel} className="agenda-month-panel">
        <div className="agenda-month-body">
          <ScheduleMonth date={date} today={today} workspace={workspace} onSelect={onDismiss} />
        </div>
        <div
          className="agenda-month-grip"
          aria-hidden="true"
          onPointerDown={begin}
          onPointerMove={move}
          onPointerUp={(event) => finish(event)}
          onPointerCancel={(event) => finish(event, true)}
          onLostPointerCapture={(event) => finish(event, true)}
        />
      </div>
    </div>
  );
}
