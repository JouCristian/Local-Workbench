import { NameSheet } from './NameSheet';
import { Ellipsis, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { AssistantThread } from './assistant-conversations';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import { calendarMotionReduced } from './use-calendar-pager';

const revealWidth = 206;

function threadTitle(thread: AssistantThread) {
  const first = thread.messages[0];
  return (
    thread.title ||
    first.text ||
    (first.role === 'user' ? first.attachments?.[0] : undefined) ||
    '新对话'
  );
}

function HistoryRow({
  thread,
  selected,
  open,
  toggle,
  onSelect,
  onRename,
  onPin,
  onDelete,
  closingRow,
  onClosed,
  departing,
  onDeparted,
  formatTime,
}: {
  thread: AssistantThread;
  selected: boolean;
  open: boolean;
  toggle: (open: boolean) => void;
  onSelect: () => void;
  onRename: () => void;
  onPin: () => void;
  onDelete: () => void;
  closingRow: boolean;
  onClosed: () => void;
  departing: boolean;
  onDeparted: () => void;
  formatTime: (at: string) => string;
}) {
  const row = useRef<HTMLLIElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const latest = useRef({ onDeparted, onClosed });
  const target = useRef<number | null>(null);
  const [exposed, setExposed] = useState(false);
  const title = threadTitle(thread);
  const pinned = Boolean(thread.pinnedAt);

  useLayoutEffect(() => {
    latest.current = { onDeparted, onClosed };
  });
  useLayoutEffect(() => {
    const node = row.current!;
    const x = open ? revealWidth : 0;
    setExposed(open && node.scrollLeft >= revealWidth - 1);
    if (!closingRow && target.current === -1) {
      target.current = null;
      return;
    }
    if (Math.abs(node.scrollLeft - x) < 1) {
      target.current = null;
      if (closingRow) latest.current.onClosed();
      return;
    }
    target.current = x;
    node.scrollTo({ left: x, behavior: calendarMotionReduced() ? 'instant' : 'smooth' });
    if (!closingRow) return;
    let raf = 0;
    function check() {
      if (node.scrollLeft <= 1) latest.current.onClosed();
      else raf = requestAnimationFrame(check);
    }
    raf = requestAnimationFrame(check);
    return () => cancelAnimationFrame(raf);
  }, [open, closingRow]);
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
    const collapse = item.animate([{ height: `${initialHeight}px` }, { height: '0px' }], {
      duration: reduced ? 100 : 360,
      delay: reduced ? 70 : 260,
      easing,
      fill: 'both',
      id: 'assistant-history-collapse',
    });
    void collapse.finished.then(
      () => latest.current.onDeparted(),
      () => {},
    );
    return () => {
      exit.cancel();
      collapse.cancel();
    };
  }, [departing]);
  return (
    <li
      ref={row}
      className="assistant-history-row"
      data-revealed={open || undefined}
      data-departing={departing || undefined}
      inert={departing}
      onTouchStart={() => {
        if (!closingRow) target.current = null;
      }}
      onPointerDown={() => {
        if (!closingRow) target.current = null;
      }}
      onScroll={(e) => {
        const x = e.currentTarget.scrollLeft;
        setExposed(x >= revealWidth - 1);
        if (target.current !== null && target.current !== -1) {
          if (Math.abs(target.current - x) < 1) target.current = null;
          return;
        }
        if (closingRow) return;
        if (!open && x >= revealWidth - 1) {
          target.current = -1;
          toggle(true);
        }
        if (open && x <= 1) {
          target.current = -1;
          toggle(false);
        }
      }}
    >
      <div className="assistant-history-actions" inert={!open || !exposed}>
        <button type="button" onClick={onPin}>
          {pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
          {pinned ? '取消置顶' : '置顶'}
        </button>
        <button type="button" style={{ background: '#626672', color: 'white' }} onClick={onRename}>
          <Pencil aria-hidden="true" />
          重命名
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
  onRename,
  onPin,
  onDelete,
  notice,
}: {
  threads: AssistantThread[];
  activeId?: string;
  formatTime: (at: string) => string;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => Promise<void>;
  onPin: (id: string, pinned: boolean) => void;
  onDelete: (id: string) => Promise<boolean>;
  notice: string;
}) {
  const [revealed, setRevealed] = useState<string | null>(null);
  const [pinning, setPinning] = useState<string | null>(null);
  const [renaming, rename] = useState<string>();
  const [editing, edit] = useState<AssistantThread>();
  const [queued, setQueued] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [departure, setDeparture] = useState<{
    thread: AssistantThread;
    index: number;
    animate: boolean;
  } | null>(null);
  const target = threads.find(({ id }) => id === deleting);
  const pending = threads.some(({ id }) => id === queued || id === pinning || id === renaming);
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
              toggle={(open) =>
                setRevealed((current) =>
                  open ? thread.id : current === thread.id ? null : current,
                )
              }
              onSelect={() => onSelect(thread.id)}
              onRename={() => {
                setRevealed(null);
                rename(thread.id);
              }}
              onPin={() => {
                setRevealed(null);
                setPinning(thread.id);
              }}
              onDelete={() => {
                setRevealed(null);
                setQueued(thread.id);
              }}
              closingRow={renaming === thread.id || queued === thread.id || pinning === thread.id}
              onClosed={() => {
                if (renaming === thread.id) {
                  rename(undefined);
                  edit(thread);
                  return;
                }
                if (pinning === thread.id) {
                  setPinning(null);
                  onPin(thread.id, !thread.pinnedAt);
                  return;
                }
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
      {editing && (
        <NameSheet
          value={threadTitle(editing).slice(0, 80)}
          save={(name) => onRename(editing.id, name)}
          dismiss={() => edit(undefined)}
        />
      )}
      {target && <AssistantDeleteDialog title={threadTitle(target)} onSettled={resolveDelete} />}
    </>
  );
}
