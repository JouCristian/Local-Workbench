import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import type { CalendarEvent, Data } from '../domain/model';
import { compareDeadlines, deadline, type AgendaEntry } from '../presentation/view';
import { EventRow, TaskCheck, TaskScheduleCount } from './Items';
import { ViewSwitch } from './PageTransition';
import { FlexibleAgenda, HourTimeline } from './Timeline';
import type { EditorSpec } from './Editor';
import { appleEase, quickFadeMs, useMotionMode } from './motion';

function DeadlineSlot({ children }: { children: ReactNode }) {
  const mode = useMotionMode();
  const present = useIsPresent();
  const expand = mode === 'full';
  return (
    <motion.div
      className="agenda-deadline-slot"
      inert={!present}
      initial={expand ? { height: 0, opacity: 0, y: -8 } : { opacity: 0 }}
      animate={{ height: 'auto', opacity: 1, y: 0 }}
      exit={expand ? { height: 0, opacity: 0, y: -8 } : { opacity: 0 }}
      transition={{
        duration: expand ? 0.32 : mode === 'fade' ? quickFadeMs / 1000 : 0,
        ease: appleEase,
      }}
    >
      {children}
    </motion.div>
  );
}

export function AgendaDeadlines({
  data,
  date,
  today,
  showDone,
  now,
  edit,
}: {
  data: Data;
  date: string;
  today: boolean;
  showDone: boolean;
  now: Date;
  edit: (spec: EditorSpec) => void;
}) {
  const id = useId();
  const [selection, setSelection] = useState<{ id: string; order: number } | null>(null);
  const tasks = data.tasks
    .filter((task) => task.due_date === date && (showDone || task.status !== 'done'))
    .sort(compareDeadlines);
  const index = Math.max(
    0,
    tasks.findIndex((task) => task.id === selection?.id),
  );
  const task = tasks[index];
  const remaining = tasks.length - 1;
  const heading = today ? '今日截止' : '当日截止';
  const scheduleCount = task
    ? data.schedules.filter((schedule) => schedule.task_id === task.id).length
    : 0;
  const countId = `${id}-${task?.id}-schedule-count`;
  return (
    <AnimatePresence initial={false}>
      {task && (
        <DeadlineSlot key={date}>
          <div className="agenda-deadlines" role="region" aria-label={heading}>
            <ViewSwitch
              viewKey={task.id}
              order={selection?.order}
              layout="viewport"
              className="agenda-deadline-switch"
            >
              <div className="agenda-deadline-item">
                <TaskCheck key={task.id} task={task} />
                <button
                  type="button"
                  className="agenda-deadline-task"
                  onClick={() => edit({ table: 'tasks', record: task })}
                  aria-label={`编辑任务：${task.title}`}
                  aria-describedby={scheduleCount ? countId : undefined}
                  title={task.title}
                >
                  <span className="agenda-deadline-title">{task.title}</span>
                  <span className="agenda-deadline-meta">
                    <span className={`deadline-badge tone-${deadline(task, now).tone}`}>
                      {heading}
                      {task.due_time ? ` ${task.due_time}` : ''}
                    </span>
                    <TaskScheduleCount count={scheduleCount} id={countId} />
                    {scheduleCount === 0 && task.status !== 'done' && <span>待安排</span>}
                    {task.status === 'done' && <span>已完成</span>}
                  </span>
                </button>
              </div>
            </ViewSwitch>
            {remaining > 0 && (
              <button
                type="button"
                className="text-button agenda-deadline-next"
                aria-label={`查看另外 ${remaining} 条`}
                title={`查看另外 ${remaining} 条`}
                onClick={() => {
                  const next = tasks[(index + 1) % tasks.length];
                  setSelection((current) => ({ id: next.id, order: (current?.order ?? 0) + 1 }));
                }}
              >
                <span>查看另外 {remaining} 条</span>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </DeadlineSlot>
      )}
    </AnimatePresence>
  );
}

export function AgendaViewport({
  date,
  today,
  entries,
  events,
  showDone,
  now,
  edit,
  className,
  visitKey,
  children,
}: {
  date: string;
  today: boolean;
  entries: AgendaEntry[];
  events: CalendarEvent[];
  showDone: boolean;
  now: Date;
  edit: (spec: EditorSpec) => void;
  className: string;
  visitKey?: number;
  children?: ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const panes: HTMLElement[] = [];
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      if (parent.hasAttribute('data-present')) panes.push(parent);
    }
    const isActive = () => panes.every((pane) => pane.dataset.present === 'true');
    let active = false;
    let entering = false;
    let frame = 0;
    let timer = 0;
    const center = () => {
      if (!entering || !active || !el.clientHeight) return;
      const marker = el.querySelector('.now-line i')?.getBoundingClientRect();
      if (!marker) return;
      const bounds = el.getBoundingClientRect();
      const scale = bounds.height / el.offsetHeight || 1;
      el.scrollTop +=
        (marker.top + marker.height / 2 - bounds.top) / scale - el.clientTop - el.clientHeight / 2;
    };
    const release = () => {
      entering = false;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
    const measure = () => {
      if (!today || !active) return;
      el.style.setProperty('--agenda-center-space', `${el.clientHeight / 2}px`);
      center();
    };
    const sync = () => {
      const next = isActive();
      if (next === active) return;
      release();
      active = next;
      if (!active) return;
      if (!today) {
        el.scrollTop = 0;
        return;
      }
      entering = true;
      measure();
      frame = requestAnimationFrame(center);
      timer = window.setTimeout(release, 800);
    };
    const mutations = new MutationObserver(sync);
    for (const pane of panes)
      mutations.observe(pane, { attributes: true, attributeFilter: ['data-present'] });
    const resize = new ResizeObserver(measure);
    if (today) resize.observe(el);
    const interactions = ['wheel', 'pointerdown', 'touchstart', 'keydown'];
    for (const event of interactions) el.addEventListener(event, release, { passive: true });
    sync();
    return () => {
      release();
      resize.disconnect();
      mutations.disconnect();
      for (const event of interactions) el.removeEventListener(event, release);
    };
  }, [date, today, visitKey]);

  return (
    <div
      ref={scroll}
      className={`agenda-viewport stable-scroll ${className}`}
      data-agenda-today={today || undefined}
      tabIndex={0}
      aria-label={today ? '今日24小时安排' : '当天时间轴'}
    >
      {events.length > 0 && (
        <div className="day-events">
          {events.map((event) => (
            <EventRow key={event.id} event={event} edit={edit} showDate={false} />
          ))}
        </div>
      )}
      <FlexibleAgenda entries={entries} showDone={showDone} edit={edit} />
      <HourTimeline
        date={date}
        entries={entries}
        showDone={showDone}
        now={now}
        edit={edit}
        fullDay={today}
      />
      {children}
    </div>
  );
}
