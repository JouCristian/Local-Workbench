import { FocusEditor, short } from './FocusEditor';
import { ledger } from './growth-data';
import {
  deleteFocusRecord,
  focusRecordsForDay,
  formatHHmm,
  parseLocalDateTime,
  subscribeFocusRecords,
  manual,
  persist,
  type DayFocusSlot,
} from './focus-records';
import { MobileSheet } from './MobileSheet';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';
import { Priority } from './Planning';
import { statsDetailLink, type StatsDetailKind } from './navigation';
import { useState, useId, useCallback, useEffect, useMemo, useRef, type CSSProperties } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Link2,
  Timer,
} from 'lucide-react';
import { FogSwap } from './FogSwap';
import { FogMonthCalendar } from './CalendarDatePicker';
import { addDays, formatDate, localDate, scheduleTime } from '../../src/domain/dates';
import { statusLabels, type Data, type Schedule, type Task } from '../../src/domain/model';
import { metrics, type Metrics } from './day-metrics';
import { startOfWeek, weekdays } from './SchedulePage';
import { useCalendarPager } from './use-calendar-pager';
import './activity.css';

const shift = (day: string, n: number) => {
  const d = addDays(day, n * 7);
  return d.length === 10 && d >= '1900-01-01' ? d : null;
};
const colors = ['#ff375f', '#9aeb38', '#29dfea'];
const starts = ['#ed2356', '#74ca39', '#20bce4'];
const ends = ['#ff7892', '#c7fa57', '#42f3cf'];
const detailKinds: StatsDetailKind[] = ['schedules', 'tasks', 'focus'];
const totals = (m: Metrics) => [
  [m.finished, m.events],
  [m.checked, m.tasks],
  [m.used, m.planned],
];

export function ActivityRings({
  m,
  hero = false,
  animate = hero,
  trigger,
}: {
  m: Metrics;
  hero?: boolean;
  animate?: boolean;
  trigger?: string | number;
}) {
  const id = useId().replace(/:/g, '');
  const [armed, setArmed] = useState(!animate);

  useEffect(() => {
    if (!animate) {
      setArmed(true);
      return;
    }
    setArmed(false);
    let f2 = 0;
    const f1 = requestAnimationFrame(() => {
      f2 = requestAnimationFrame(() => setArmed(true));
    });
    return () => {
      cancelAnimationFrame(f1);
      cancelAnimationFrame(f2);
    };
  }, [animate, trigger]);

  return (
    <svg viewBox="0 0 128 128" aria-hidden="true">
      {totals(m).map(([a, b], i) => {
        const r = 56 - i * 15,
          p = b ? Math.min(1, a / b) : 0,
          shown = armed ? p : 0,
          c = colors[i];
        return (
          <g key={i} fill="none" strokeWidth={hero ? 13.6 : 12}>
            {p > 0 && (
              <linearGradient id={id + i} x1="1" y1=".15" x2=".12" y2=".82">
                <stop stopColor={starts[i]} />
                <stop offset=".5" stopColor={c} />
                <stop offset="1" stopColor={ends[i]} />
              </linearGradient>
            )}
            <circle cx="64" cy="64" r={r} stroke={c} opacity=".19" />
            <circle
              className="activity-arc"
              transform="rotate(-90 64 64)"
              cx="64"
              cy="64"
              r={r}
              stroke={p > 0 ? 'url(#' + id + i + ')' : c}
              pathLength="1"
              strokeDasharray="1"
              strokeDashoffset={1 - shown}
              strokeLinecap="round"
              opacity={shown ? 1 : 0}
              style={animate ? { transitionDelay: i * 85 + 'ms' } : undefined}
            />
            {i===2&&b>0&&a>b&&<g transform="rotate(-90 64 64)">
               <linearGradient id={id+'lap'} x2="0" y2="1">
                <stop stopColor={starts[i]}/><stop offset="1" stopColor={ends[i]}/>
               </linearGradient>
               {[0,1].map(layer=><circle key={layer} className="activity-arc" cx="64" cy={layer?64:65.4} r={r} stroke={layer?'url(#'+id+'lap)':c} opacity={armed?(layer?1:.5):0} strokeWidth={layer?10:12} pathLength="1" strokeDasharray="1" strokeDashoffset={armed?1-(a%b||b)/b:1} strokeLinecap="round" style={{transitionDelay:animate?'320ms':'0ms',filter:layer?'brightness(1.2)':'brightness(.55)'}}/>)}
              </g>}
            {hero && p > 0 && (
              <path
                d={
                  [
                    'M60 5h8v7h-8z M60 7h8 M62 4v2 M66 4v2',
                    'M60 23l2.6 2.8 5-5.4',
                    'M68 38a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M64 35.5V38l2 1',
                  ][i]
                }
                stroke="#101219"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={armed ? 1 : 0}
                style={animate ? { transition: `opacity 320ms ease ${i * 85 + 160}ms` } : undefined}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

function RollingDigits({ text }: { text: string }) {
  const chars = Array.from(text);
  return (
    <span className="activity-rolling" aria-label={text}>
      {chars.map((ch, idx) => {
        const rightIdx = chars.length - 1 - idx;
        const isDigit = ch >= '0' && ch <= '9';
        if (!isDigit) {
          return (
            <span
              key={`c-${rightIdx}-${ch}`}
              className="activity-rolling-char"
              aria-hidden="true"
            >
              {ch}
            </span>
          );
        }
        return (
          <span key={`d-${rightIdx}`} className="activity-rolling-wheel" aria-hidden="true">
            <span style={{ transform: `translate3d(0, -${Number(ch) * 10}%, 0)` }}>
              {DIGITS.map((n) => (
                <span key={n}>{n}</span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

function AnimatedTimeline({
  day,
  blocks,
  entered,
}: {
  day: string;
  blocks: TimelineBlock[];
  entered: boolean;
}) {
  const prevRef = useRef<{ day: string; blocks: TimelineBlock[] }>({ day, blocks });
  const [exiting, setExiting] = useState<{ key: string; blocks: TimelineBlock[] } | null>(null);

  useEffect(() => {
    const prev = prevRef.current;
    if (prev.day !== day) {
      if (prev.blocks.length > 0) {
        setExiting({ key: `${prev.day}-${Date.now()}`, blocks: prev.blocks });
      } else {
        setExiting(null);
      }
      prevRef.current = { day, blocks };
    } else {
      prevRef.current = { day, blocks };
    }
  }, [day, blocks]);

  useEffect(() => {
    if (!exiting) return;
    const t = window.setTimeout(() => setExiting(null), 260);
    return () => clearTimeout(t);
  }, [exiting]);

  const renderBlocks = (list: TimelineBlock[], mode: 'enter' | 'exit') =>
    list.map((blk, idx) => {
      const leftPct = (blk.startMin / 1440) * 100;
      const widthPct = Math.max(1.8, ((blk.endMin - blk.startMin) / 1440) * 100);
      return (
        <i
          key={`${mode}-${blk.id}`}
          className="activity-timeline-block"
          data-done={blk.done || undefined}
          data-motion={mode}
          style={
            {
              left: leftPct + '%',
              width: Math.min(100 - leftPct, widthPct) + '%',
              '--block-delay': Math.min(idx, 6) * 42 + 'ms',
            } as CSSProperties
          }
        />
      );
    });

  return (
    <div className="activity-timeline" data-entered={entered || undefined} aria-hidden="true">
      <div className="activity-timeline-grid">
        <span />
        <span />
        <span />
        <span />
      </div>
      {exiting && (
        <div key={exiting.key} className="activity-timeline-layer" data-exiting="true">
          {renderBlocks(exiting.blocks, 'exit')}
        </div>
      )}
      {entered && (
        <div key={day} className="activity-timeline-layer">
          {renderBlocks(blocks, 'enter')}
        </div>
      )}
    </div>
  );
}
type Records = { events: Schedule[]; tasks: Task[] };
const slot = (s: string) => +s.slice(0, 2) * 60 + +s.slice(3, 5);
type TimelineBlock = {
  id: string;
  startMin: number;
  endMin: number;
  done: boolean;
};

function buildDayVisuals(day: string, { events, tasks }: Records, focusSlots: DayFocusSlot[]) {
  const blocks: TimelineBlock[] = [];
  let untimedEvents = 0;
  let totalScheduledMin = 0;
  const plannedMinMask = new Uint8Array(1440);

  for (const e of events) {
    const exact = e.period === 'exact' && e.start_time && e.end_time;
    if (!exact) {
      untimedEvents++;
      continue;
    }
    const a = e.date < day ? 0 : Math.max(0, Math.min(1440, slot(e.start_time!)));
    const b = (e.end_date ?? day) > day ? 1440 : Math.max(0, Math.min(1440, slot(e.end_time!)));
    if (b <= a) continue;
    blocks.push({ id: e.id, startMin: a, endMin: b, done: !!e.completed_at });
    for (let j = a; j < b; j++) plannedMinMask[j] = 1;
  }
  blocks.sort((x, y) => x.startMin - y.startMin || x.endMin - y.endMin);

  const plannedBins = Array<number>(48).fill(0);
  for (let j = 0; j < 1440; j++) {
    if (plannedMinMask[j]) {
      totalScheduledMin++;
      plannedBins[Math.floor(j / 30)]++;
    }
  }

  // Real focused minutes per 30-min bin clipped to this calendar day.
  const actualBins = Array<number>(48).fill(0);
  const dayStart = parseLocalDateTime(day, '00:00');
  const dayEnd = parseLocalDateTime(addDays(day, 1), '00:00');
  for (const item of focusSlots) {
    const rec = item.record;
    const segs: [number, number][] = rec.segments?.length
      ? rec.segments
      : [[rec.started, rec.ended]];
    const scale =
      rec.segments?.length || rec.ended <= rec.started
        ? 1
        : Math.min(1, Math.max(0, rec.duration / (rec.ended - rec.started)));
    for (const [s, e] of segs) {
      const a = Math.max(dayStart, s);
      const b = Math.min(dayEnd, e);
      if (b <= a) continue;
      let cursor = a;
      while (cursor < b) {
        const binIdx = Math.min(47, Math.max(0, Math.floor((cursor - dayStart) / 1800000)));
        const binEnd = dayStart + (binIdx + 1) * 1800000;
        const stop = Math.min(b, binEnd);
        actualBins[binIdx] += ((stop - cursor) / 60000) * scale;
        cursor = stop;
      }
    }
  }
  for (let k = 0; k < 48; k++) {
    actualBins[k] = Math.min(30, actualBins[k]);
  }

  // Task breakdown by status & urgency (meaningful even when tasks have no exact due_time).
  let taskDone = 0;
  let taskDoing = 0;
  let taskTodo = 0;
  let taskHighOpen = 0;
  let earliestDue = '';
  for (const t of tasks) {
    if (t.status === 'done') {
      taskDone++;
    } else {
      if (t.status === 'doing') taskDoing++;
      else taskTodo++;
      if (t.priority === 'high') taskHighOpen++;
      if (t.due_date === day && t.due_time && (!earliestDue || t.due_time < earliestDue)) {
        earliestDue = t.due_time;
      }
    }
  }

  return {
    blocks,
    untimedEvents,
    totalScheduledMin,
    plannedBins,
    actualBins,
    focusCount: focusSlots.length,
    taskStats: {
      total: tasks.length,
      done: taskDone,
      doing: taskDoing,
      todo: taskTodo,
      highOpen: taskHighOpen,
      earliestDue,
    },
  };
}

function FocusSlotSheet({
  data,
  slot: item,
  day,
  scope,
  uid,
  schedule,
  task,
  onOpenSchedule,
  onOpenTask,
  onReopen,
  onDismiss,
}: {
  data?: Data;
  slot: DayFocusSlot;
  day: string;
  scope: string;
  uid?: string;
  schedule?: Schedule;
  task?: Task;
  onOpenSchedule?: (s: Schedule, onBack?: () => void) => void;
  onOpenTask?: (t: Task, onBack?: () => void) => void;
  onReopen: () => void;
  onDismiss: () => void;
}) {
  const [error, setError] = useState(''),
    [deleting, setDeleting] = useState(false),
    [confirmDelete, setConfirmDelete] = useState(false),
    [edit, openEdit] = useState(false);
  const [updated, setUpdated] = useState(false);
  const busy = deleting;
  async function remove(close: (after?: () => void) => void) {
    if (busy) return;
    setDeleting(true);
    setError('');
    try {
      await deleteFocusRecord(scope, uid, item.record);
      close();
    } catch (e) {
      setDeleting(false);
      setError(e instanceof Error ? e.message : '删除失败，请检查网络后重试');
    }
  }

  const label = schedule?.title ?? item.record.title ?? item.record.scheduleTitle ?? '专注记录';

  return (
    <MobileSheet
      title="专注时段"
      subtitle={formatDate(day, true)}
      swipeToClose
      dismissDisabled={busy}
      onDismiss={onDismiss}
    >
      {(close) => (
        <div className="focus-slot-sheet">
          <div className="focus-slot-links">
            {schedule && onOpenSchedule ? (
              <button
                type="button"
                className="focus-slot-link"
                disabled={busy}
                onClick={() => close(() => onOpenSchedule(schedule, onReopen))}
              >
                <span className="focus-slot-link-icon">
                  <Clock3 size={17} aria-hidden="true" />
                </span>
                <span className="focus-slot-link-copy">
                  <small>关联日程</small>
                  <strong>{schedule.title}</strong>
                  <span>
                    {formatDate(schedule.date)} · {scheduleTime(schedule)}
                  </span>
                </span>
                <ChevronRight size={17} aria-hidden="true" />
              </button>
            ) : (
              <div className="focus-slot-link focus-slot-link-static">
                <span className="focus-slot-link-icon">
                  <Clock3 size={17} aria-hidden="true" />
                </span>
                <span className="focus-slot-link-copy">
                  <small>{item.record.scheduleId ? '原日程 · 已移除' : '专注记录'}</small>
                  <strong>{label}</strong>
                </span>
              </div>
            )}

            {task &&
              (onOpenTask ? (
                <button
                  type="button"
                  className="focus-slot-link"
                  disabled={busy}
                  onClick={() => close(() => onOpenTask(task, onReopen))}
                >
                  <span className="focus-slot-link-icon">
                    <Link2 size={17} aria-hidden="true" />
                  </span>
                  <span className="focus-slot-link-copy">
                    <small>关联任务</small>
                    <strong>{task.title}</strong>
                    <span>
                      {statusLabels[task.status]}
                      {task.due_date ? ` · ${formatDate(task.due_date)} 截止` : ''}
                    </span>
                  </span>
                  <ChevronRight size={17} aria-hidden="true" />
                </button>
              ) : (
                <div className="focus-slot-link focus-slot-link-static">
                  <span className="focus-slot-link-icon">
                    <Link2 size={17} aria-hidden="true" />
                  </span>
                  <span className="focus-slot-link-copy">
                    <small>关联任务</small>
                    <strong>{task.title}</strong>
                  </span>
                </div>
              ))}
          </div>

          <div className="focus-slot-editor">
            <div className="focus-slot-editor-head">
              <span>本次有效专注</span>
              <strong>{short(item.record.duration)}</strong>
            </div>
            <p className="focus-slot-hint">
              {formatDate(localDate(new Date(item.record.started)), true)} {item.startTime} –{' '}
              {item.crossesNextDay &&
                formatDate(localDate(new Date(item.record.ended)), true) + ' '}
              {item.endTime}
            </p>
            <p className="focus-slot-hint">
              跨度 {short(item.record.ended - item.record.started)} · 暂停{' '}
              {short(item.record.ended - item.record.started - item.record.duration)}
            </p>
          </div>

          <div className="focus-slot-actions">
            <button
              className="workbench-detail-button me-avatar-action focus-slot-save"
              disabled={busy}
              onClick={() => openEdit(true)}
            >
              调整专注记录
            </button>
            {edit && (
              <FocusEditor
                mode="edit"
                data={data}
                initial={item.record}
                onDismiss={() => {
                  openEdit(false);
                  if (updated) close();
                }}
                onSave={async (row) => {
                  await persist(scope, uid, row);
                  setUpdated(true);
                }}
              />
            )}
            <button
              type="button"
              className="focus-slot-delete"
              aria-live="polite"
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
            >
              <FogSwap inline compact view={error || String(deleting)}>
                {error || (deleting ? '正在删除…' : '删除这段专注时段')}
              </FogSwap>
            </button>
          </div>

          {confirmDelete && (
            <AssistantDeleteDialog
              title={`${label}（${item.rangeLabel}）`}
              headingText="删除这段专注时段？"
              description="将删除整次记录并扣除各天对应时长，无法恢复。"
              confirmText="确认删除"
              onSettled={(ok) => {
                setConfirmDelete(false);
                if (ok) void remove(close);
              }}
            />
          )}
        </div>
      )}
    </MobileSheet>
  );
}

export function ActivityDetailPage({
  kind,
  day,
  today,
  uid,
  version,
  records,
  allData,
  onOpenSchedule,
  onOpenTask,
}: {
  kind: StatsDetailKind;
  day: string;
  today: string;
  uid?: string;
  version?: number;
  records: Records;
  allData?: Data;
  onOpenSchedule?: (schedule: Schedule, onBack?: () => void) => void;
  onOpenTask?: (task: Task, onBack?: () => void) => void;
}) {
  const scope = uid ?? 'demo';
  const [entered, setEntered] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const [adding, add] = useState<DayFocusSlot['record']>();
  const [editingSlot, setEditingSlot] = useState<DayFocusSlot | null>(null);

  useEffect(() => {
    setEntered(false);
    let f2 = 0;
    const f1 = requestAnimationFrame(() => {
      f2 = requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      cancelAnimationFrame(f1);
      cancelAnimationFrame(f2);
    };
  }, [kind, day]);

  useEffect(() => subscribeFocusRecords(scope, () => setFocusTick((n) => n + 1)), [scope]);

  const scheduleById = useMemo(
    () => new Map((allData?.schedules ?? records.events).map((s) => [s.id, s])),
    [allData?.schedules, records.events],
  );
  const taskById = useMemo(
    () => new Map((allData?.tasks ?? records.tasks).map((t) => [t.id, t])),
    [allData?.tasks, records.tasks],
  );

  const focusSlots = useMemo(
    () => focusRecordsForDay(scope, day),
    [scope, day, focusTick, version],
  );
  const log = useMemo(() => (uid ? ledger(uid) : {}), [version, uid, focusTick]);
  const m = useMemo(
    () => ({
      ...metrics(day, records.events, records.tasks),
      used: uid ? (log[day]?.actual ?? 0) : focusSlots.reduce((n, x) => n + x.dayMinutes, 0),
    }),
    [day, records, log, uid, focusSlots],
  );

  const toneIndex = kind === 'schedules' ? 0 : kind === 'tasks' ? 1 : 2;
  const accentInk = colors[toneIndex];
  const summaryText =
    kind === 'schedules'
      ? `已完成 ${m.finished} / ${m.events} 项`
      : kind === 'tasks'
        ? `已完成 ${m.checked} / ${m.tasks} 项`
        : `实际 ${m.used} / 计划 ${m.planned} 分钟`;

  const emptyConfig =
    kind === 'schedules'
      ? {
          Icon: CalendarDays,
          title: '当天没有安排日程',
          note: day === today ? '可以在日程页或 AI 助手里轻松规划今天' : '这一天没有记录日程安排',
        }
      : kind === 'tasks'
        ? {
            Icon: CheckCircle2,
            title: '当天没有任务记录',
            note: '截止于当天、当天完成或关联当天日程的任务会显示在这里',
          }
        : {
            Icon: Timer,
            title: '当天还没有专注时段',
            note: '点开任意日程进入专注模式并保存后，时段会记录在这里',
          };

  return (
    <div
      className="activity-subpage"
      data-focus-page={kind === 'focus' || undefined}
      data-entered={entered || undefined}
      style={{ '--ink': accentInk } as CSSProperties}
    >
      <div className="activity-subpage-summary">
        <span className="activity-subpage-date">{formatDate(day, true)}</span>
        <strong className="activity-subpage-stat">{summaryText}</strong>
      </div>

      {kind === 'schedules' &&
        (records.events.length > 0 ? (
          <div className="activity-card-list">
            {records.events.map((s, idx) => {
              const linkedTask = s.task_id ? taskById.get(s.task_id) : undefined;
              return (
                <button
                  key={s.id}
                  type="button"
                  className="workbench-next workbench-open activity-card"
                  data-tone={s.completed_at ? 'event' : 'work'}
                  data-done={Boolean(s.completed_at) || undefined}
                  style={{ '--card-delay': Math.min(idx, 8) * 45 + 'ms' } as CSSProperties}
                  onClick={() => onOpenSchedule?.(s)}
                >
                  <span className="workbench-next-copy">
                    <span className="workbench-row-note">
                      {scheduleTime(s)}
                      {' · '}
                      {s.completed_at ? '已执行' : '待执行'}
                    </span>
                    <strong>{s.title}</strong>
                    {linkedTask && (
                      <span className="workbench-row-note">关联任务 · {linkedTask.title}</span>
                    )}
                    {!linkedTask && s.place && (
                      <span className="workbench-row-note">{s.place}</span>
                    )}
                  </span>
                  <ChevronRight aria-hidden="true" />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="activity-empty-state">
            <span className="activity-empty-badge" aria-hidden="true">
              <emptyConfig.Icon size={30} />
            </span>
            <strong>{emptyConfig.title}</strong>
            <p>{emptyConfig.note}</p>
          </div>
        ))}

      {kind === 'tasks' &&
        (records.tasks.length > 0 ? (
          <div className="activity-card-list">
            {records.tasks.map((t, idx) => {
              const when =
                t.status === 'done' && t.due_date !== day
                  ? '已完成'
                  : t.due_date === day
                    ? t.due_time
                      ? `${t.due_time} 截止`
                      : '当日截止'
                    : '关联当日日程';
              return (
                <button
                  key={t.id}
                  type="button"
                  className="workbench-next workbench-open activity-card"
                  data-tone={t.status === 'done' ? 'event' : 'task'}
                  data-done={t.status === 'done' || undefined}
                  style={{ '--card-delay': Math.min(idx, 8) * 45 + 'ms' } as CSSProperties}
                  onClick={() => onOpenTask?.(t)}
                >
                  <span className="workbench-next-copy">
                    <span className="workbench-row-note">
                      <Priority task={t} />
                      {statusLabels[t.status]} · {when}
                    </span>
                    <strong>{t.title}</strong>
                    {t.notes && <span className="workbench-row-note">{t.notes}</span>}
                  </span>
                  <ChevronRight aria-hidden="true" />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="activity-empty-state">
            <span className="activity-empty-badge" aria-hidden="true">
              <emptyConfig.Icon size={30} />
            </span>
            <strong>{emptyConfig.title}</strong>
            <p>{emptyConfig.note}</p>
          </div>
        ))}

      {adding && (
        <FocusEditor
          initial={adding}
          data={allData}
          mode="manual"
          onDismiss={() => add(undefined)}
          onSave={(r) => persist(scope, uid, r)}
        />
      )}
      {kind === 'focus' &&
        (focusSlots.length > 0 ? (
          <div className="activity-card-list">
            {focusSlots.map((item, idx) => {
              const linkedSchedule = scheduleById.get(item.record.scheduleId);
              const linkedTaskId = linkedSchedule?.task_id ?? item.record.taskId;
              const linkedTask = linkedTaskId ? taskById.get(linkedTaskId) : undefined;
              const label =
                linkedSchedule?.title ??
                item.record.title ??
                item.record.scheduleTitle ??
                '专注记录';
              return (
                <button
                  key={item.record.id}
                  type="button"
                  className="workbench-next workbench-open activity-card activity-focus-card"
                  data-tone="event"
                  style={{ '--card-delay': Math.min(idx, 8) * 45 + 'ms' } as CSSProperties}
                  onClick={() => setEditingSlot(item)}
                >
                  <span className="workbench-next-copy">
                    <span className="workbench-row-note">
                      {item.rangeLabel} · {item.dayMinutes} 分钟
                    </span>
                    <strong>{label}</strong>
                    {linkedTask && (
                      <span className="workbench-row-note">关联任务 · {linkedTask.title}</span>
                    )}
                  </span>
                  <ChevronRight aria-hidden="true" />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="activity-empty-state">
            <span className="activity-empty-badge" aria-hidden="true">
              <emptyConfig.Icon size={30} />
            </span>
            <strong>{emptyConfig.title}</strong>
            <p>{emptyConfig.note}</p>
          </div>
        ))}

      {kind === 'focus' && day <= today && (
        <button className="activity-subpage-summary fe-add" onClick={() => add(manual(day))}>
          ＋ 补录专注
        </button>
      )}
      {editingSlot && (
        <FocusSlotSheet
          key={editingSlot.record.id}
          data={allData}
          slot={editingSlot}
          day={day}
          scope={scope}
          uid={uid}
          schedule={scheduleById.get(editingSlot.record.scheduleId)}
          task={(() => {
            const s = scheduleById.get(editingSlot.record.scheduleId);
            const tid = s?.task_id ?? editingSlot.record.taskId;
            return tid ? taskById.get(tid) : undefined;
          })()}
          onOpenSchedule={onOpenSchedule}
          onOpenTask={onOpenTask}
          onReopen={() => setEditingSlot(editingSlot)}
          onDismiss={() => setEditingSlot(null)}
        />
      )}
    </div>
  );
}

export function Activity({
  today,
  read,
  initialDate,
  origin,
  uid,
  version,
}: {
  version?: number;
  uid?: string;
  initialDate?: string;
  origin?: 'today' | 'growth';
  today: string;
  read: (date: string) => Records;
  allData?: Data;
}) {
  const scope = uid ?? 'demo';
  const [day, setDay] = useState(initialDate ?? today);
  const [entered, setEntered] = useState(false);
  const [focusTick, setFocusTick] = useState(0);

  useEffect(() => {
    let f2 = 0;
    const f1 = requestAnimationFrame(() => {
      f2 = requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      cancelAnimationFrame(f1);
      cancelAnimationFrame(f2);
    };
  }, []);

  useEffect(() => subscribeFocusRecords(scope, () => setFocusTick((n) => n + 1)), [scope]);

  const log = useMemo(() => (uid ? ledger(uid) : {}), [version, uid, focusTick]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [browseYm, setBrowseYm] = useState<[number, number]>(() => [
    Number((initialDate ?? today).slice(0, 4)),
    Number((initialDate ?? today).slice(5, 7)),
  ]);
  const select = useCallback((date: string) => {
    setDay(date);
  }, []);
  const pager = useCalendarPager(day, shift, select);
  const week = startOfWeek(day);
  const jumpToDay = useCallback(
    (target: string) => {
      if (day === target) return;
      const dest = startOfWeek(target);
      pager.jump(target, dest === week ? 0 : dest > week ? 1 : -1);
    },
    [day, pager, week],
  );
  const openPicker = () => {
    setBrowseYm([Number(day.slice(0, 4)), Number(day.slice(5, 7))]);
    setPickerOpen(true);
  };
  const stepMonth = (delta: number) => {
    setBrowseYm(([yr, mo]) => {
      const next = new Date(yr, mo - 1 + delta, 1);
      const ny = next.getFullYear();
      const nm = next.getMonth() + 1;
      if (ny < 1900 || ny > 9999) return [yr, mo];
      return [ny, nm];
    });
  };
  const hasActivity = useCallback(
    (d: string) => {
      const r = read(d);
      return r.events.length > 0 || r.tasks.length > 0;
    },
    [read],
  );
  const days = useMemo(() => {
    const byDate = new Map<string, Metrics>();
    for (let i = -7; i < 14; i++) {
      const d = addDays(week, i),
        r = read(d);
      byDate.set(d, { ...metrics(d, r.events, r.tasks), used: log[d]?.actual ?? 0 });
    }
    return byDate;
  }, [week, read, log, version]);
  const records = read(day);
  const focusSlots = useMemo(() => focusRecordsForDay(scope, day), [scope, day, focusTick, version]);
  const actualFromSlots = focusSlots.reduce((sum, item) => sum + item.dayMinutes, 0);
  const usedMinutes = uid ? (log[day]?.actual ?? actualFromSlots) : actualFromSlots;
  const m = { ...metrics(day, records.events, records.tasks), used: usedMinutes };
  const visuals = useMemo(
    () => buildDayVisuals(day, records, focusSlots),
    [day, records, focusSlots],
  );
  const fmtSpan = (mins: number) =>
    mins >= 60
      ? Math.floor(mins / 60) + ' 小时' + (mins % 60 ? ' ' + (mins % 60) + ' 分' : '')
      : mins + ' 分钟';

  return (
    <div className="activity" data-entered={entered || undefined}>
      <header>
        <div className="activity-date">
          <button aria-label="上一周" onClick={() => pager.browse(-1)}>
            <ChevronLeft />
          </button>
          <button
            className="activity-picker"
            data-day={day}
            onClick={openPicker}
            aria-label="选择统计日期"
          >
            <FogSwap inline compact view={day}>
              <span className="activity-picker-inner">
                <CalendarDays size={18} aria-hidden="true" />
                <span>{formatDate(day, true)}</span>
              </span>
            </FogSwap>
          </button>
          {pickerOpen && (
            <MobileSheet
              title="选择统计日期"
              subtitle={null}
              onDismiss={() => setPickerOpen(false)}
              swipeToClose
            >
              {(close) => (
                <div className="growth-picker-sheet">
                  <div className="growth-presets">
                    {[
                      ['今天', today],
                      ['昨天', addDays(today, -1)],
                      ['7 天前', addDays(today, -6)],
                    ].map(([text, target]) => (
                      <button
                        key={text}
                        type="button"
                        aria-pressed={day === target}
                        onClick={() => close(() => jumpToDay(target))}
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                  <FogMonthCalendar
                    mode="day"
                    onBrowse={setBrowseYm}
                    browseYm={browseYm}
                    onStepMonth={stepMonth}
                    today={today}
                    selected={day}
                    hasData={hasActivity}
                    onSelect={(target) => close(() => jumpToDay(target))}
                  />
                </div>
              )}
            </MobileSheet>
          )}
          <button aria-label="下一周" onClick={() => pager.browse(1)}>
            <ChevronRight />
          </button>
        </div>
        <div className="calendar-pager-viewport" {...pager.gestureProps}>
          <div className="calendar-pager-track" ref={pager.track}>
            {[-1, 0, 1].map((n) => (
              <div className="activity-week" key={addDays(week, 7 * n)} inert={n !== 0}>
                {weekdays.map((w, i) => {
                  const date = addDays(week, 7 * n + i),
                    v = days.get(date)!;
                  return (
                    <button
                      key={date}
                      aria-label={
                        date +
                        ' 日程 ' +
                        v.finished +
                        '/' +
                        v.events +
                        ' 任务 ' +
                        v.checked +
                        '/' +
                        v.tasks +
                        ' 实际与计划分钟 ' +
                        v.used +
                        '/' +
                        v.planned
                      }
                      aria-pressed={date === day}
                      data-today={date === today || undefined}
                      onClick={() => select(date)}
                    >
                      <small>{w}</small>
                      <b>{Number(date.slice(-2))}</b>
                      <ActivityRings m={v} />
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </header>
      <div className="activity-hero">
        <ActivityRings m={m} hero animate />
      </div>
      {totals(m).map(([a, b], i) => {
        const detailHref = statsDetailLink(detailKinds[i], day, origin);
        const titles = ['日程', '任务', '专注与计划时间'];
        const captions = [
          visuals.blocks.length > 0
            ? `24 小时排程 · 共 ${fmtSpan(visuals.totalScheduledMin)}` +
              (visuals.untimedEvents > 0 ? ` · 另 ${visuals.untimedEvents} 项未定时` : '')
            : visuals.untimedEvents > 0
              ? `${visuals.untimedEvents} 项全天或未定时日程`
              : '24 小时日程分布',
          visuals.taskStats.total > 0
            ? '完成进度' +
              (visuals.taskStats.earliestDue ? ` · 最近截止 ${visuals.taskStats.earliestDue}` : '')
            : '当日任务完成分布',
          visuals.focusCount > 0
            ? `共 ${visuals.focusCount} 段实测专注 · 浅色计划 / 亮色实测`
            : '浅色为计划时段 · 亮色为实际专注',
        ];
        const shownA = entered ? a : 0;
        const shownB = entered ? b : 0;
        const pctText = b ? Math.round((100 * shownA) / b) + '%' : i === 2 ? '0%' : '—';
        const scheduleRangeText =
          visuals.blocks.length > 0
            ? formatHHmm(parseLocalDateTime(day, '00:00') + visuals.blocks[0].startMin * 60000) +
              ' – ' +
              formatHHmm(
                parseLocalDateTime(day, '00:00') +
                  Math.min(1439, visuals.blocks[visuals.blocks.length - 1].endMin) * 60000,
              )
            : '';
        const scheduleLegendKey =
          visuals.blocks.length > 0
            ? `s:${m.finished}:${m.events}:${scheduleRangeText}`
            : 's:empty';
        const taskLegendKey =
          visuals.taskStats.total > 0
            ? `t:${visuals.taskStats.done}:${visuals.taskStats.doing}:${visuals.taskStats.todo}:${visuals.taskStats.highOpen}`
            : 't:empty';

        return (
          <section
            key={i}
            className="activity-section"
            style={{ '--ink': colors[i], '--stagger': i * 75 + 'ms' } as CSSProperties}
          >
            <div className="activity-caption">
              <h2>{titles[i]}</h2>
              <div className="activity-caption-meta">
                <FogSwap inline compact view={captions[i]}>
                  <span className="activity-caption-text">{captions[i]}</span>
                </FogSwap>
              </div>
            </div>
            <a
              className="activity-score"
              href={detailHref}
              aria-label={titles[i] + '明细 ' + a + '/' + b}
            >
              <strong>
                <RollingDigits text={String(shownA)} />
                <span className="activity-score-total">
                  <span>/</span>
                  <RollingDigits text={String(shownB)} />
                </span>
              </strong>
              <span className="activity-score-unit">{i === 2 ? '分钟' : '项'}</span>
              <b>
                <RollingDigits text={pctText} />
              </b>
              <ChevronRight size={17} />
            </a>

            {i === 0 && (
              <>
                <AnimatedTimeline day={day} blocks={visuals.blocks} entered={entered} />
                <div className="activity-axis">
                  {['00:00', '06:00', '12:00', '18:00'].map((t) => (
                    <span key={t}>{t}</span>
                  ))}
                </div>
                <div className="activity-legend-slot">
                  <FogSwap compact view={scheduleLegendKey}>
                    {visuals.blocks.length > 0 ? (
                      <div className="activity-legend">
                        <span className="activity-legend-item" data-solid="">
                          已完成 {m.finished} 项
                        </span>
                        <span className="activity-legend-item">
                          待执行 {Math.max(0, m.events - m.finished)} 项
                        </span>
                        <span className="activity-legend-range">{scheduleRangeText}</span>
                      </div>
                    ) : (
                      <div className="activity-legend activity-legend-blank" aria-hidden="true">
                        &nbsp;
                      </div>
                    )}
                  </FogSwap>
                </div>
              </>
            )}

            {i === 1 && (
              <div className="activity-task-viz">
                <div className="activity-task-track" aria-hidden="true">
                  <i
                    className="activity-task-done"
                    style={{
                      width:
                        (entered && visuals.taskStats.total > 0
                          ? (visuals.taskStats.done / visuals.taskStats.total) * 100
                          : 0) + '%',
                    }}
                  />
                  <i
                    className="activity-task-doing"
                    style={{
                      width:
                        (entered && visuals.taskStats.total > 0
                          ? (visuals.taskStats.doing / visuals.taskStats.total) * 100
                          : 0) + '%',
                    }}
                  />
                </div>
                <div className="activity-legend-slot">
                  <FogSwap compact view={taskLegendKey}>
                    {visuals.taskStats.total > 0 ? (
                      <div className="activity-legend">
                        <span className="activity-legend-item" data-solid="">
                          已完成 {visuals.taskStats.done}
                        </span>
                        {visuals.taskStats.doing > 0 && (
                          <span className="activity-legend-item" data-mid="">
                            进行中 {visuals.taskStats.doing}
                          </span>
                        )}
                        <span className="activity-legend-item">待办 {visuals.taskStats.todo}</span>
                        {visuals.taskStats.highOpen > 0 && (
                          <span className="activity-legend-urgent">
                            高优未完 {visuals.taskStats.highOpen}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="activity-legend activity-legend-blank" aria-hidden="true">
                        &nbsp;
                      </div>
                    )}
                  </FogSwap>
                </div>
              </div>
            )}

            {i === 2 && (
              <>
                <div className="activity-bars" aria-hidden="true">
                  {visuals.plannedBins.map((plannedVal, k) => {
                    const actualVal = visuals.actualBins[k];
                    return (
                      <div key={k}>
                        <i
                          style={{ transform: 'scaleY(' + (entered ? plannedVal / 30 : 0) + ')' }}
                        />
                        <i
                          style={{ transform: 'scaleY(' + (entered ? actualVal / 30 : 0) + ')' }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="activity-axis">
                  {['00:00', '06:00', '12:00', '18:00'].map((t) => (
                    <span key={t}>{t}</span>
                  ))}
                </div>
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
