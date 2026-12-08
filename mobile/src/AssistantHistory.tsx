import { Ellipsis, Pin, PinOff, Trash2 } from 'lucide-react';
import { useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import type { DemoThread } from './assistant-demo';

export type AssistantMode = 'demo' | 'live';

const revealWidth = 144;

function HistoryRow({
  thread,
  selected,
  open,
  toggle,
  onSelect,
  onPin,
  onDelete,
  formatTime,
}: {
  thread: DemoThread;
  selected: boolean;
  open: boolean;
  toggle: (open: boolean) => void;
  onSelect: () => void;
  onPin: () => void;
  onDelete: () => void;
  formatTime: (at: string) => string;
}) {
  const gesture = useRef<{ id: number; x: number; y: number; dragging: boolean } | null>(null);
  const ignoreClick = useRef(false);
  const [offset, setOffset] = useState<number | null>(null);
  const title = thread.messages[0].text;
  const pinned = Boolean(thread.pinnedAt);

  function move(event: PointerEvent<HTMLLIElement>) {
    const drag = gesture.current;
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.dragging) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) {
        gesture.current = null;
        return;
      }
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) || (!open && dx > 0)) return;
      drag.dragging = true;
      ignoreClick.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setOffset(Math.min(0, Math.max(-revealWidth, (open ? -revealWidth : 0) + dx)));
  }

  function finish(event: PointerEvent<HTMLLIElement>) {
    const drag = gesture.current;
    if (!drag || event.pointerId !== drag.id) return;
    gesture.current = null;
    setOffset(null);
    if (drag.dragging && event.type === 'pointerup') {
      const dx = event.clientX - drag.x;
      toggle(open ? dx < 40 : dx < -40);
    }
  }

  return (
    <li
      className="assistant-history-row"
      data-revealed={open || undefined}
      data-dragging={offset !== null || undefined}
      onPointerDown={(event) => {
        ignoreClick.current = false;
        if (
          !event.isPrimary ||
          event.button !== 0 ||
          (event.target instanceof Element && event.target.closest('.assistant-history-actions'))
        )
          return;
        gesture.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          dragging: false,
        };
      }}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onClickCapture={(event) => {
        if (!ignoreClick.current || event.detail === 0) return;
        ignoreClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div className="assistant-history-actions" inert={!open}>
        <button type="button" onClick={onPin}>
          {pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
          {pinned ? '取消置顶' : '置顶'}
        </button>
        <button type="button" onClick={onDelete}>
          <Trash2 aria-hidden="true" />
          删除
        </button>
      </div>
      <div
        className="assistant-history-slide"
        style={offset === null ? undefined : { transform: `translateX(${offset}px)` }}
      >
        <button
          className="assistant-history-open"
          type="button"
          data-thread-id={thread.id}
          aria-current={selected || undefined}
          onClick={open ? () => toggle(false) : onSelect}
        >
          <span>
            <strong>{title}</strong>
            <small>
              {pinned && <Pin aria-label="已置顶" />}
              {formatTime(thread.messages.at(-1)!.at)}
            </small>
          </span>
        </button>
        <button
          className="assistant-history-more"
          type="button"
          aria-label="对话操作"
          aria-expanded={open}
          onClick={() => toggle(!open)}
        >
          <Ellipsis aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

export function AssistantHistory({
  threads,
  mode,
  activeId,
  formatTime,
  onSelect,
  onModeChange,
  onPin,
  onDelete,
  notice,
}: {
  threads: DemoThread[];
  mode: AssistantMode;
  activeId?: string;
  formatTime: (at: string) => string;
  onSelect: (id: string) => void;
  onModeChange: (mode: AssistantMode) => void;
  onPin: (id: string, pinned: boolean) => void;
  onDelete: (id: string) => void;
  notice: string;
}) {
  const [revealed, setRevealed] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const target = threads.find(({ id }) => id === deleting);
  const sorted = [...threads].sort((a, b) => (b.pinnedAt ?? '').localeCompare(a.pinnedAt ?? ''));
  if (target) {
    return (
      <div className="assistant-sheet-copy assistant-delete-confirm">
        <strong>删除这条对话？</strong>
        <p className="assistant-delete-title">{target.messages[0].text}</p>
        <p>删除本机记录后无法恢复。</p>
        <div className="assistant-action-buttons">
          <button type="button" onClick={() => setDeleting(null)}>
            取消
          </button>
          <button
            type="button"
            className="assistant-delete-confirm-button"
            onClick={() => {
              setDeleting(null);
              onDelete(target.id);
            }}
          >
            确认删除
          </button>
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="assistant-history-modes" role="group" aria-label="对话来源">
        <button
          type="button"
          aria-pressed={mode === 'live'}
          onClick={() => mode !== 'live' && onModeChange('live')}
        >
          DeepSeek
        </button>
        <button
          type="button"
          aria-pressed={mode === 'demo'}
          onClick={() => mode !== 'demo' && onModeChange('demo')}
        >
          演示
        </button>
      </div>
      {notice && (
        <p className="assistant-sheet-note" role="status">
          {notice}
        </p>
      )}
      {sorted.length ? (
        <ul
          className="assistant-history"
          style={{ '--assistant-reveal-width': `${revealWidth}px` } as CSSProperties}
        >
          {sorted.map((thread) => (
            <HistoryRow
              key={thread.id}
              thread={thread}
              selected={thread.id === activeId}
              open={thread.id === revealed}
              toggle={(open) => setRevealed(open ? thread.id : null)}
              onSelect={() => onSelect(thread.id)}
              onPin={() => {
                setRevealed(null);
                onPin(thread.id, !thread.pinnedAt);
              }}
              onDelete={() => {
                setRevealed(null);
                setDeleting(thread.id);
              }}
              formatTime={formatTime}
            />
          ))}
        </ul>
      ) : (
        <p className="assistant-sheet-note">发送第一条消息后，对话会显示在这里。</p>
      )}
    </>
  );
}
