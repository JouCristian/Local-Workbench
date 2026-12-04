import { useLayoutEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { ScheduleMonth } from './SchedulePage';
import { prefersReducedMotion } from './preferences';
import { scheduleEase } from './schedule-motion';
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
  const drag = useRef<{ id: number; y: number; time: number; height: number; from: number } | null>(
    null,
  );
  const progress = useRef(0);
  const frame = useRef(0);

  function draw(value: number) {
    progress.current = value;
    surface.current?.style.setProperty('--month-progress', String(value));
  }

  function settle(target: number, done?: () => void) {
    cancelAnimationFrame(frame.current);
    const from = progress.current;
    const reduced =
      prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off';
    const duration = reduced ? 100 : 380;
    const start = performance.now();
    function tick(now: number) {
      const t = Math.min(1, (now - start) / duration);
      draw(from + (target - from) * scheduleEase(t));
      if (t < 1) frame.current = requestAnimationFrame(tick);
      else done?.();
    }
    frame.current = requestAnimationFrame(tick);
  }

  useLayoutEffect(() => {
    const app = surface.current;
    const top = app?.querySelector<HTMLElement>('.schedule-top-nav');
    const overlay = drawer.current;
    if (!app || !top || !overlay) return;
    const updateTop = () =>
      overlay.style.setProperty('--month-top', `${top.offsetTop + top.offsetHeight}px`);
    updateTop();
    const observer = new ResizeObserver(updateTop);
    observer.observe(top);
    drawer.current?.focus({ preventScroll: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      app.style.removeProperty('--month-progress');
      if (document.activeElement === document.body || overlay.contains(document.activeElement))
        app.querySelector<HTMLElement>('.schedule-month-link')?.focus({ preventScroll: true });
    };
  }, [surface]);

  useLayoutEffect(() => {
    drag.current = null;
    settle(open ? 1 : 0, open ? undefined : onClosed);
    return () => cancelAnimationFrame(frame.current);
  }, [open]);

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!open || !event.isPrimary || event.button !== 0) return;
    cancelAnimationFrame(frame.current);
    drag.current = {
      id: event.pointerId,
      y: event.clientY,
      time: event.timeStamp,
      height: panel.current?.offsetHeight || 1,
      from: progress.current,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId || prefersReducedMotion()) return;
    const distance = gesture.y - event.clientY;
    draw(Math.max(0, Math.min(1, gesture.from - distance / gesture.height)));
  }

  function finish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId) return;
    drag.current = null;
    const distance = gesture.y - event.clientY;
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
      <div className="agenda-month-glass" aria-hidden="true" onClick={() => onDismiss()} />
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
