import { useRef, useState, type ReactNode } from 'react';
import { Check, Pencil, Undo2 } from 'lucide-react';
import { calendarMotionReduced } from './use-calendar-pager';

export function AgendaSwipe({
  children,
  edit,
  toggle,
  done,
}: {
  children: ReactNode;
  edit: () => void;
  toggle?: () => Promise<void>;
  done: boolean;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () =>
    row.current?.scrollTo({ left: 0, behavior: calendarMotionReduced() ? 'instant' : 'smooth' });
  return (
    <>
      <div
        ref={row}
        className="wb-swipe"
        aria-busy={busy}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollLeft > 2)
            el.parentElement?.querySelectorAll<HTMLElement>('.wb-swipe').forEach((s) => {
              if (s !== el && s.scrollLeft > 0) s.scrollLeft = 0;
            });
        }}
        onClickCapture={(e) => {
          if ((e.target as Element).closest('.agenda-untimed') && e.currentTarget.scrollLeft > 2) {
            e.stopPropagation();
            close();
          }
        }}
      >
        {children}
        <div className="wb-swipe-actions">
          <button
            disabled={busy}
            onClick={() => {
              close();
              edit();
            }}
          >
            <Pencil />
            编辑
          </button>
          {toggle && (
            <button
              disabled={busy}
              onClick={async () => {
                if (busy) return;
                setBusy(true);
                setError('');
                try {
                  await toggle();
                  close();
                } catch (err) {
                  setError(err instanceof Error ? err.message : '保存失败，请重试');
                } finally {
                  setBusy(false);
                }
              }}
            >
              {done ? <Undo2 /> : <Check />}
              {busy ? '保存中' : done ? '恢复' : '完成'}
            </button>
          )}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
