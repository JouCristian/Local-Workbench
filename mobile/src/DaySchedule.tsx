import {useTimelineZoom} from './use-timeline-zoom';
import { AgendaSwipe } from './AgendaSwipe';
import { AllDayStrip, AgendaTabs } from './AgendaViews';
import { onDay } from './agenda-planning';
import { useReminders, scheduleSlot } from './Reminders';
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
import { periodLabels, statusLabels, type Schedule, type Task } from '../../src/domain/model';
import { AgendaWeek } from './AgendaWeek';
import { AgendaCollection } from './AgendaCollection';
import { calendarMotionReduced } from './use-calendar-pager';
import { AgendaDetail, type AgendaEntry as Entry } from './AgendaDetail';
import { MobileSheet } from './MobileSheet';
import { dateLabel, dateMarks, scheduleTone } from './SchedulePage';
import type { EditorTarget } from './ScheduleEditor';
import { emptyWorkspace, workspaceLabel, type WorkspaceView } from './cloud-workspace';
import { scopedDemoKey } from './demo-storage';
import { scheduleLink } from './navigation';
import { demoDate, readScheduleCompletions, scheduleDemo } from './schedule-demo';
import {
  clockLabel,

  hitHeight,
  layoutDay,
  minutesPerDay,
  scheduleCardHeight,

} from './schedule-layout';

const groups = ['morning', 'afternoon', 'evening'] as const;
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
  return item.priority==='high'?(item.urgency==='urgent'?'urgent':'deadline'):item.priority==='low'?'low':'work';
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
  onStages,
  onPlans,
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
  onStages: (id: string, top: number) => void;
  onPlans: (id: string, top: number) => void;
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

  const [list, setList] = useState(false);

  const [open, setOpen] = useState<Entry | null>(null);
  const [menu, setMenu] = useState<'create' | 'library' | null>(null);
  const [notice, setNotice] = useState('');
  const scroll = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const positioned = useRef(new WeakMap<HTMLElement, number>());
  const restoration = useRef(restoredScroll);
  const transitions = useRef<Animation[]>([]);
  const lastRequestedDate = useRef(date);
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const key = scopedDemoKey(`workbench:mobile-schedule-executions:${sampleDate}`, demoUid);
  const [demoCompletions, setDemoCompletions] = useState(() => readScheduleCompletions(key));
  const { marks: reminderMarks } = useReminders();
  const hourHeight=useTimelineZoom(viewport,scopedDemoKey('wb:hour-height',demoUid),clearPress)
  const timelineHeight=hourHeight*24,clockPixels=(t:number)=>t*hourHeight/60
  function readDay(day: string) {
    const schedules = data.schedules
      .filter((item) => onDay(item, day))
      .map((item) =>
        demo && Object.hasOwn(demoCompletions, item.id)
          ? { ...item, completed_at: demoCompletions[item.id] }
          : item,
      )
      .sort(compareSchedules);
    const deadlines = data.tasks.filter((item) => item.due_date === day);
    const events = data.events.filter((item) => item.date === day);
    return { schedules, deadlines, events, timed: layoutDay(schedules, deadlines, day,hourHeight) };
  }

  const visible = readDay(displayedDate);
  const next = displayedDate !== date ? readDay(date) : null;
  const { schedules } = visible;
  const scheduleCount = (next ?? visible).schedules.length;
  const deadlineCount = (next ?? visible).deadlines.length;
  const taskById = useMemo(() => new Map(data.tasks.map((task) => [task.id, task])), [data]);

  function positionDay(panel: HTMLElement, day: string, content: ReturnType<typeof readDay>) {
    const axis = panel.querySelector<HTMLElement>('.agenda-axis');
    if (!axis) return;
    const top =
      axis.offsetTop - (panel.querySelector<HTMLElement>('.all-day-expand')?.offsetHeight ?? 0);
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
    const panel = scroll.current;
    if (!panel) return;
    let frame = 0,
      seeking = false;
    const settle = () => {
      seeking = false;
    };
    const interrupt = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      if (seeking) panel.scrollTo({ top: panel.scrollTop, behavior: 'instant' });
      seeking = false;
    };
    const positionNow = () => {
      setList(false);
      interrupt();
      const axis = panel.querySelector<HTMLElement>('.agenda-axis');
      if (!axis) return;
      const start = panel.scrollTop;
      const target = Math.max(
        0,
        Math.min(
          panel.scrollHeight - panel.clientHeight,
          axis.offsetTop + clockPixels(minute) - Math.min(panel.clientHeight * 0.27, 116),
        ),
      );
      const delta = target - start;
      if (calendarMotionReduced() || Math.abs(delta) < 2) {
        panel.scrollTop = target;
        return;
      }
      // WebKit hands momentum to the scrolling thread. Chromium may commit one
      // extra compositor frame after cancellation, so drive it on the frame clock.
      if (!/Chrome\//.test(navigator.userAgent)) {
        seeking = true;
        panel.scrollTo({ top: target, behavior: 'smooth' });
        return;
      }
      cancelAnimationFrame(frame);
      const duration = Math.min(1000, 460 + Math.sqrt(Math.abs(delta)) * 14);
      let began: number | undefined;
      const tick = (now: number) => {
        began ??= now;
        const t = Math.min(1, (now - began) / duration);
        panel.scrollTop = target - delta * (1 - t) ** 3;
        frame = t < 1 ? requestAnimationFrame(tick) : 0;
      };
      frame = requestAnimationFrame(tick);
    };
    panel.addEventListener('scrollend', settle);
    const events = ['touchstart', 'wheel', 'keydown'];
    for (const type of events) panel.addEventListener(type, interrupt, { passive: true });
    window.addEventListener('workbench:schedule-today', positionNow);
    return () => {
      panel.removeEventListener('scrollend', settle);
      interrupt();
      for (const type of events) panel.removeEventListener(type, interrupt);
      window.removeEventListener('workbench:schedule-today', positionNow);
    };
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

  function untimed(entry: Exclude<Entry, { kind: 'project' }>, detailed = false) {
    const { item, kind } = entry;
    const tone =
      kind === 'schedule'
        ? scheduleTone(entry.item, taskById.get(entry.item.task_id ?? ''))
        : kind === 'deadline'
          ? deadlineTone(entry.item, today, nowLabel)
          : kind;
    const card = (
      <button
        key={item.id}
        type="button"
        className="agenda-untimed"
        data-muted={
          (entry.kind === 'schedule' &&
            ['skip', 'cancel'].includes(reminderMarks[scheduleSlot(entry.item)])) ||
          undefined
        }
        data-tone={tone}
        onClick={() => setOpen(entry)}
      >
        <strong>
          {item.title}
          {detailed && (
            <small>
              {entry.kind === 'schedule'
                ? scheduleTime(entry.item)
                : entry.kind === 'deadline'
                  ? entry.item.due_time || '全天'
                  : '全天'}
            </small>
          )}
        </strong>
        <span>
          {kind === 'schedule'
            ? entry.item.completed_at
              ? '已执行'
              : reminderMarks[scheduleSlot(entry.item)] === 'skip'
                ? '已跳过'
                : reminderMarks[scheduleSlot(entry.item)] === 'cancel'
                  ? '已取消'
                  : '日程'
            : kind === 'deadline'
              ? entry.item.status === 'done'
                ? '已完成'
                : '截止任务'
              : entryNames[kind]}
        </span>
      </button>
    );
    if (
      !detailed ||
      !canWrite ||
      !commit ||
      (entry.kind !== 'schedule' && entry.kind !== 'deadline')
    )
      return card;
    const done =
      entry.kind === 'schedule' ? !!entry.item.completed_at : entry.item.status === 'done';
    const muted =
      entry.kind === 'schedule' &&
      ['skip', 'cancel'].includes(reminderMarks[scheduleSlot(entry.item)]);
    async function update() {
      const now = new Date().toISOString();
      if (entry.kind === 'schedule')
        await commit!([
          {
            table: 'schedules',
            expected: entry.item.updated_at,
            record: { ...entry.item, completed_at: done ? null : now, updated_at: now },
          },
        ]);
      else if (entry.kind === 'deadline')
        await commit!([
          {
            table: 'tasks',
            expected: entry.item.updated_at,
            record: { ...entry.item, status: done ? 'todo' : 'done', updated_at: now },
          },
        ]);
    }
    return (
      <AgendaSwipe
        key={item.id}
        done={done}
        toggle={muted ? undefined : update}
        edit={() =>
          openEditor(
            entry.kind === 'schedule'
              ? { table: 'schedules', item: entry.item }
              : { table: 'tasks', item: entry.item },
          )
        }
      >
        {card}
      </AgendaSwipe>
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
          <AllDayStrip
            items={[
              ...events.map((item) => untimed({ kind: item.kind, item })),
              ...deadlines
                .filter((t) => !t.due_time)
                .map((item) => untimed({ kind: 'deadline', item })),
              ...schedules
                .filter((s) => s.period === 'anytime')
                .map((item) => untimed({ kind: 'schedule', item })),
            ]}
          />
          <div className="agenda-item-layer">
            {groups.map((period) => {
              const group = schedules.filter((item) => item.period === period);
              if (!group.length) return null;
              return (
                <section className="agenda-untimed-group" key={period}>
                  <h3>{periodLabels[period]}</h3>
                  <div>{group.map((item) => untimed({ kind: 'schedule', item }))}</div>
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
            style={{'--hour-size':hourHeight+'px', '--agenda-axis-height': `${timelineHeight}px` } as CSSProperties}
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
                const mark =
                  entry.kind === 'schedule' && !entry.item.completed_at
                    ? reminderMarks[scheduleSlot(entry.item)]
                    : undefined;
                const status =
                  mark === 'skip'
                    ? '已跳过'
                    : mark === 'cancel'
                      ? '已取消'
                      : entry.kind === 'schedule' && entry.item.completed_at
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
                  entry.kind === 'schedule' && entry.item.end_date
                    ? (day !== entry.item.date ? '续 · ' : '') +
                      clockLabel(entry.start) +
                      '–' +
                      clockLabel(entry.end) +
                      (day !== entry.item.end_date ? ' 跨天' : '')
                    : entry.end !== entry.start
                      ? `${clockLabel(entry.start)}–${clockLabel(entry.end)}`
                      : clockLabel(entry.start);
                return (
                  <button
                    type="button"
                    key={entry.item.id}
                    className="agenda-entry"
                    data-tone={tone}
                    data-compact={height < minimum || undefined}
                    data-kind={entry.kind}
                    data-muted={mark === 'skip' || mark === 'cancel' || undefined}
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
                    onClick={() => setOpen(entry)}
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
        <AgendaTabs list={list} change={setList} />
      </div>
      <div className="agenda-views" data-list={list || undefined}>
        <div ref={viewport} className="agenda-timeline" aria-hidden={list} inert={list}>
          {renderTimeline(displayedDate, visible)}
          {next && renderTimeline(date, next, true)}
        </div>
        <div className="agenda-task-pane" aria-hidden={!list} inert={!list}>
          <div key={date} className="agenda-checklist" aria-label="当日安排">
            {(
              [
                [
                  '全天',
                  (next ?? visible).events.map((item) => untimed({ kind: item.kind, item })),
                ],
                [
                  '日程',
                  (next ?? visible).schedules.map((item) =>
                    untimed({ kind: 'schedule', item }, true),
                  ),
                ],
                [
                  '任务截止',
                  (next ?? visible).deadlines.map((item) =>
                    untimed({ kind: 'deadline', item }, true),
                  ),
                ],
              ] as const
            ).map(
              ([label, rows]) =>
                rows.length > 0 && (
                  <section key={label}>
                    <h3>
                      {label}
                      <span>{rows.length}</span>
                    </h3>
                    {rows}
                  </section>
                ),
            )}
            {!scheduleCount && !deadlineCount && !(next ?? visible).events.length && (
              <p className="agenda-empty">当天暂无安排</p>
            )}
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
              projects={
                archiveOpen ? allData.projects.filter((item) => item.archived_at) : data.projects
              }
              onTask={(item) => close(() => setOpen({ kind: 'deadline', item }))}
              onProject={(item) => close(() => setOpen({ kind: 'project', item }))}
            />
          )}
        </MobileSheet>
      )}

      {active && open && (
        <AgendaDetail
          key={open.item.id}
          open={open}
          data={demo ? { ...data, schedules } : data}
          allData={allData}
          commit={canWrite ? commit : undefined}
          demo={demo}
          onDismiss={() => setOpen(null)}
          onEdit={openEditor}
          onStages={(id) => onStages(id, scroll.current?.scrollTop ?? 0)}
          onPlans={(id) => onPlans(id, scroll.current?.scrollTop ?? 0)}
          setNotice={setNotice}
          toggleDemoSchedule={
            demo
              ? (record) => {
                  const next = { ...demoCompletions, [record.id]: record.completed_at ?? null };
                  setDemoCompletions(next);
                  try {
                    localStorage.setItem(key, JSON.stringify(next));
                  } catch {
                    /* Keep this visit usable. */
                  }
                }
              : undefined
          }
        />
      )}
    </section>
  );
}
