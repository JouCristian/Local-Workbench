import { Ellipsis, Pin, PinOff, Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import type { AssistantThread } from './assistant-conversations';
import {
  bindCalendarSwipeTouches,
  calendarMotionReduced,
  calendarSwipeCommitted,
  calendarSwipeTiming,
} from './use-calendar-pager';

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
  thread: AssistantThread;
  selected: boolean;
  open: boolean;
  toggle: (open: boolean) => void;
  onSelect: () => void;
  onPin: () => void;
  onDelete: () => void;
  formatTime: (at: string) => string;
}) {
  const row = useRef<HTMLLIElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const motion = useRef<Animation | null>(null);
  const gesture = useRef<{
    id: number;
    x: number;
    y: number;
    time: number;
    offset: number;
    moving: boolean;
  } | null>(null);
  const latest = useRef({ open, toggle });
  const ignoreClick = useRef(false);
  const title = thread.messages[0].text;
  const pinned = Boolean(thread.pinnedAt);

  const position = (offset: number) => `translate3d(${offset}px, 0, 0)`;
  function offset() {
    const value = track.current && getComputedStyle(track.current).transform;
    return value && value !== 'none' ? new DOMMatrixReadOnly(value).m41 : 0;
  }

  function settle(open: boolean) {
    const element = track.current;
    if (!element) return;
    const from = offset();
    const to = open ? -revealWidth : 0;
    motion.current?.cancel();
    element.style.transform = position(to);
    motion.current =
      calendarMotionReduced() || Math.abs(from - to) < 1
        ? null
        : element.animate(
            [{ transform: position(from) }, { transform: position(to) }],
            calendarSwipeTiming(from - to, revealWidth),
          );
  }

  function start(id: number, x: number, y: number, time: number, target: EventTarget | null) {
    ignoreClick.current = false;
    if (target instanceof Element && target.closest('.assistant-history-actions')) return;
    gesture.current = { id, x, y, time, offset: 0, moving: false };
  }

  function move(id: number, x: number, y: number) {
    const drag = gesture.current;
    if (!drag || id !== drag.id || !track.current) return false;
    const dx = x - drag.x;
    const dy = y - drag.y;
    if (!drag.moving) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 5) return false;
      if (Math.abs(dy) > Math.abs(dx)) {
        gesture.current = null;
        return false;
      }
      drag.offset = offset();
      if (dx > 0 && drag.offset >= 0) return false;
      motion.current?.cancel();
      motion.current = null;
      drag.moving = true;
      ignoreClick.current = true;
    }
    if (!calendarMotionReduced()) {
      track.current.style.transform = position(
        Math.min(0, Math.max(-revealWidth, drag.offset + dx)),
      );
    }
    return true;
  }

  function finish(id: number, x: number, time: number, cancelled = false) {
    const drag = gesture.current;
    if (!drag || id !== drag.id) return;
    gesture.current = null;
    if (!drag.moving) return;
    const dx = x - drag.x;
    const { open, toggle } = latest.current;
    const next =
      cancelled || !calendarSwipeCommitted(dx, time - drag.time, revealWidth) ? open : dx < 0;
    if (next === open) settle(open);
    else toggle(next);
  }

  useLayoutEffect(() => {
    latest.current = { open, toggle };
  });
  useLayoutEffect(() => settle(open), [open]);
  useLayoutEffect(() => {
    if (!row.current) return;
    const unbind = bindCalendarSwipeTouches(row.current, {
      start: (finger, event) =>
        start(finger.identifier, finger.clientX, finger.clientY, event.timeStamp, event.target),
      current: () => gesture.current,
      move,
      finish,
    });
    return () => {
      unbind();
      motion.current?.cancel();
    };
  }, []);

  function desktopFinish(event: PointerEvent<HTMLLIElement>, cancelled = false) {
    if (event.pointerType !== 'touch')
      finish(event.pointerId, event.clientX, event.timeStamp, cancelled);
  }

  return (
    <li
      ref={row}
      className="assistant-history-row"
      data-revealed={open || undefined}
      onPointerDown={(event) => {
        if (event.pointerType !== 'touch' && event.isPrimary && event.button === 0)
          start(event.pointerId, event.clientX, event.clientY, event.timeStamp, event.target);
      }}
      onPointerMove={(event) => {
        if (
          event.pointerType !== 'touch' &&
          move(event.pointerId, event.clientX, event.clientY) &&
          !event.currentTarget.hasPointerCapture(event.pointerId)
        )
          event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerUp={(event) => desktopFinish(event)}
      onPointerCancel={(event) => desktopFinish(event, true)}
      onLostPointerCapture={(event) => desktopFinish(event, true)}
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
      <div className="assistant-history-slide" ref={track}>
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
  activeId,
  formatTime,
  onSelect,
  onPin,
  onDelete,
  notice,
}: {
  threads: AssistantThread[];
  activeId?: string;
  formatTime: (at: string) => string;
  onSelect: (id: string) => void;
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
