import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import { CalendarDays, ChevronRight, Flag, Folder, List, Plus, SquareCheck } from 'lucide-react';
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
import { AgendaCollection } from './AgendaCollection';
import { calendarMotionReduced } from './use-calendar-pager';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';
import { MobileSheet } from './MobileSheet';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import { dateLabel, dateMarks, scheduleTone } from './SchedulePage';
import type { EditorTarget } from './ScheduleEditor';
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
  scheduleCardHeight,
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

const resting = { opacity: 1, transform: 'none' };
function renderedFrame(panel: HTMLElement) {
  const { opacity, transform } = getComputedStyle(panel);
  return { opacity, transform };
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
  onEdit,
  restoredScroll,
  archiveOpen,
  onCloseArchive,
  revealSchedule,
  onRevealSchedule,
}: {
  date: string;
  today: string;
  active: boolean;
  demoUid?: string;
  workspace: WorkspaceView;
  onEdit: (target: EditorTarget, scrollTop: number) => void;
  restoredScroll?: number;
  archiveOpen: boolean;
  onCloseArchive: () => void;
  revealSchedule?: Schedule;
  onRevealSchedule: () => void;
}) {
  const [sampleDate] = useState(() => demoDate(today));
  const sample = useMemo(() => scheduleDemo(sampleDate), [sampleDate]);
  const demo = workspace.phase === 'demo';
  const data = demo ? sample : (workspace.data ?? emptyWorkspace);
  const allData = workspace.allData ?? data;
  const commit = workspace.commit;
  const canWrite = !!commit && workspace.phase !== 'loading' && workspace.phase !== 'error';
  const marks = useMemo(() => dateMarks(data), [data]);
  const now = useMinute(active);
  const minute = now.getHours() * 60 + now.getMinutes();
  const nowLabel = clockLabel(minute);
  const [displayedDate, setDisplayedDate] = useState(date);
  const todaySelected = date === localDate(now);

  const [open, setOpen] = useState<Entry | null>(null);
  const [menu, setMenu] = useState<'create' | 'library' | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const feedback = useSaveFeedback();
  const archiveFeedback = useSaveFeedback(true);
  const deleteFeedback = useSaveFeedback(true);
  const [deletedDetail, setDeletedDetail] = useState<Entry['item']>();
  const [archiveAction, setArchiveAction] = useState<'archive' | 'restore'>();
  const deleted = deletedDetail !== undefined;
  const busy = archiveAction !== undefined || feedback.phase !== null || deleteFeedback.phase !== null;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const writePending = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const positioned = useRef(new WeakMap<HTMLElement, number>());
  const restoration = useRef(restoredScroll);
  const transitions = useRef<Animation[]>([]);
  const lastRequestedDate = useRef(date);
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const key = scopedDemoKey(`workbench:mobile-schedule-executions:${sampleDate}`, demoUid);
  const [demoCompletions, setDemoCompletions] = useState(() => readScheduleCompletions(key));
  function readDay(day: string) {
    const schedules = data.schedules
      .filter((item) => item.date === day)
      .map((item) =>
        demo && Object.hasOwn(demoCompletions, item.id)
          ? { ...item, completed_at: demoCompletions[item.id] }
          : item,
      )
      .sort(compareSchedules);
    const deadlines = data.tasks.filter((item) => item.due_date === day);
    const events = data.events.filter((item) => item.date === day);
    return { schedules, deadlines, events, timed: layoutDay(schedules, deadlines) };
  }

  const visible = readDay(displayedDate);
  const next = displayedDate !== date ? readDay(date) : null;
  const { schedules, events } = visible;
  const scheduleCount = (next ?? visible).schedules.length;
  const deadlineCount = (next ?? visible).deadlines.length;
  const taskById = useMemo(() => new Map(data.tasks.map((task) => [task.id, task])), [data]);

  function positionDay(panel: HTMLElement, day: string, content: ReturnType<typeof readDay>) {
    const axis = panel.querySelector<HTMLElement>('.agenda-axis');
    if (!axis) return;
    const top = axis.offsetTop;
    const earlierTop = positioned.current.get(panel);
    if (earlierTop !== undefined) {
      // Preserve the visible time when sync changes the height of the all-day section.
      if (panel.scrollTop >= earlierTop && top !== earlierTop) panel.scrollTop += top - earlierTop;
    } else if (workspace.phase !== 'loading' || day === localDate(now)) {
      const first = content.timed.find((item) => item.kind === 'schedule') ?? content.timed[0];
      const hasAllDay =
        content.events.length ||
        content.schedules.some((item) => item.period !== 'exact') ||
        content.deadlines.some((item) => !item.due_time);
      const target = day === localDate(now) ? minute : (first?.start ?? (hasAllDay ? null : 480));
      if (!panel.scrollTop)
        panel.scrollTop =
          restoration.current ??
          (target === null
            ? 0
            : top + clockPixels(target) - Math.min(panel.clientHeight * 0.27, 116));
      restoration.current = undefined;
    } else return;
    positioned.current.set(panel, top);
  }

  useLayoutEffect(() => {
    clearPress();
    setOpen(null);
    setMenu(null);
    setNotice('');
  }, [date, active]);

  useLayoutEffect(() => {
    if (!active || !viewport.current) return;
    for (const panel of viewport.current.querySelectorAll<HTMLElement>('[data-agenda-date]')) {
      if (panel.dataset.agendaDate === displayedDate) positionDay(panel, displayedDate, visible);
      else if (next) positionDay(panel, date, next);
    }
  });

  useLayoutEffect(() => {
    const previousRequest = lastRequestedDate.current;
    lastRequestedDate.current = date;
    const stage = viewport.current;
    const base = stage?.querySelector<HTMLElement>('[data-agenda-committed]');
    const incoming = stage?.querySelector<HTMLElement>('[data-agenda-pending]');
    const interrupted = transitions.current.some(
      (animation) => animation.playState === 'running' || animation.pending,
    );
    const from = base ? renderedFrame(base) : resting;
    transitions.current.forEach((animation) => animation.cancel());
    transitions.current = [];
    if (!active || !base || (!incoming && !interrupted)) return;

    const reduced = calendarMotionReduced();
    const direction = date > (date === previousRequest ? displayedDate : previousRequest) ? 1 : -1;
    const shifted = (offset: number, opacity: number) => ({
      opacity,
      transform: reduced ? 'none' : `translate3d(${offset * direction}px,0,0) scale(.985)`,
    });
    const timing = {
      duration: reduced ? 100 : incoming ? 520 : 280,
      easing: 'cubic-bezier(.22,1,.36,1)',
      fill: 'both' as const,
    };
    const animations = incoming
      ? [
          base.animate([from, shifted(24, 0.26)], timing),
          incoming.animate([shifted(-38, 0), resting], timing),
        ]
      : [base.animate([from, resting], timing)];
    transitions.current = animations;
    void Promise.all(animations.map((animation) => animation.finished)).then(
      () => {
        if (transitions.current !== animations) return;
        if (incoming) {
          // Keep the finished frame until React promotes this panel and reveals its cards.
          setDisplayedDate(date);
        } else {
          transitions.current = [];
          animations.forEach((animation) => animation.cancel());
        }
      },
      () => {},
    );
  }, [active, date, displayedDate]);

  useLayoutEffect(
    () => () => {
      transitions.current.forEach((animation) => animation.cancel());
      transitions.current = [];
    },
    [],
  );

  useEffect(() => {
    if (!active || !todaySelected || displayedDate !== date) return;
    const positionNow = () => {
      const panel = scroll.current;
      const axis = panel?.querySelector<HTMLElement>('.agenda-axis');
      if (panel && axis)
        panel.scrollTop =
          axis.offsetTop + clockPixels(minute) - Math.min(panel.clientHeight * 0.27, 116);
    };
    window.addEventListener('workbench:schedule-today', positionNow);
    return () => window.removeEventListener('workbench:schedule-today', positionNow);
  }, [active, todaySelected, minute, displayedDate, date]);

  useEffect(() => () => window.clearTimeout(press.current?.timer), []);

  function clearPress() {
    window.clearTimeout(press.current?.timer);
    press.current = null;
  }

  function openEditor(target: EditorTarget) {
    onEdit(target, scroll.current?.scrollTop ?? 0);
  }

  function startPress(event: PointerEvent<HTMLDivElement>) {
    if (
      !canWrite ||
      displayedDate !== date ||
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
        openEditor({ table: 'schedules', time: clockLabel(time) });
      }, 480),
    };
  }

  function showDetail(entry: Entry) {
    setError('');
    setConfirmDelete(false);
    setDeletedDetail(undefined);
    setOpen(entry);
  }

  useLayoutEffect(() => {
    if (!revealSchedule || revealSchedule.date !== displayedDate || !scroll.current) return;
    const item = schedules.find(({ id }) => id === revealSchedule.id);
    if (!item && workspace.phase === 'loading') return;
    if (item) {
      const panel = scroll.current;
      const card = panel.querySelector(`[data-schedule-id="${CSS.escape(item.id)}"]`);
      if (card) panel.scrollTop += card.getBoundingClientRect().top - panel.getBoundingClientRect().top - 24;
      showDetail({ kind: 'schedule', item });
    }
    onRevealSchedule();
  }, [revealSchedule, displayedDate, schedules, workspace.phase, onRevealSchedule]);

  const archiveTarget = open?.kind === 'deadline'
    ? allData.tasks.find(({ id }) => id === open.item.id)
    : open?.kind === 'project'
      ? allData.projects.find(({ id }) => id === open.item.id)
      : undefined;
  const liveDetail = open?.kind === 'schedule'
    ? schedules.find(({ id }) => id === open.item.id)
    : open?.kind === 'event' || open?.kind === 'rest'
      ? events.find(({ id }) => id === open.item.id)
      : archiveTarget;
  const detail = deletedDetail ?? liveDetail ?? open?.item;
  const archived = archiveAction ? archiveAction === 'restore' : Boolean(archiveTarget?.archived_at);
  const task =
    detail &&
    ('task_id' in detail
      ? taskById.get(detail.task_id ?? '')
      : isTask(detail)
        ? detail
        : undefined);
  const project = task && allData.projects.find(({ id }) => id === task.project_id);
  const stage = task && allData.stages.find(({ id }) => id === task.stage_id);

  async function changeArchive() {
    if (!commit || !archiveTarget || busy || writePending.current) return;
    writePending.current = true;
    setArchiveAction(archived ? 'restore' : 'archive');
    setError('');
    try {
      const now = new Date().toISOString();
      const fields = { archived_at: archived ? null : now, updated_at: now };
      const change: WorkspaceChange = isTask(archiveTarget)
        ? { table: 'tasks', expected: archiveTarget.updated_at, record: { ...archiveTarget, ...fields } }
        : { table: 'projects', expected: archiveTarget.updated_at, record: { ...archiveTarget, ...fields } };
      await archiveFeedback.run(() => commit([change]));
    } catch (cause) {
      setArchiveAction(undefined);
      setError(cause instanceof Error ? cause.message : '归档状态更新失败，请重试。');
    } finally {
      writePending.current = false;
    }
  }

  async function deleteEntry(change: WorkspaceChange, receipt: Entry['item']) {
    if (!commit || writePending.current) return;
    writePending.current = true;
    setError('');
    try {
      await deleteFeedback.run(async () => {
        await commit([change]);
        setDeletedDetail(receipt);
        setNotice('已同步到云端');
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
    } finally {
      writePending.current = false;
    }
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
        data-schedule-id={kind === 'schedule' ? item.id : undefined}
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

  function renderTimeline(day: string, content: ReturnType<typeof readDay>, pending = false) {
    const { schedules, deadlines, events, timed } = content;
    const timelineToday = day === localDate(now);
    return (
      <div
        key={day}
        ref={pending ? undefined : scroll}
        className="agenda-scroll"
        data-agenda-date={day}
        data-agenda-committed={!pending || undefined}
        data-agenda-pending={pending || undefined}
        inert={pending || day !== date}
        tabIndex={-1}
        aria-label="全天时间轴"
      >
        <div className="agenda-day-content">
          <div className="agenda-item-layer">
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
            <div className="agenda-item-layer agenda-timed-layer">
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
                const minimum = entry.kind === 'schedule' ? scheduleCardHeight : hitHeight;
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
                    data-schedule-id={entry.kind === 'schedule' ? entry.item.id : undefined}
                    data-tone={tone}
                    data-compact={height < minimum || undefined}
                    data-kind={entry.kind}
                    aria-label={`${entry.item.title}，${time}，${status}`}
                    style={
                      {
                        top: clockPixels(entry.start),
                        height: Math.max(height, minimum),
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

      <div ref={viewport} className="agenda-timeline">
        {renderTimeline(displayedDate, visible)}
        {next && renderTimeline(date, next, true)}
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
                  onClick={() => close(() => openEditor({ table }))}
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

      {active && (archiveOpen || menu === 'library') && (
        <MobileSheet
          title={archiveOpen ? '归档' : '任务与项目'}
          subtitle={demo ? '演示数据' : null}
          kind="agenda-collection"
          onDismiss={archiveOpen ? onCloseArchive : () => setMenu(null)}
          swipeToClose
        >
          {(close) => (
            <AgendaCollection
              archived={archiveOpen}
              tasks={archiveOpen ? allData.tasks.filter((item) => item.archived_at) : data.tasks}
              projects={archiveOpen ? allData.projects.filter((item) => item.archived_at) : data.projects}
              onTask={(item) => close(() => showDetail({ kind: 'deadline', item }))}
              onProject={(item) => close(() => showDetail({ kind: 'project', item }))}
            />
          )}
        </MobileSheet>
      )}

      {active && open && detail && (
        <MobileSheet
          title={detail.title}
          kind="agenda-detail"
          sizeKey={`${deleted}:${error}`}
          subtitle={demo ? '演示数据' : entryNames[open.kind]}
          onDismiss={() => {
            setOpen(null);
            setArchiveAction(undefined);
          }}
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
              {!archived && open.kind === 'project' &&
                data.stages
                  .filter((item) => item.project_id === detail.id)
                  .map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="workbench-detail-button"
                      disabled={!canWrite || busy}
                      onClick={() =>
                        close(() => openEditor({ table: 'stages', item, projectId: detail.id }))
                      }
                    >
                      {item.title} · {formatDate(item.start_date)}–{formatDate(item.end_date)}
                    </button>
                  ))}
              {!deleted && !archived && ('period' in detail ? canWrite || demo : isTask(detail) && canWrite) && (
                <button
                  type="button"
                  className="workbench-detail-button me-avatar-action"
                  disabled={busy}
                  data-feedback={feedback.phase ?? undefined}
                  aria-label={
                    feedback.phase === 'saving'
                      ? '正在保存…'
                      : feedback.phase
                        ? '已保存'
                        : undefined
                  }
                  onClick={() => {
                    setError('');
                    const currentTime = new Date().toISOString();
                    void feedback
                      .run(async () => {
                        if ('period' in detail) {
                          const record = {
                            ...detail,
                            completed_at: detail.completed_at ? null : currentTime,
                            updated_at: currentTime,
                          };
                          if (demo) {
                            const next = { ...demoCompletions, [detail.id]: record.completed_at };
                            setDemoCompletions(next);
                            try {
                              localStorage.setItem(key, JSON.stringify(next));
                            } catch {
                              // Keep the change for the current visit.
                            }
                          } else {
                            await commit!([
                              { table: 'schedules', expected: detail.updated_at, record },
                            ]);
                          }
                        } else if (isTask(detail)) {
                          await commit!([
                            {
                              table: 'tasks',
                              expected: detail.updated_at,
                              record: {
                                ...detail,
                                status: detail.status === 'done' ? 'todo' : 'done',
                                updated_at: currentTime,
                              },
                            },
                          ]);
                        }
                        if (!demo) setNotice('已同步到云端');
                      })
                      .catch((cause: unknown) =>
                        setError(cause instanceof Error ? cause.message : '操作未完成，请重试。'),
                      );
                  }}
                >
                  <SaveFeedbackContent feedback={feedback}>
                    {'period' in detail
                      ? detail.completed_at
                        ? '改为未执行'
                        : '标记日程已执行'
                      : isTask(detail) && detail.status === 'done'
                        ? '重新打开任务'
                        : '完成任务'}
                  </SaveFeedbackContent>
                </button>
              )}
              {canWrite && !deleted && !archived && (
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
                    close(() => openEditor(target));
                  }}
                >
                  编辑{entryNames[open.kind]}
                </button>
              )}
              {open.kind === 'project' && canWrite && !archived && (
                <button
                  type="button"
                  className="workbench-detail-button"
                  disabled={busy}
                  onClick={() => close(() => openEditor({ table: 'stages', projectId: detail.id }))}
                >
                  新建阶段
                </button>
              )}
              {!deleted && ((canWrite && archiveTarget) || archiveAction) && (
                <button type="button" className="workbench-detail-button me-avatar-action" data-fog-feedback=""
                  data-feedback={archiveFeedback.phase ?? undefined} disabled={busy}
                  aria-label={archiveFeedback.phase === 'saving' ? '正在保存…' : archiveAction ? archived ? '已取消归档' : '已归档' : undefined}
                  onClick={() => void changeArchive()}>
                  <SaveFeedbackContent feedback={archiveFeedback} fog onFinished={() => {
                    close(() => setNotice(archived ? '已取消归档' : '已归档'));
                  }}>
                    {archiveAction ? archived ? '已取消归档' : '已归档' : archived ? '取消归档' : `归档${entryNames[open.kind]}`}
                  </SaveFeedbackContent>
                </button>
              )}
              {(canWrite || deleted) && !archived && open.kind !== 'project' && (
                <button
                  type="button"
                  className="agenda-delete me-avatar-action"
                  data-fog-feedback=""
                  data-feedback={deleteFeedback.phase ?? undefined}
                  data-deleted={deleted || undefined}
                  disabled={busy || deleted}
                  aria-label={deleted && !deleteFeedback.phase ? '已删除' : undefined}
                  onClick={() => setConfirmDelete(true)}
                >
                  <SaveFeedbackContent feedback={deleteFeedback} fog progressLabel="正在删除…">
                    {deleted ? '已删除' : '删除'}
                  </SaveFeedbackContent>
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
      {active && confirmDelete && detail && open && <AssistantDeleteDialog
        kind="agenda"
        title={detail.title}
        headingText={`删除这条${entryNames[open.kind]}？`}
        description={isTask(detail) ? '相关日程也会删除。删除后无法恢复。' : '删除后无法恢复。'}
        onSettled={(confirmed) => {
          setConfirmDelete(false);
          if (!confirmed) return;
          const table = 'period' in detail ? 'schedules' : isTask(detail) ? 'tasks' : 'events';
          void deleteEntry({ table, id: detail.id, expected: detail.updated_at }, detail);
        }}
      />}
    </section>
  );
}
