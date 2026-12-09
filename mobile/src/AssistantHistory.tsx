import { Ellipsis, Pin, PinOff, Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import type { AssistantThread } from './assistant-conversations';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import {
  bindCalendarSwipeTouches,
  calendarMotionReduced,
  calendarSwipeCommitted,
  calendarSwipeTiming,
} from './use-calendar-pager';

const revealWidth = 144;

function threadTitle(thread: AssistantThread) {
  const first = thread.messages[0];
  return first.text || (first.role === 'user' ? first.attachments?.[0] : undefined) || '新对话';
}

function HistoryRow({
  thread,
  selected,
  open,
  toggle,
  onSelect,
  onPin,
  onDelete,
  pendingDelete,
  onDeleteReady,
  departing,
  onDeparted,
  formatTime,
}: {
  thread: AssistantThread;
  selected: boolean;
  open: boolean;
  toggle: (open: boolean) => void;
  onSelect: () => void;
  onPin: () => void;
  onDelete: () => void;
  pendingDelete: boolean;
  onDeleteReady: () => void;
  departing: boolean;
  onDeparted: () => void;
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
  const latest = useRef({ open, toggle, onDeleteReady, onDeparted });
  const ignoreClick = useRef(false);
  const title = threadTitle(thread);
  const pinned = Boolean(thread.pinnedAt);

  const position = (offset: number) => `translate3d(${offset}px, 0, 0)`;
  function offset() {
    const value = track.current && getComputedStyle(track.current).transform;
    return value && value !== 'none' ? new DOMMatrixReadOnly(value).m41 : 0;
  }

  function settle(open: boolean) {
    const element = track.current;
    if (!element) return null;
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
    return motion.current;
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
    latest.current = { open, toggle, onDeleteReady, onDeparted };
  });
  useLayoutEffect(() => {
    const animation = settle(open);
    if (open || !pendingDelete) return;
    if (!animation) {
      latest.current.onDeleteReady();
      return;
    }
    let current = true;
    void animation.finished.then(
      () => {
        if (current) latest.current.onDeleteReady();
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [open, pendingDelete]);
  useLayoutEffect(() => {
    const item = row.current;
    const slide = track.current;
    if (!departing || !item || !slide) return;
    const reduced = calendarMotionReduced();
    const easing = getComputedStyle(item).getPropertyValue('--ease-ios-decel').trim();
    const initialHeight = item.getBoundingClientRect().height;
    const exit = slide.animate(
      [
        { transform: 'none', filter: 'none', opacity: 1 },
        {
          transform: reduced ? 'none' : 'translateY(12px) scale(0.94)',
          filter: reduced ? 'none' : 'blur(6px)',
          opacity: 0,
        },
      ],
      { duration: reduced ? 100 : 430, easing, fill: 'forwards', id: 'assistant-history-exit' },
    );
    const collapse = item.animate(
      [{ height: `${initialHeight}px` }, { height: '0px' }],
      {
        duration: reduced ? 100 : 360,
        delay: reduced ? 70 : 260,
        easing,
        fill: 'both',
        id: 'assistant-history-collapse',
      },
    );
    void collapse.finished.then(
      () => latest.current.onDeparted(),
      () => {},
    );
    return () => {
      exit.cancel();
      collapse.cancel();
    };
  }, [departing]);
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
      data-departing={departing || undefined}
      inert={departing}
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
  onDelete: (id: string) => Promise<boolean>;
  notice: string;
}) {
  const [revealed, setRevealed] = useState<string | null>(null);
  const [queued, setQueued] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [departure, setDeparture] = useState<{
    thread: AssistantThread;
    index: number;
    animate: boolean;
  } | null>(null);
  const target = threads.find(({ id }) => id === deleting);
  const pending = threads.some(({ id }) => id === queued);
  const sorted = [...threads].sort((a, b) => (b.pinnedAt ?? '').localeCompare(a.pinnedAt ?? ''));
  if (departure && !sorted.some(({ id }) => id === departure.thread.id)) {
    sorted.splice(departure.index, 0, departure.thread);
  }

  async function resolveDelete(confirm: boolean) {
    setDeleting(null);
    if (!target || !confirm) return;
    const index = sorted.findIndex(({ id }) => id === target.id);
    setDeparture({ thread: target, index, animate: false });
    const saved = await onDelete(target.id);
    setDeparture(saved ? { thread: target, index, animate: true } : null);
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
          inert={pending || departure !== null}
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
                setQueued(thread.id);
              }}
              pendingDelete={queued === thread.id}
              onDeleteReady={() => {
                setQueued(null);
                setDeleting(thread.id);
              }}
              departing={departure?.animate === true && departure.thread.id === thread.id}
              onDeparted={() => setDeparture(null)}
              formatTime={formatTime}
            />
          ))}
        </ul>
      ) : (
        <p className="assistant-sheet-note">发送第一条消息后，对话会显示在这里。</p>
      )}
      {target && (
        <AssistantDeleteDialog title={threadTitle(target)} onSettled={resolveDelete} />
      )}
    </>
  );
}
