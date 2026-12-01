import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleAlert,
  CirclePlay,
  CloudOff,
  Coffee,
} from 'lucide-react';
import {
  addDays,
  calendarDate,
  compareSchedules,
  formatDate,
  localDate,
  scheduleTime,
} from '../../src/domain/dates';
import type { CalendarEvent, Data, Schedule, Task } from '../../src/domain/model';
import { emptyWorkspace, workspaceLabel, type WorkspaceView } from './cloud-workspace';
import { Crossfade } from './Crossfade';
import { MobileSheet } from './MobileSheet';
import { scopedDemoKey } from './demo-storage';
import { monthLink, scheduleLink } from './navigation';
import { demoDate, readScheduleCompletions, scheduleDemo } from './schedule-demo';
import './schedule.css';

const weekdays = [...'一二三四五六日'];
const dateLabel = (date: string) =>
  `${formatDate(date)} · ${calendarDate(date).toLocaleDateString('zh-CN', { weekday: 'long' })}`;
const monthLabel = (date: string) =>
  calendarDate(date).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' });
const startOfWeek = (date: string) => addDays(date, -((calendarDate(date).getDay() + 6) % 7));
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

export function ScheduleHeader({
  date,
  today,
  online,
}: {
  date: string;
  today: string;
  online: boolean;
}) {
  return (
    <header className="top-nav schedule-top-nav">
      <a
        className="schedule-month-link"
        href={monthLink(date)}
        aria-label={`展开月历，${monthLabel(date)}`}
      >
        {monthLabel(date)} <ChevronDown aria-hidden="true" />
      </a>
      <div>
        {!online && (
          <span className="offline-pill" role="status">
            <CloudOff aria-hidden="true" />
            离线
          </span>
        )}
        <a className="quiet-link schedule-today" href={scheduleLink(today)}>
          今天
        </a>
      </div>
    </header>
  );
}

function dateMarks(data: Data) {
  const marks = new Map<string, Set<string>>();
  function add(date: string, kind: string) {
    const kinds = marks.get(date) ?? new Set<string>();
    kinds.add(kind);
    marks.set(date, kinds);
  }
  data.schedules.forEach((item) => add(item.date, 'schedule'));
  data.tasks.forEach((item) => {
    if (item.due_date && item.status !== 'done' && !item.archived_at)
      add(item.due_date, 'deadline');
  });
  data.events.forEach((item) => add(item.date, item.kind));
  return marks;
}

function DateCell({
  day,
  date,
  today,
  marks,
  weekday,
  shownMonth,
}: {
  day: string;
  date: string;
  today: string;
  marks: Map<string, Set<string>>;
  weekday?: string;
  shownMonth?: string;
}) {
  if (day < '1900-01-01' || day.length !== 10) return <span aria-hidden="true" />;
  return (
    <a
      className="schedule-day"
      href={scheduleLink(day)}
      aria-label={`${dateLabel(day)}${day === today ? '，今天' : ''}`}
      aria-current={day === date ? 'date' : undefined}
      data-today={day === today || undefined}
      data-outside={Boolean(shownMonth && day.slice(0, 7) !== shownMonth.slice(0, 7)) || undefined}
    >
      {weekday && (
        <span className="schedule-weekday" aria-hidden="true">
          {weekday}
        </span>
      )}
      <strong aria-hidden="true">{Number(day.slice(-2))}</strong>
      <span className="schedule-day-marks" aria-hidden="true">
        {[...(marks.get(day) ?? [])].map((kind) => (
          <i key={kind} data-kind={kind} />
        ))}
      </span>
    </a>
  );
}

function useMinute(active: boolean) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!active) return;
    let timer: number;
    const update = () => {
      const next = new Date();
      setNow(next);
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 60_000 - (next.getTime() % 60_000));
    };
    update();
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pageshow', update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pageshow', update);
    };
  }, [active]);
  return [now, setNow] as const;
}

type TimedSchedule = Schedule & { start_time: string };
const isTimed = (item: Schedule): item is TimedSchedule =>
  item.period === 'exact' && Boolean(item.start_time);

function execution(item: Schedule, date: string, now: Date) {
  if (item.completed_at && Date.parse(item.completed_at) <= now.getTime()) return 'done';
  const clock = now.getHours() * 60 + now.getMinutes();
  if (
    date === localDate(now) &&
    isTimed(item) &&
    item.end_time &&
    clock >= minutes(item.start_time) &&
    clock < minutes(item.end_time)
  )
    return 'running';
  return 'waiting';
}

const executionLabel = { done: '已执行', running: '进行中', waiting: '未执行' };
const taskStatus: Record<Task['status'], string> = {
  todo: '待办',
  doing: '进行中',
  done: '已完成',
};
type Entry =
  | { kind: 'schedule'; item: Schedule }
  | { kind: 'deadline'; item: Task }
  | { kind: 'event' | 'rest'; item: CalendarEvent };

function minutePosition(rows: TimedSchedule[], current: number) {
  let lastEnd = 0;
  for (const [index, item] of rows.entries()) {
    const start = minutes(item.start_time);
    const nextStart = rows[index + 1] ? minutes(rows[index + 1].start_time) : 1440;
    const end = Math.min(nextStart, item.end_time ? minutes(item.end_time) : start);
    if (current < start)
      return { index, gap: true, fraction: (current - lastEnd) / (start - lastEnd) };
    if (current === start && end <= start && nextStart > start) {
      return { index, gap: false, fraction: 0 };
    }
    if (current < end) return { index, gap: false, fraction: (current - start) / (end - start) };
    lastEnd = end;
  }
  return { index: rows.length, gap: true, fraction: (current - lastEnd) / (1440 - lastEnd) };
}

function CurrentTime({ now, fraction }: { now: Date; fraction: number }) {
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return (
    <div className="schedule-now" style={{ '--time-fraction': fraction } as CSSProperties}>
      <time dateTime={time}>现在 {time}</time>
      <span aria-hidden="true" />
    </div>
  );
}

function Timeline({
  rows,
  date,
  now,
  tasks,
  onOpen,
}: {
  rows: TimedSchedule[];
  date: string;
  now: Date;
  tasks: Task[];
  onOpen: (entry: Entry) => void;
}) {
  const position =
    date === localDate(now) ? minutePosition(rows, now.getHours() * 60 + now.getMinutes()) : null;
  function gap(index: number) {
    return position?.gap && position.index === index ? (
      <div className="schedule-gap" key={`gap-${index}`}>
        <CurrentTime now={now} fraction={position.fraction} />
      </div>
    ) : null;
  }
  return (
    <div className="schedule-timeline" role="group" aria-label="当日时间轴">
      {rows.flatMap((item, index) => {
        const status = execution(item, date, now);
        const task = item.task_id ? tasks.find(({ id }) => id === item.task_id) : null;
        const StatusIcon = status === 'done' ? Check : status === 'running' ? CirclePlay : Circle;
        return [
          gap(index),
          <div className="schedule-timeline-row" data-status={status} key={item.id}>
            <div className="schedule-hours">
              <time dateTime={item.start_time}>{item.start_time}</time>
              {item.end_time && <time dateTime={item.end_time}>{item.end_time}</time>}
            </div>
            <span className="schedule-node" aria-hidden="true">
              {status === 'done' && <Check />}
            </span>
            <button
              className="schedule-entry"
              type="button"
              onClick={() => onOpen({ kind: 'schedule', item })}
            >
              <strong>{item.title}</strong>
              {(task || item.notes) && (
                <span className="schedule-entry-note">
                  {task ? `任务 · ${task.title}` : item.notes}
                </span>
              )}
              <span className="schedule-state">
                <StatusIcon aria-hidden="true" />
                {executionLabel[status]}
              </span>
            </button>
            {position && !position.gap && position.index === index && (
              <CurrentTime now={now} fraction={position.fraction} />
            )}
          </div>,
        ];
      })}
      {gap(rows.length)}
    </div>
  );
}

export function SchedulePage({
  date,
  today,
  active,
  demoUid,
  workspace,
}: {
  date: string;
  today: string;
  active: boolean;
  demoUid?: string;
  workspace: WorkspaceView;
}) {
  const [sampleDate] = useState(() => demoDate(today));
  const demo = workspace.phase === 'demo';
  const sample = useMemo(() => scheduleDemo(sampleDate), [sampleDate]);
  const data = demo ? sample : (workspace.data ?? emptyWorkspace);
  const marks = useMemo(() => dateMarks(data), [data]);
  const storageKey = scopedDemoKey(`workbench:mobile-schedule-executions:${sampleDate}`, demoUid);
  const [completions, setCompletions] = useState(() => readScheduleCompletions(storageKey));
  const [open, setOpen] = useState<Entry | null>(null);
  const gesture = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const [now, setNow] = useMinute(active);
  const week = startOfWeek(date);
  useLayoutEffect(() => {
    setOpen(null);
  }, [active, date]);

  function withCompletion(item: Schedule) {
    return demo && Object.hasOwn(completions, item.id)
      ? { ...item, completed_at: completions[item.id] }
      : item;
  }
  const schedules = data.schedules
    .filter((item) => item.date === date)
    .map(withCompletion)
    .sort(compareSchedules);
  const deadlines = data.tasks
    .filter((item) => item.due_date === date && item.status !== 'done' && !item.archived_at)
    .sort((a, b) => (a.due_time ?? '24:00').localeCompare(b.due_time ?? '24:00'));
  const events = data.events.filter((item) => item.date === date);
  const timed = schedules.filter(isTimed);
  const untimed = schedules.filter((item) => !isTimed(item));
  const detailItem = open?.kind === 'schedule' ? withCompletion(open.item) : null;
  const relatedTask = detailItem?.task_id
    ? data.tasks.find((task) => task.id === detailItem.task_id)
    : null;
  const status = detailItem ? execution(detailItem, detailItem.date, now) : null;

  function toggleExecution(item: Schedule) {
    const current = new Date();
    const next = {
      ...completions,
      [item.id]: execution(item, item.date, current) === 'done' ? null : current.toISOString(),
    };
    setNow(current);
    setCompletions(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Keep the mark available for the current visit.
    }
  }

  return (
    <div className="schedule-page">
      <header className="schedule-title">
        <h1>日程</h1>
        <div className="schedule-week-controls">
          <a className="icon-link" href={scheduleLink(addDays(date, -7))} aria-label="上一周">
            <ChevronLeft />
          </a>
          <a className="icon-link" href={scheduleLink(addDays(date, 7))} aria-label="下一周">
            <ChevronRight />
          </a>
        </div>
      </header>

      <div
        className="schedule-week"
        aria-label="周日历"
        onTouchStart={(event) => {
          swiped.current = false;
          const finger = event.touches[0];
          gesture.current =
            event.touches.length === 1 ? { x: finger.clientX, y: finger.clientY } : null;
        }}
        onTouchCancel={() => {
          gesture.current = null;
        }}
        onTouchEnd={(event) => {
          const start = gesture.current;
          gesture.current = null;
          if (!start || event.touches.length > 0) return;
          const finger = event.changedTouches[0];
          const dx = finger.clientX - start.x;
          if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(finger.clientY - start.y) * 1.4) return;
          swiped.current = true;
          event.preventDefault();
          location.hash = scheduleLink(addDays(date, dx < 0 ? 7 : -7));
        }}
        onClickCapture={(event) => {
          if (!swiped.current || event.detail === 0) return;
          swiped.current = false;
          event.preventDefault();
        }}
      >
        <Crossfade view={week}>
          <div className="schedule-week-grid" role="group" aria-label="选择本周日期">
            {weekdays.map((weekday, index) => (
              <DateCell
                key={weekday}
                weekday={weekday}
                day={addDays(week, index)}
                date={date}
                today={today}
                marks={marks}
              />
            ))}
          </div>
        </Crossfade>
      </div>

      <Crossfade view={date}>
        <div className="schedule-summary">
          <div>
            <p>{dateLabel(date)}</p>
            <span role="status">{workspaceLabel(workspace)}</span>
          </div>
          <h2>
            {schedules.length} 项日程 · {deadlines.length} 项截止
            {events.length ? ` · ${events.length} 项全天` : ''}
          </h2>
          {deadlines.map((item) => (
            <button
              key={item.id}
              type="button"
              className="schedule-deadline"
              onClick={() => setOpen({ kind: 'deadline', item })}
            >
              <span>
                <CircleAlert aria-hidden="true" />
                {date === today ? '今日截止' : '截止'}
              </span>
              <strong>{item.title}</strong>
              <span>
                {item.due_time ? <time dateTime={item.due_time}>{item.due_time}</time> : '未设时间'}
              </span>
            </button>
          ))}
        </div>
        <section className="schedule-agenda" aria-label="当日安排">
          <h2>当日安排</h2>
          {events.map((item) => {
            const Icon = item.kind === 'rest' ? Coffee : CalendarDays;
            return (
              <button
                key={item.id}
                type="button"
                className="schedule-untimed"
                data-kind={item.kind}
                onClick={() => setOpen({ kind: item.kind, item })}
              >
                <Icon aria-hidden="true" />
                <strong>{item.title}</strong>
                <span>{item.kind === 'rest' ? '休息日' : '固定事件'} · 全天</span>
              </button>
            );
          })}
          {untimed.map((item) => (
            <button
              key={item.id}
              type="button"
              className="schedule-untimed"
              onClick={() => setOpen({ kind: 'schedule', item })}
            >
              <CalendarDays aria-hidden="true" />
              <strong>{item.title}</strong>
              <span>
                {scheduleTime(item)} · {executionLabel[execution(item, date, now)]}
              </span>
            </button>
          ))}
          {(timed.length > 0 || date === localDate(now)) && (
            <Timeline rows={timed} date={date} now={now} tasks={data.tasks} onOpen={setOpen} />
          )}
          {schedules.length === 0 && events.length === 0 && (
            <div className="schedule-empty">
              <span>
                <CalendarDays aria-hidden="true" />
              </span>
              <div>
                <strong>当天没有安排</strong>
                <p>{demo ? '可以切换日期查看演示安排。' : '可以切换日期查看其他安排。'}</p>
              </div>
              {demo && date !== sampleDate && (
                <a className="quiet-link" href={scheduleLink(sampleDate)}>
                  查看示例
                </a>
              )}
            </div>
          )}
        </section>
      </Crossfade>

      {active && open && (
        <MobileSheet title={open.item.title} onDismiss={() => setOpen(null)} swipeToClose>
          <dl className="schedule-detail">
            <div>
              <dt>类型</dt>
              <dd>
                {open.kind === 'schedule'
                  ? '日程'
                  : open.kind === 'deadline'
                    ? '截止任务'
                    : open.kind === 'rest'
                      ? '休息日'
                      : '固定事件'}
              </dd>
            </div>
            <div>
              <dt>时间</dt>
              <dd>
                {formatDate(date)} ·{' '}
                {detailItem
                  ? scheduleTime(detailItem)
                  : open.kind === 'deadline'
                    ? (open.item.due_time ?? '未设时间')
                    : '全天'}
              </dd>
            </div>
            {status && (
              <div>
                <dt>执行状态</dt>
                <dd>{executionLabel[status]}</dd>
              </div>
            )}
            {relatedTask && (
              <div>
                <dt>关联任务</dt>
                <dd>
                  {relatedTask.title} · {taskStatus[relatedTask.status]}
                </dd>
              </div>
            )}
          </dl>
          {open.item.notes && <p>{open.item.notes}</p>}
          {demo && detailItem && (
            <button
              className="workbench-detail-button"
              type="button"
              onClick={() => toggleExecution(detailItem)}
            >
              {status === 'done' ? '改为未执行' : '标记日程已执行'}
            </button>
          )}
        </MobileSheet>
      )}
    </div>
  );
}

export function ScheduleMonth({
  date,
  today,
  workspace,
}: {
  date: string;
  today: string;
  workspace: WorkspaceView;
}) {
  const [sampleDate] = useState(() => demoDate(today));
  const sample = useMemo(() => scheduleDemo(sampleDate), [sampleDate]);
  const data = workspace.phase === 'demo' ? sample : (workspace.data ?? emptyWorkspace);
  const marks = useMemo(() => dateMarks(data), [data]);
  const [month, setMonth] = useState(() => `${date.slice(0, 7)}-01`);
  const first = startOfWeek(month);
  function offsetMonth(amount: number) {
    const next = calendarDate(month);
    next.setMonth(next.getMonth() + amount);
    if (next.getFullYear() >= 1900 && next.getFullYear() <= 9999) setMonth(localDate(next));
  }
  return (
    <div className="schedule-page schedule-month-page">
      <header className="schedule-title">
        <h1>月历</h1>
        <a className="quiet-link" href={scheduleLink(today)}>
          今天
        </a>
      </header>
      <div className="schedule-month-heading">
        <button
          className="icon-link"
          type="button"
          aria-label="上个月"
          onClick={() => offsetMonth(-1)}
        >
          <ChevronLeft />
        </button>
        <h2 aria-live="polite">{monthLabel(month)}</h2>
        <button
          className="icon-link"
          type="button"
          aria-label="下个月"
          onClick={() => offsetMonth(1)}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="schedule-month-weekdays" aria-hidden="true">
        {weekdays.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
      <Crossfade view={month}>
        <div className="schedule-month-grid" role="group" aria-label="选择日期">
          {Array.from({ length: 42 }, (_, index) => addDays(first, index)).map((day) => (
            <DateCell
              key={day}
              day={day}
              date={date}
              today={today}
              marks={marks}
              shownMonth={month}
            />
          ))}
        </div>
      </Crossfade>
    </div>
  );
}
