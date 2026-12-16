import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export function AssistantDeleteDialog({
  title,
  description = '删除本机记录后无法恢复。',
  headingText = '删除这条对话？',
  kind = 'conversation',
  confirmText = '确认删除',
  onSettled,
}: {
  title: string;
  description?: string;
  headingText?: string;
  confirmText?: string;
  kind?: 'layout' | 'conversation' | 'agenda' | 'memory';
  onSettled: (confirm: boolean) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const result = useRef(false);
  const [closing, setClosing] = useState(false);
  const titleId = useId();
  const descriptionId = useId();

  useLayoutEffect(() => {
    const dialog = modal.current;
    if (!dialog) return;
    if (!dialog.open) {
      heading.current?.setAttribute('autofocus', '');
      dialog.showModal();
    }
    heading.current?.focus({ preventScroll: true });
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  function dismiss(confirm: boolean) {
    if (closing) return;
    result.current = confirm;
    setClosing(true);
  }

  return createPortal(
    <dialog
      ref={modal}
      className="assistant-delete-dialog"
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      data-closing={closing || undefined}
      data-confirm-kind={kind}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        dismiss(false);
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss(false);
      }}
    >
      <div className="assistant-delete-backdrop" aria-hidden="true" />
      <div
        className="assistant-delete-panel"
        onAnimationEnd={(event) => {
          if (!closing || event.target !== event.currentTarget) return;
          modal.current?.close();
          onSettled(result.current);
        }}
      >
        <h2 id={titleId} ref={heading} tabIndex={-1}>
          {headingText}
        </h2>
        <p className="assistant-delete-title">{title}</p>
        <p id={descriptionId}>{description}</p>
        <div className="assistant-action-buttons">
          <button type="button" disabled={closing} onClick={() => dismiss(false)}>
            取消
          </button>
          <button
            type="button"
            className={kind === 'layout' ? undefined : 'assistant-delete-confirm-button'}
            disabled={closing}
            onClick={() => dismiss(true)}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
