import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import {
  CalendarDays,
  Check,
  ChevronRight,
  Flag,
  Folder,
  List,
  Plus,
  SquareCheck,
} from 'lucide-react';
import {
  calendarDate,
  compareSchedules,
  formatDate,
  localDate,
  scheduleTime,
} from '../../src/domain/dates';
import {
  periodLabels,
  statusLabels,
  type CalendarEvent,
  type Schedule,
  type Task,
  type Project,
} from '../../src/domain/model';
import { AgendaWeek } from './AgendaWeek';
import { prefersReducedMotion } from './preferences';
import { MobileSheet } from './MobileSheet';
import { dateLabel, dateMarks, scheduleTone } from './SchedulePage';
import { ScheduleEditor, type EditorTarget } from './ScheduleEditor';
import { emptyWorkspace, workspaceLabel, type WorkspaceView } from './cloud-workspace';
import { scopedDemoKey } from './demo-storage';
import { scheduleLink } from './navigation';
import { demoDate, readScheduleCompletions, scheduleDemo } from './schedule-demo';
import {
  clockLabel,
  clockPixels,
  hitHeight,
  layoutDay,
  minutesPerDay,
  timelineHeight,
} from './schedule-layout';
import type { WorkspaceChange } from './workspace-edit';

type Entry =
  | { kind: 'schedule'; item: Schedule }
  | { kind: 'deadline'; item: Task }
  | { kind: 'project'; item: Project }
  | { kind: 'event' | 'rest'; item: CalendarEvent };

const groups = ['anytime', 'morning', 'afternoon', 'evening'] as const;
const actions = [
  { table: 'schedules', label: '新建日程', icon: CalendarDays },
  { table: 'tasks', label: '新建任务', icon: SquareCheck },
  { table: 'projects', label: '新建项目', icon: Folder },
  { table: 'events', label: '新建特殊日期', icon: Flag },
] as const;
const entryNames = {
  schedule: '日程',
  deadline: '任务',
  project: '项目',
  event: '固定事件',
  rest: '休息日',
};
function isTask(item: Entry['item']): item is Task {
  return 'due_date' in item && 'priority' in item;
}

function useMinute(active: boolean) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!active) return;
    let timer: number;
    function update() {
      const next = new Date();
      setNow(next);
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 60000 - (next.getTime() % 60000));
    }
    update();
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pageshow', update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pageshow', update);
    };
  }, [active]);
  return now;
}

function deadlineTone(item: Task, today: string, time: string) {
  if (item.status === 'done') return 'rest';
  if (
    item.due_date &&
    (item.due_date < today || (item.due_date === today && item.due_time && item.due_time < time))
  )
    return 'urgent';
  return 'deadline';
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
  const sample = useMemo(() => scheduleDemo(sampleDate), [sampleDate]);
  const demo = workspace.phase === 'demo';
  const data = demo ? sample : (workspace.data ?? emptyWorkspace);
  const commit = workspace.commit;
  const canWrite = !!commit && workspace.phase !== 'loading' && workspace.phase !== 'error';
  const marks = useMemo(() => dateMarks(data), [data]);
  const now = useMinute(active);
  const minute = now.getHours() * 60 + now.getMinutes();
  const nowLabel = clockLabel(minute);
  const [scene, setScene] = useState({ date, entering: false });
  const todaySelected = date === localDate(now);
  const timelineToday = scene.date === localDate(now);
  const [open, setOpen] = useState<Entry | null>(null);
  const [menu, setMenu] = useState<'create' | 'library' | null>(null);
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const writePending = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const axis = useRef<HTMLDivElement>(null);
  const positioned = useRef<string | null>(null);
  const userScrolling = useRef(false);
  const untimedLayer = useRef<HTMLDivElement>(null);
  const timedLayer = useRef<HTMLDivElement>(null);
  const scrollAnchor = useRef<{ top: number; date: string } | null>(null);
  const interruptScroll = useRef<(() => void) | null>(null);
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const key = scopedDemoKey(`workbench:mobile-schedule-executions:${sampleDate}`, demoUid);
  const [demoCompletions, setDemoCompletions] = useState(() => readScheduleCompletions(key));
  const schedules = data.schedules
    .filter((item) => item.date === scene.date)
    .map((item) =>
      demo && Object.hasOwn(demoCompletions, item.id)
        ? { ...item, completed_at: demoCompletions[item.id] }
        : item,
    )
    .sort(compareSchedules);
  const deadlines = data.tasks.filter((item) => item.due_date === scene.date);
  const events = data.events.filter((item) => item.date === scene.date);
  const timed = layoutDay(schedules, deadlines);
  const scheduleCount =
    scene.date === date
      ? schedules.length
      : data.schedules.filter((item) => item.date === date).length;
  const deadlineCount =
    scene.date === date
      ? deadlines.length
      : data.tasks.filter((item) => item.due_date === date).length;
  const firstSchedule = timed.find((item) => item.kind === 'schedule');
  const hasUntimed =
    events.length > 0 ||
    schedules.some((item) => item.period !== 'exact') ||
    deadlines.some((item) => !item.due_time);
  const initialMinute = firstSchedule?.start ?? timed[0]?.start ?? (hasUntimed ? null : 480);
  const taskById = useMemo(() => new Map(data.tasks.map((task) => [task.id, task])), [data]);

  function timelineOffset(viewport: HTMLDivElement, timeline: HTMLDivElement) {
    return (
      timeline.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top +
      viewport.scrollTop
    );
  }

  function positionFor(time: number | null, viewport: HTMLDivElement, timeline: HTMLDivElement) {
    if (time === null) return 0;
    const target =
      timelineOffset(viewport, timeline) +
      clockPixels(time) -
      Math.min(viewport.clientHeight * 0.27, 116);
    return Math.max(0, Math.min(target, viewport.scrollHeight - viewport.clientHeight));
  }

  function fadeItems(entering: boolean, done: () => void) {
    const lowMotion =
      prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off';
    const start = { opacity: entering ? 0 : 1, filter: 'blur(0px)' };
    const end = { opacity: entering ? 1 : 0, filter: 'blur(0px)' };
    const frames = lowMotion
      ? [{ opacity: start.opacity }, { opacity: end.opacity }]
      : entering
        ? [{ ...start, filter: 'blur(3px)' }, end]
        : [
            start,
            { opacity: 0.7, filter: 'blur(2.5px)', offset: 0.55 },
            { ...end, filter: 'blur(7px)' },
          ];
    const animations = [untimedLayer.current, timedLayer.current].flatMap((layer) =>
      layer
        ? [
            layer.animate(frames, {
              duration: lowMotion ? 100 : entering ? 460 : 650,
              easing: 'cubic-bezier(.65,0,.35,1)',
              fill: 'both',
            }),
          ]
        : [],
    );
    let cancelled = false;
    Promise.all(animations.map((animation) => animation.finished)).then(
      () => {
        if (!cancelled) done();
      },
      () => {},
    );
    return () => {
      cancelled = true;
      animations.forEach((animation) => animation.cancel());
    };
  }

  useLayoutEffect(() => {
    userScrolling.current = false;
    clearPress();
    setOpen(null);
    setMenu(null);
    setEditor(null);
    setNotice('');
  }, [date, active]);

  useLayoutEffect(() => {
    const viewport = scroll.current;
    const timeline = axis.current;
    if (!active || !viewport || !timeline) return;
    const top = timelineOffset(viewport, timeline);
    const previous = scrollAnchor.current;
    // Preserve the visible hours if the stack of all-day items changes above them.
    if (
      previous &&
      viewport.scrollTop >= previous.top &&
      (previous.date !== scene.date || !scene.entering)
    ) {
      const delta = top - previous.top;
      if (Math.abs(delta) >= 1) viewport.scrollTop += delta;
    }
    scrollAnchor.current = { top, date: scene.date };
  });

  useLayoutEffect(() => {
    if (!active || scene.date === date) return;
    const swapDay = () => setScene({ date, entering: true });
    if (scene.entering) {
      swapDay();
      return;
    }
    return fadeItems(false, swapDay);
  }, [active, date, scene]);

  const waitingForData = workspace.phase === 'loading' && !timelineToday;
  const targetMinute = timelineToday ? minute : initialMinute;
  const destination = useRef(targetMinute);
  useLayoutEffect(() => {
    destination.current = targetMinute;
  }, [targetMinute]);
  useLayoutEffect(() => {
    const viewport = scroll.current;
    const timeline = axis.current;
    if (!active || !viewport || !timeline || scene.date !== date) return;
    if (waitingForData) return;
    if (!scene.entering) {
      if (positioned.current !== date && !userScrolling.current) {
        viewport.scrollTop = positionFor(destination.current, viewport, timeline);
        positioned.current = date;
      }
      return;
    }
    positioned.current = date;
    let stopFade: (() => void) | undefined;
    let frame = 0;
    function reveal() {
      if (stopFade) return;
      cancelAnimationFrame(frame);
      interruptScroll.current = null;
      stopFade = fadeItems(true, () => setScene({ date, entering: false }));
    }
    const target = positionFor(destination.current, viewport, timeline);
    if (userScrolling.current || Math.abs(viewport.scrollTop - target) < 2) {
      reveal();
    } else if (
      prefersReducedMotion() ||
      document.documentElement.dataset.pageTransition === 'off'
    ) {
      viewport.scrollTop = target;
      reveal();
    } else {
      viewport.scrollTo({ top: target, behavior: 'smooth' });
      const limit = performance.now() + 900;
      function waitForPosition(now: number) {
        if (!viewport) return;
        if (Math.abs(viewport.scrollTop - target) < 2 || now >= limit) {
          viewport.scrollTop = target;
          reveal();
        } else {
          frame = requestAnimationFrame(waitForPosition);
        }
      }
      frame = requestAnimationFrame(waitForPosition);
      interruptScroll.current = () => {
        viewport.scrollTo({ top: viewport.scrollTop, behavior: 'instant' });
        reveal();
      };
    }
    return () => {
      if (interruptScroll.current) {
        viewport.scrollTo({ top: viewport.scrollTop, behavior: 'instant' });
        interruptScroll.current = null;
      }
      cancelAnimationFrame(frame);
      stopFade?.();
    };
  }, [active, date, scene, waitingForData]);

  useEffect(() => {
    if (!active || !timelineToday || scene.date !== date || scene.entering) return;
    const positionNow = () => {
      if (!scroll.current || !axis.current) return;
      scroll.current.scrollTo({
        top: positionFor(minute, scroll.current, axis.current),
        behavior:
          prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off'
            ? 'instant'
            : 'smooth',
      });
    };
    window.addEventListener('workbench:schedule-today', positionNow);
    return () => window.removeEventListener('workbench:schedule-today', positionNow);
  }, [active, date, scene, timelineToday, minute]);

  useEffect(() => () => window.clearTimeout(press.current?.timer), []);

  function clearPress() {
    window.clearTimeout(press.current?.timer);
    press.current = null;
  }

  function startPress(event: PointerEvent<HTMLDivElement>) {
    if (
      !canWrite ||
      scene.date !== date ||
      scene.entering ||
      !event.isPrimary ||
      event.button !== 0 ||
      (event.target as Element).closest('button')
    )
      return;
    clearPress();
    const y = event.clientY - event.currentTarget.getBoundingClientRect().top;
    const time = Math.max(
      0,
      Math.min(1435, Math.floor(((y / timelineHeight) * minutesPerDay) / 5) * 5),
    );
    press.current = {
      x: event.clientX,
      y: event.clientY,
      timer: window.setTimeout(() => {
        press.current = null;
        setEditor({ table: 'schedules', time: clockLabel(time) });
      }, 480),
    };
  }

  function showDetail(entry: Entry) {
    setError('');
    setConfirmDelete(false);
    setOpen(entry);
  }

  const liveDetail =
    open &&
    (open.kind === 'schedule'
      ? schedules.find(({ id }) => id === open.item.id)
      : open.kind === 'deadline'
        ? taskById.get(open.item.id)
        : open.kind === 'project'
          ? data.projects.find(({ id }) => id === open.item.id)
          : events.find(({ id }) => id === open.item.id));
  const detail = liveDetail ?? open?.item;
  const task =
    detail &&
    ('task_id' in detail
      ? taskById.get(detail.task_id ?? '')
      : isTask(detail)
        ? detail
        : undefined);
  const project = task && data.projects.find(({ id }) => id === task.project_id);
  const stage = task && data.stages.find(({ id }) => id === task.stage_id);

  async function runChange(change: WorkspaceChange, close?: () => void) {
    if (!commit || writePending.current) return;
    writePending.current = true;
    setBusy(true);
    setError('');
    try {
      await commit([change]);
      close?.();
      setNotice('已同步到云端');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
    } finally {
      setBusy(false);
      writePending.current = false;
    }
  }

  async function saveEditor(changes: WorkspaceChange[]) {
    if (!commit || !canWrite) throw new Error('当前无法写入云端，联网后可重试。');
    await commit(changes);
    setNotice('已保存到云端');
  }

  function untimed(entry: Exclude<Entry, { kind: 'project' }>) {
    const { item, kind } = entry;
    const tone =
      kind === 'schedule'
        ? scheduleTone(entry.item, taskById.get(entry.item.task_id ?? ''))
        : kind === 'deadline'
          ? deadlineTone(entry.item, today, nowLabel)
          : kind;
    return (
      <button
        key={item.id}
        type="button"
        className="agenda-untimed"
        data-tone={tone}
        onClick={() => showDetail(entry)}
      >
        <strong>{item.title}</strong>
        <span>
          {kind === 'schedule'
            ? entry.item.completed_at
              ? '已执行'
              : '日程'
            : kind === 'deadline'
              ? entry.item.status === 'done'
                ? '已完成'
                : '截止任务'
              : entryNames[kind]}
        </span>
      </button>
    );
  }

  return (
    <section className="agenda-page" aria-label="日程">
      <div className="agenda-fixed">
        <AgendaWeek date={date} today={today} marks={marks} />
        <div className="agenda-summary">
          <div>
            <h2>{todaySelected ? '今天' : formatDate(date)}</h2>
            <p>
              {todaySelected
                ? dateLabel(date)
                : calendarDate(date).toLocaleDateString('zh-CN', { weekday: 'long' })}
            </p>
          </div>
          <div className="agenda-summary-meta">
            <strong>
              {scheduleCount} 项日程 · {deadlineCount} 项截止
            </strong>
            <span role="status">
              {(workspace.phase === 'ready' && notice) ||
                (workspace.phase === 'empty' ? '云端空间为空' : workspaceLabel(workspace))}
            </span>
          </div>
          <button
            type="button"
            className="agenda-library"
            aria-label="管理任务与项目"
            onClick={() => setMenu('library')}
          >
            <List aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        ref={scroll}
        className="agenda-scroll"
        onWheel={() => {
          userScrolling.current = true;
          interruptScroll.current?.();
        }}
        onTouchMove={() => {
          userScrolling.current = true;
          interruptScroll.current?.();
        }}
        onKeyDown={(event) => {
          if (
            ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)
          ) {
            userScrolling.current = true;
            interruptScroll.current?.();
          }
        }}
        tabIndex={0}
        aria-label="全天时间轴"
      >
        <div className="agenda-day-content">
          <div
            ref={untimedLayer}
            className="agenda-item-layer"
            data-hidden={scene.entering || undefined}
            inert={scene.date !== date || scene.entering}
          >
            {groups.map((period) => {
              const group = schedules.filter((item) => item.period === period);
              const other =
                period === 'anytime'
                  ? [
                      ...events.map((item) => untimed({ kind: item.kind, item })),
                      ...deadlines
                        .filter((item) => !item.due_time)
                        .map((item) => untimed({ kind: 'deadline', item })),
                    ]
                  : [];
              if (!group.length && !other.length) return null;
              return (
                <section className="agenda-untimed-group" key={period}>
                  <h3>{period === 'anytime' ? '全天' : periodLabels[period]}</h3>
                  <div>
                    {other}
                    {group.map((item) => untimed({ kind: 'schedule', item }))}
                  </div>
                </section>
              );
            })}
            {!schedules.length && !deadlines.length && !events.length && (
              <p className="agenda-empty">{timelineToday ? '今天暂无安排' : '当天暂无安排'}</p>
            )}
          </div>
          <div
            ref={axis}
            className="agenda-axis"
            role="group"
            aria-label="当日时间轴"
            style={{ '--agenda-axis-height': `${timelineHeight}px` } as CSSProperties}
            onPointerDown={startPress}
            onPointerMove={(event) => {
              const gesture = press.current;
              if (gesture && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 9)
                clearPress();
            }}
            onPointerCancel={clearPress}
            onPointerUp={clearPress}
            onPointerLeave={clearPress}
            onContextMenu={(event) => {
              if (canWrite && !(event.target as Element).closest('button')) event.preventDefault();
            }}
          >
            {Array.from({ length: 25 }, (_, hour) => (
              <time className="agenda-hour" key={hour} style={{ top: clockPixels(hour * 60) }}>
                {clockLabel(hour * 60)}
              </time>
            ))}
            <div className="agenda-lanes" aria-hidden="true" />
            <div
              ref={timedLayer}
              className="agenda-item-layer agenda-timed-layer"
              data-hidden={scene.entering || undefined}
              inert={scene.date !== date || scene.entering}
            >
              {timed.map((entry) => {
                const related =
                  entry.kind === 'schedule' && entry.item.task_id
                    ? taskById.get(entry.item.task_id)
                    : undefined;
                const tone =
                  entry.kind === 'deadline'
                    ? deadlineTone(entry.item, today, nowLabel)
                    : scheduleTone(entry.item, related);
                const height = clockPixels(entry.end - entry.start);
                const status =
                  entry.kind === 'schedule' && entry.item.completed_at
                    ? '已执行'
                    : entry.kind === 'schedule' &&
                        timelineToday &&
                        entry.start <= minute &&
                        minute < entry.end
                      ? '进行中'
                      : entry.kind === 'schedule'
                        ? '未执行'
                        : statusLabels[entry.item.status];
                const time =
                  entry.end !== entry.start
                    ? `${clockLabel(entry.start)}–${clockLabel(entry.end)}`
                    : clockLabel(entry.start);
                return (
                  <button
                    type="button"
                    key={entry.item.id}
                    className="agenda-entry"
                    data-tone={tone}
                    data-compact={height < hitHeight || undefined}
                    data-kind={entry.kind}
                    aria-label={`${entry.item.title}，${time}，${status}`}
                    style={
                      {
                        top: clockPixels(entry.start),
                        height: Math.max(height, hitHeight),
                        '--agenda-lane': entry.lane,
                        '--agenda-lane-count': entry.lanes,
                        '--agenda-entry-height': `${height}px`,
                      } as CSSProperties
                    }
                    onClick={() => showDetail(entry)}
                  >
                    <span className="agenda-entry-duration" aria-hidden="true" />
                    <strong>
                      {entry.kind === 'deadline' && '截止 · '}
                      {entry.item.title}
                    </strong>
                    <span>
                      {time}
                      {height >= 66 && <> · {status}</>}
                    </span>
                    {related && height >= 78 && <small>{related.title}</small>}
                  </button>
                );
              })}
              {timelineToday && (
                <div className="schedule-now agenda-now" style={{ top: clockPixels(minute) }}>
                  <time dateTime={nowLabel} aria-label={`现在 ${nowLabel}`}>
                    {nowLabel}
                  </time>
                  <span />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <button
        type="button"
        className="agenda-fab"
        aria-label="快捷创建"
        onClick={() => setMenu('create')}
      >
        <Plus aria-hidden="true" />
      </button>

      {active && menu === 'create' && (
        <MobileSheet title="快捷创建" subtitle={null} onDismiss={() => setMenu(null)} swipeToClose>
          {(close) => (
            <div className="agenda-actions">
              {!canWrite && (
                <p>
                  {demo
                    ? '登录云端账户后可创建真实数据。'
                    : workspace.phase === 'offline'
                      ? '当前离线，联网后可创建。'
                      : '正在等待可用的云端工作空间。'}
                </p>
              )}
              {actions.map(({ label, table, icon: Icon }) => (
                <button
                  key={table}
                  type="button"
                  disabled={!canWrite}
                  onClick={() => close(() => setEditor({ table }))}
                >
                  <Icon aria-hidden="true" />
                  <span>{label}</span>
                  <ChevronRight aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </MobileSheet>
      )}

      {active && menu === 'library' && (
        <MobileSheet
          title="任务与项目"
          subtitle={demo ? '演示数据' : null}
          onDismiss={() => setMenu(null)}
          swipeToClose
        >
          {(close) => (
            <div className="agenda-actions">
              {!data.tasks.length && !data.projects.length && <p>暂无任务或项目</p>}
              {data.projects.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  onClick={() => close(() => showDetail({ kind: 'project', item }))}
                >
                  <Folder aria-hidden="true" />
                  <span>{item.title}</span>
                  <ChevronRight aria-hidden="true" />
                </button>
              ))}
              {data.tasks.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  onClick={() => close(() => showDetail({ kind: 'deadline', item }))}
                >
                  <SquareCheck aria-hidden="true" />
                  <span>{item.title}</span>
                  <ChevronRight aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </MobileSheet>
      )}

      {active && open && detail && (
        <MobileSheet
          title={detail.title}
          subtitle={demo ? '演示数据' : entryNames[open.kind]}
          onDismiss={() => setOpen(null)}
          dismissDisabled={busy}
          swipeToClose
        >
          {(close) => (
            <div className="agenda-detail">
              <dl className="schedule-detail">
                {'period' in detail && (
                  <>
                    <div>
                      <dt>时间</dt>
                      <dd>
                        {formatDate(detail.date)} · {scheduleTime(detail)}
                      </dd>
                    </div>
                    <div>
                      <dt>执行状态</dt>
                      <dd>{detail.completed_at ? '已执行' : '未执行'}</dd>
                    </div>
                  </>
                )}
                {isTask(detail) && (
                  <>
                    <div>
                      <dt>截止</dt>
                      <dd>
                        {detail.due_date ? formatDate(detail.due_date) : '未设'} {detail.due_time}
                      </dd>
                    </div>
                    <div>
                      <dt>任务状态</dt>
                      <dd>{statusLabels[detail.status]}</dd>
                    </div>
                  </>
                )}
                {'kind' in detail && (
                  <div>
                    <dt>日期</dt>
                    <dd>{formatDate(detail.date)} · 全天</dd>
                  </div>
                )}
                {task && open.kind === 'schedule' && (
                  <div>
                    <dt>关联任务</dt>
                    <dd>
                      {task.title} · {statusLabels[task.status]}
                    </dd>
                  </div>
                )}
                {project && (
                  <div>
                    <dt>项目</dt>
                    <dd>{project.title}</dd>
                  </div>
                )}
                {stage && (
                  <div>
                    <dt>阶段</dt>
                    <dd>{stage.title}</dd>
                  </div>
                )}
              </dl>
              {detail.notes && <p className="agenda-notes">{detail.notes}</p>}
              {open.kind === 'project' &&
                data.stages
                  .filter((item) => item.project_id === detail.id)
                  .map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="workbench-detail-button"
                      disabled={!canWrite || busy}
                      onClick={() =>
                        close(() => setEditor({ table: 'stages', item, projectId: detail.id }))
                      }
                    >
                      {item.title} · {formatDate(item.start_date)}–{formatDate(item.end_date)}
                    </button>
                  ))}
              {'period' in detail && (canWrite || demo) && (
                <button
                  type="button"
                  className="workbench-detail-button"
                  disabled={busy}
                  onClick={() => {
                    const record = {
                      ...detail,
                      completed_at: detail.completed_at ? null : new Date().toISOString(),
                      updated_at: new Date().toISOString(),
                    };
                    if (demo) {
                      const next = { ...demoCompletions, [detail.id]: record.completed_at };
                      setDemoCompletions(next);
                      try {
                        localStorage.setItem(key, JSON.stringify(next));
                      } catch {
                        /* current visit only */
                      }
                    } else
                      void runChange({ table: 'schedules', expected: detail.updated_at, record });
                  }}
                >
                  {detail.completed_at ? '改为未执行' : '标记日程已执行'}
                </button>
              )}
              {isTask(detail) && canWrite && (
                <button
                  type="button"
                  className="workbench-detail-button"
                  disabled={busy}
                  onClick={() =>
                    void runChange({
                      table: 'tasks',
                      expected: detail.updated_at,
                      record: {
                        ...detail,
                        status: detail.status === 'done' ? 'todo' : 'done',
                        updated_at: new Date().toISOString(),
                      },
                    })
                  }
                >
                  <Check aria-hidden="true" />
                  {detail.status === 'done' ? '重新打开任务' : '完成任务'}
                </button>
              )}
              {canWrite && (
                <button
                  type="button"
                  className="workbench-detail-button"
                  disabled={busy}
                  onClick={() => {
                    const target: EditorTarget =
                      'period' in detail
                        ? { table: 'schedules', item: detail }
                        : isTask(detail)
                          ? { table: 'tasks', item: detail }
                          : 'kind' in detail
                            ? { table: 'events', item: detail }
                            : { table: 'projects', item: detail };
                    close(() => setEditor(target));
                  }}
                >
                  编辑{entryNames[open.kind]}
                </button>
              )}
              {open.kind === 'project' && canWrite && (
                <button
                  type="button"
                  className="workbench-detail-button"
                  disabled={busy}
                  onClick={() => close(() => setEditor({ table: 'stages', projectId: detail.id }))}
                >
                  新建阶段
                </button>
              )}
              {canWrite && open.kind !== 'project' && (
                <button
                  type="button"
                  className="agenda-delete"
                  disabled={busy}
                  onClick={() => {
                    if (!confirmDelete) {
                      setConfirmDelete(true);
                      return;
                    }
                    const table =
                      'period' in detail ? 'schedules' : isTask(detail) ? 'tasks' : 'events';
                    void runChange({ table, id: detail.id, expected: detail.updated_at }, close);
                  }}
                >
                  {confirmDelete
                    ? isTask(detail)
                      ? '确认删除任务和关联日程'
                      : '确认删除'
                    : '删除'}
                </button>
              )}
              {error && (
                <p role="alert" className="schedule-editor-error">
                  {error}
                </p>
              )}
            </div>
          )}
        </MobileSheet>
      )}
      {active && editor && (
        <ScheduleEditor
          target={editor}
          date={date}
          data={data}
          commit={saveEditor}
          onDismiss={() => setEditor(null)}
        />
      )}
    </section>
  );
}
