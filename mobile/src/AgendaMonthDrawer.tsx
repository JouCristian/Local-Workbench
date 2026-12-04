import { useId, useLayoutEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { ScheduleMonth } from './SchedulePage';
import { prefersReducedMotion } from './preferences';
import type { WorkspaceView } from './cloud-workspace';

export function AgendaMonthDrawer({
  date,
  today,
  workspace,
  surface,
  onDismiss,
}: {
  date: string;
  today: string;
  workspace: WorkspaceView;
  surface: RefObject<HTMLDivElement | null>;
  onDismiss: (day?: string) => void;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const glass = useRef<HTMLDivElement>(null);
  const animations = useRef<Animation[]>([]);
  const gesture = useRef<{ id: number; y: number; time: number; height: number } | null>(null);
  const frame = useRef(0);
  const closing = useRef(false);

  function elements() {
    return [panel.current, glass.current, surface.current] as const;
  }

  function styles(progress: number, reduced: boolean) {
    return [
      {
        transform: reduced ? 'none' : `translateY(${(progress - 1) * 100}%)`,
        opacity: reduced ? progress : 1,
      },
      { opacity: progress },
      {
        transform: reduced
          ? 'none'
          : `translateY(${progress * 14}px) scale(${1 - progress * 0.015})`,
        filter: reduced || progress === 0 ? 'none' : `blur(${progress * 10}px)`,
      },
    ];
  }

  function draw(progress: number, reduced: boolean) {
    const targets = styles(progress, reduced);
    elements().forEach((element, index) => Object.assign(element?.style ?? {}, targets[index]));
  }

  function settle(progress: number, done?: () => void) {
    cancelAnimationFrame(frame.current);
    const reduced =
      prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off';
    const targets = styles(progress, reduced);
    const from = elements().map((element, index) => {
      if (!element) return targets[index];
      const computed = getComputedStyle(element);
      return Object.fromEntries(
        Object.keys(targets[index]).map((property) => [
          property,
          computed[property as 'transform' | 'opacity' | 'filter'],
        ]),
      );
    });
    animations.current.forEach((animation) => animation.cancel());
    draw(progress, reduced);
    const run = elements().flatMap((element, index) =>
      element
        ? [
            element.animate([from[index], targets[index]], {
              duration: reduced ? 100 : 320,
              easing: progress === 1 ? 'cubic-bezier(.22,1,.36,1)' : 'cubic-bezier(.65,0,.35,1)',
            }),
          ]
        : [],
    );
    animations.current = run;
    Promise.all(run.map((animation) => animation.finished)).then(
      () => {
        if (animations.current !== run) return;
        animations.current = [];
        done?.();
      },
      () => {},
    );
  }

  useLayoutEffect(() => {
    const element = dialog.current;
    const background = surface.current;
    if (!element || !background) return;
    const focusBefore = document.activeElement;
    const { transform: transformBefore, filter: filterBefore } = background.style;
    const reduced =
      prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off';
    draw(0, reduced);
    element.showModal();
    heading.current?.focus({ preventScroll: true });
    settle(1);
    return () => {
      cancelAnimationFrame(frame.current);
      animations.current.forEach((animation) => animation.cancel());
      animations.current = [];
      background.style.transform = transformBefore;
      background.style.filter = filterBefore;
      if (element.open) element.close();
      if (focusBefore instanceof HTMLElement && focusBefore.isConnected)
        focusBefore.focus({ preventScroll: true });
    };
  }, []);

  function dismiss(day?: string) {
    if (closing.current) return;
    closing.current = true;
    gesture.current = null;
    settle(0, () => onDismiss(day));
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (
      !event.isPrimary ||
      event.button !== 0 ||
      closing.current ||
      animations.current.length ||
      (event.target as Element).closest('button')
    )
      return;
    gesture.current = {
      id: event.pointerId,
      y: event.clientY,
      time: event.timeStamp,
      height: panel.current?.offsetHeight || 1,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const drag = gesture.current;
    if (
      drag?.id !== event.pointerId ||
      prefersReducedMotion() ||
      document.documentElement.dataset.pageTransition === 'off'
    )
      return;
    const progress = 1 - Math.min(1, Math.max(0, drag.y - event.clientY) / drag.height);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => draw(progress, false));
  }

  function finish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const drag = gesture.current;
    if (drag?.id !== event.pointerId) return;
    gesture.current = null;
    const distance = drag.y - event.clientY;
    if (
      !cancelled &&
      (distance > drag.height * 0.24 ||
        (distance > 35 && distance / Math.max(1, event.timeStamp - drag.time) > 0.45))
    ) {
      dismiss();
    } else {
      settle(1);
    }
  }

  return createPortal(
    <dialog
      ref={dialog}
      className="agenda-month-drawer"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <div
        className="agenda-month-glass"
        ref={glass}
        onClick={() => dismiss()}
        aria-hidden="true"
      />
      <div className="agenda-month-panel" ref={panel}>
        <div
          className="agenda-month-handle"
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={(event) => finish(event)}
          onPointerCancel={(event) => finish(event, true)}
          onLostPointerCapture={(event) => finish(event, true)}
        >
          <h2 id={titleId} ref={heading} tabIndex={-1}>
            月历
          </h2>
          <button
            type="button"
            className="icon-link"
            aria-label="关闭月历"
            onClick={() => dismiss()}
          >
            <X aria-hidden="true" />
          </button>
        </div>
        <div className="agenda-month-body">
          <ScheduleMonth date={date} today={today} workspace={workspace} onSelect={dismiss} />
        </div>
        <div
          className="agenda-month-grip"
          aria-hidden="true"
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={(event) => finish(event)}
          onPointerCancel={(event) => finish(event, true)}
          onLostPointerCapture={(event) => finish(event, true)}
        />
      </div>
    </dialog>,
    document.body,
  );
}
