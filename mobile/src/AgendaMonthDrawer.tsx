import { useLayoutEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { ScheduleMonth } from './SchedulePage';
import { prefersReducedMotion } from './preferences';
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
  const motion = useRef<Animation[]>([]);
  const drag = useRef<{ id: number; y: number; time: number; height: number; from: number } | null>(
    null,
  );
  const progress = useRef(0);
  function reducedMotion() {
    return prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off';
  }

  function panelFrame(value: number) {
    return {
      opacity: value,
      transform: reducedMotion() ? 'none' : `translate3d(0, ${(value - 1) * 54}px, 0)`,
    };
  }

  function draw(value: number) {
    progress.current = value;
    if (panel.current) Object.assign(panel.current.style, panelFrame(value));
    if (glass.current) glass.current.style.opacity = String(value);
    if (value < 0.8) drawer.current?.removeAttribute('data-soften');
  }

  function freeze() {
    if (motion.current.length && glass.current) {
      const shown = Number(getComputedStyle(glass.current).opacity);
      motion.current.forEach((animation) => animation.cancel());
      motion.current = [];
      draw(shown);
    }
  }

  function settle(target: number, done?: () => void) {
    freeze();
    if (!panel.current || !glass.current) return;
    const from = progress.current;
    const timing = {
      duration: reducedMotion() ? 100 : 420,
      easing: 'cubic-bezier(.22,1,.36,1)',
    };
    draw(target);
    const animations = [
      panel.current.animate([panelFrame(from), panelFrame(target)], timing),
      glass.current.animate([{ opacity: from }, { opacity: target }], timing),
    ];
    motion.current = animations;
    void Promise.all(animations.map((animation) => animation.finished)).then(
      () => {
        if (motion.current !== animations) return;
        motion.current = [];
        drawer.current?.toggleAttribute('data-soften', target === 1 && !reducedMotion());
        done?.();
      },
      () => {},
    );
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
      motion.current.forEach((animation) => animation.cancel());
      motion.current = [];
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
    freeze();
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
    if (gesture?.id !== event.pointerId || reducedMotion()) return;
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
