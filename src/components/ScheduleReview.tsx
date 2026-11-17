import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { CalendarClock } from 'lucide-react';
import { Modal } from './Modal';
import { useStore, errorMessage } from '../state';
import { onWindowRestored } from '../data/windowLifecycle';
import { endedSchedules, reviewKey } from '../domain/scheduleReview';
import { scheduleTime } from '../domain/dates';
import { formatDate } from '../presentation/view';
import type { Schedule } from '../domain/model';
import { activeData } from '../domain/records';
import { useRouteTransition } from './motion';

export function ScheduleReview({
  blocked,
  transitionKey,
}: {
  blocked: boolean;
  transitionKey: string;
}) {
  const store = useStore();
  const moving = useRouteTransition(transitionKey);
  const [requested, setRequested] = useState(true);
  const [resume, setResume] = useState(0);
  const [items, setItems] = useState<Schedule[]>([]);
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(20);
  const dismissed = useRef(new Set<string>());
  const refresh = useRef(false),
    working = useRef(false);
  const current = useRef(store);
  current.current = store;
  useEffect(
    () =>
      onWindowRestored(() => {
        refresh.current = true;
        setRequested(true);
        setResume((value) => value + 1);
      }),
    [],
  );
  useEffect(() => {
    if (!requested || store.loading || store.busy || blocked || moving || items.length) return;
    let cancelled = false;
    let timer: number;
    const check = async () => {
      if (document.hidden) return;
      if (document.querySelector('dialog[open]')) {
        timer = window.setTimeout(() => void check(), 500);
        return;
      }
      try {
        if (refresh.current) {
          refresh.current = false;
          await current.current.reload();
          // Let Provider commit the fresh SQLite snapshot before deriving candidates.
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
        if (cancelled || document.hidden) return;
        const candidates = endedSchedules(current.current.data, new Date(), dismissed.current);
        setItems(candidates);
        setLimit(20);
        setError('');
        setRequested(false);
      } catch (e) {
        if (!cancelled) {
          current.current.report(e);
          setRequested(false);
        }
      }
    };
    timer = window.setTimeout(() => void check(), 900);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [requested, store.loading, store.busy, blocked, moving, items.length, resume]);

  const scheduleMap = useMemo(
    () => new Map(activeData(store.data).schedules.map((schedule) => [schedule.id, schedule])),
    [store.data],
  );
  const visible = items.filter((item) => {
    const value = scheduleMap.get(item.id);
    return value && !value.completed_at;
  });
  const close = () => {
    if (working.current) return;
    items.forEach((item) => dismissed.current.add(reviewKey(item)));
    setItems([]);
    setError('');
  };
  useEffect(() => {
    if (items.length && !visible.length && !store.busy) close();
  }, [items.length, visible.length, store.busy]);

  async function complete(schedule: Schedule) {
    if (working.current) return;
    working.current = true;
    setError('');
    let saved = false;
    try {
      await store.completeScheduleOnly(schedule);
      saved = true;
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      working.current = false;
      if (saved) {
        dismissed.current.add(reviewKey(schedule));
        setItems((previous) => previous.filter((item) => item.id !== schedule.id));
      }
    }
  }
  return (
    <AnimatePresence>
      {items.length > 0 && (
        <Modal title="日程时间已过" close={close} busy={store.busy}>
          <div className="schedule-review-intro">
            <CalendarClock size={24} />
            <p>这些安排的时间已经过去，需要标记已完成吗？</p>
            <span>只完成本次日程，关联任务和其它安排保持不变。</span>
          </div>
          <div className="schedule-review-list modal-scroll stable-scroll">
            {visible.slice(0, limit).map((schedule) => {
              const latest = scheduleMap.get(schedule.id);
              const changed = latest?.updated_at !== schedule.updated_at;
              return (
                <div className="schedule-review-row" key={reviewKey(schedule)}>
                  <div>
                    <strong>{schedule.title}</strong>
                    <span>
                      {formatDate(schedule.date)} · {scheduleTime(schedule)}
                    </span>
                    {changed && <small>日程已更新，请在日程页核对后处理。</small>}
                  </div>
                  <button
                    type="button"
                    disabled={store.busy || changed}
                    onClick={() => void complete(schedule)}
                    aria-label={`标记日程完成：${schedule.title}`}
                  >
                    标记完成
                  </button>
                </div>
              );
            })}
            {visible.length > limit && (
              <button
                type="button"
                className="text-button"
                onClick={() => setLimit((value) => value + 20)}
              >
                继续显示（还有 {visible.length - limit} 条）
              </button>
            )}
          </div>
          {error && (
            <p className="form-error schedule-review-error" role="alert">
              {error}
            </p>
          )}
          <footer className="modal-footer schedule-review-footer">
            <span>暂不处理的日程，本次打开不再重复提醒。</span>
            <button type="button" disabled={store.busy} onClick={close}>
              暂不处理
            </button>
          </footer>
        </Modal>
      )}
    </AnimatePresence>
  );
}
