import { useMemoryViewport } from './use-memory-viewport';
import { useId, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, X } from 'lucide-react';
import { FogSwap } from './FogSwap';

export function MobileSheet({
  title,
  headerActions,
  subtitle = '演示数据',
  children,
  kind,
  swipeToClose = false,
  dismissDisabled = false,
  onBack,
  backLabel = '返回待办',
  onDismiss,
}: {
  headerActions?: (close: (after?: () => void) => void) => ReactNode;
  title: string;
  subtitle?: string | null;
  children: ReactNode | ((close: (after?: () => void) => void) => ReactNode);
  kind?:
    | 'reminder-settings'
    | 'focus'
    | 'focus-editor'
    | 'focus-remind'
    | 'form'
    | 'password'
    | 'memory-editor'
    | 'reminders'
    | 'auth-legal'
    | 'assistant-history'
    | 'assistant-attach'
    | 'agenda-detail'
    | 'agenda-collection'
    | 'assistant-operation'
    | 'assistant-operation-editor';
  swipeToClose?: boolean;
  dismissDisabled?: boolean;
  onBack?: () => void;
  backLabel?: string;
  onDismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const titleHeading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const afterClose = useRef<(() => void) | undefined>(undefined);
  const drag = useRef<{ id: number; startY: number; startTime: number; reduced: boolean } | null>(
    null,
  );
  const pickerBackdrop = useRef(false);
  const [closing, setClosing] = useState(false);
  useMemoryViewport(
    kind === 'password'
      ? 'password'
      : kind === 'form' || kind === 'assistant-operation-editor'
        ? 'form'
        : undefined,
  );

  useLayoutEffect(() => {
    const element = dialog.current;
    const heading = titleHeading.current;
    if (!element || !heading) return;
    if (!element.open) {
      heading.setAttribute('autofocus', '');
      element.showModal();
    }
    heading.focus({ preventScroll: true });
    const onAndroidBack = (e: Event) => {
      if (dismissDisabled || closing) return;
      e.preventDefault();
      dismiss();
    };
    window.addEventListener('wb-android-back', onAndroidBack);
    return () => window.removeEventListener('wb-android-back', onAndroidBack);
  }, [title, dismissDisabled, closing]);

  function dismiss(after?: () => void, afterAction = false) {
    if ((!afterAction && dismissDisabled) || closing || !panel.current) return;
    afterClose.current = after;
    const { transform, opacity } = getComputedStyle(panel.current);
    panel.current.style.setProperty('--workbench-exit-transform', transform);
    panel.current.style.setProperty('--workbench-exit-opacity', opacity);
    if (scrim.current) {
      scrim.current.style.setProperty(
        '--workbench-exit-opacity',
        getComputedStyle(scrim.current).opacity,
      );
    }
    if (kind === 'memory-editor' && document.activeElement instanceof HTMLTextAreaElement)
      document.activeElement.blur();
    setClosing(true);
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (dismissDisabled || closing || !event.isPrimary || event.button !== 0) return;
    if (panel.current?.getAnimations().some((animation) => animation.playState === 'running'))
      return;
    drag.current = {
      id: event.pointerId,
      startY: event.clientY,
      startTime: event.timeStamp,
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId || gesture.reduced || !panel.current) return;
    const offset = Math.max(0, event.clientY - gesture.startY);
    panel.current.style.transition = 'none';
    panel.current.style.transform = `translateY(${offset}px)`;
    if (scrim.current) {
      scrim.current.style.transition = 'none';
      scrim.current.style.opacity = String(1 - Math.min(1, offset / panel.current.offsetHeight));
    }
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId || !panel.current) return;
    drag.current = null;
    const distance = event.clientY - gesture.startY;
    if (
      !cancelled &&
      (distance >= 90 ||
        (distance >= 36 && distance / Math.max(1, event.timeStamp - gesture.startTime) > 0.55))
    ) {
      dismiss();
      return;
    }
    panel.current.style.transition = 'transform 240ms var(--ease-ios-decel)';
    panel.current.style.transform = 'translateY(0)';
    if (scrim.current) {
      scrim.current.style.transition = 'opacity 240ms var(--ease-ios-decel)';
      scrim.current.style.opacity = '1';
    }
  }

  const content =
    typeof children === 'function' ? children((after) => dismiss(after, true)) : children;
  return createPortal(
    <dialog
      ref={dialog}
      className="workbench-sheet"
      aria-labelledby={titleId}
      data-closing={closing || undefined}
      data-swipe={swipeToClose || undefined}
      data-kind={kind}
      data-compact-agenda={headerActions ? true : undefined}
      onPointerDownCapture={(event) => {
        pickerBackdrop.current =
          !!headerActions &&
          event.target === event.currentTarget &&
          document.activeElement instanceof HTMLSelectElement;
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (headerActions && document.activeElement instanceof HTMLSelectElement) {
          document.activeElement.blur();
          return;
        }
        dismiss();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !pickerBackdrop.current) dismiss();
        pickerBackdrop.current = false;
      }}
    >
      <div ref={scrim} className="workbench-sheet-scrim" aria-hidden="true" />
      <div
        ref={panel}
        className="workbench-sheet-panel"
        onAnimationEnd={(event) => {
          if (!closing || event.currentTarget !== event.target) return;
          dialog.current?.close();
          onDismiss();
          afterClose.current?.();
        }}
      >
        {swipeToClose && (
          <div
            className="workbench-sheet-grip"
            aria-hidden="true"
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={(event) => finishDrag(event, false)}
            onPointerCancel={(event) => finishDrag(event, true)}
            onLostPointerCapture={(event) => finishDrag(event, true)}
          >
            <span />
          </div>
        )}
        <header className="workbench-sheet-heading">
          <div className="workbench-sheet-title">
            {subtitle && (
              <p>
                <FogSwap view={subtitle} inline compact>
                  {subtitle}
                </FogSwap>
              </p>
            )}
            <h2 id={titleId} ref={titleHeading} tabIndex={-1}>
              {title}
            </h2>
          </div>
          <div className="workbench-sheet-actions">
            {onBack && (
              <button
                type="button"
                aria-label={backLabel}
                className="workbench-sheet-action"
                disabled={dismissDisabled}
                onClick={() => dismiss(onBack)}
              >
                <span>
                  <ChevronLeft aria-hidden="true" />
                </span>
              </button>
            )}
            {headerActions ? (
              headerActions((after) => dismiss(after, true))
            ) : (
              <button
                type="button"
                className="workbench-sheet-action workbench-sheet-close"
                aria-label={kind === 'auth-legal' ? '关闭文档' : '关闭详情'}
                disabled={dismissDisabled}
                onClick={() => dismiss()}
              >
                <span>
                  <X aria-hidden="true" />
                </span>
              </button>
            )}
          </div>
        </header>
        <div className="workbench-sheet-content">{content}</div>
      </div>
    </dialog>,
    document.body,
  );
}
