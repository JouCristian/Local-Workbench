import {BellRing as PointBell} from 'lucide-react'
import {useFocusMode} from './FocusMode';
import {useGrowthData} from './growth-sync';
import {completionDates,statsTasks} from './growth-data';
import {Priority} from './Planning';
import {priorityOrder} from './planning-rules';
import { Activity, ActivityDetailPage } from './Activity';
import type { StatsDetailKind } from './navigation';
import { Dashboard } from './Dashboard';
import type { DeepSeekSession } from './assistant-deepseek';
import { addDays } from '../../src/domain/dates';
import { FlowSwap, Meter } from './FlowSwap';
import { liveSchedule, nextFreeSlot } from './live-schedule';
import { taskTone } from './task-tone';

import { useEffect } from 'react';
import { onDay } from './agenda-planning';
import { ReminderBell, useReminders, scheduleSlot } from './Reminders';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Settings,
  ClipboardList,
  ClipboardCheck,
  ChevronRight,
  CloudOff,
  UserRound,
  CalendarPlus,
  Sparkles,
  Coffee,
  Search,
  Timer,
} from 'lucide-react';
import {
  dayDistance,
  compareSchedules,
  formatDate,
  progress,
  scheduleTime,
  todayTasks,
} from '../../src/domain/dates';
import type { Schedule, Task } from '../../src/domain/model';
import {
  canCommitWorkspace,
  emptyWorkspace,
  workspaceLabel,
  type WorkspaceView,
} from './cloud-workspace';
import { MobileSheet } from './MobileSheet';
import { scopedDemoKey } from './demo-storage';
import { meLinks, workbenchProfileLink } from './navigation';
import { AgendaDetail, type AgendaEntry } from './AgendaDetail';
import type { EditorTarget } from './ScheduleEditor';
import { demoDate, readScheduleCompletions } from './schedule-demo';
import { readDemoTaskChanges, workbenchDemo } from './workbench-demo';
import './workbench.css';

export function WorkbenchHeader({
  dateLabel,
  online,
  standalone,
  avatar,
  onOpenSearch,
}: {
  dateLabel: string;
  online: boolean;
  standalone: boolean;
  avatar?: string;
  onOpenSearch?: () => void;
}) {
  const focus = useFocusMode();
  return (
    <header className="top-nav workbench-top-nav">
      <p>{dateLabel}</p>
      <div>
        {!online && (
          <span className="offline-pill" role="status">
            <CloudOff aria-hidden="true" />
            离线
          </span>
        )}
        {!standalone && (
          <a href="#/install" className="nav-icon-btn" aria-label="安装到主屏幕">
            <ArrowDownToLine aria-hidden="true" />
          </a>
        )}
        {onOpenSearch && (
          <button
            type="button"
            className="nav-icon-btn wb-header-btn wb-search-btn"
            aria-label="全局搜索"
            onClick={onOpenSearch}
          >
            <Search aria-hidden="true" />
          </button>
        )}
        {focus && (
          <button
            type="button"
            className="nav-icon-btn wb-header-btn wb-focus-btn"
            data-active={focus.current ? 'true' : undefined}
            aria-label={focus.current ? '返回专注' : '自由专注'}
            onClick={focus.free}
          >
            <Timer aria-hidden="true" />
            <i className="wb-focus-dot" data-active={focus.current ? 'true' : undefined} aria-hidden="true" />
          </button>
        )}
        <a
          href={meLinks['me-layout'] + '?from=today'}
          className="nav-icon-btn wb-layout-gear"
          aria-label="编辑首页"
        >
          <Settings aria-hidden="true" />
        </a>
        <ReminderBell />
        <a href={workbenchProfileLink} className="workbench-avatar" aria-label="打开个人资料">
          <span>
            <UserRound aria-hidden="true" />
            {avatar && (
              <img
                key={avatar}
                src={avatar}
                fetchPriority="high"
                alt=""
                onError={(event) => {
                  event.currentTarget.hidden = true;
                }}
              />
            )}
          </span>
        </a>
      </div>
    </header>
  );
}

type WorkbenchList = 'todos' | 'deadlines';

function TaskRow({
  task,
  context,
  onToggle,
  onOpen,
}: {
  task: Task;
  context: string;
  onToggle?: () => void;
  onOpen: () => void;
}) {
  const done = task.status === 'done';
  return (
    <li style={{'--pigment':task.tint??undefined} as React.CSSProperties} className="workbench-task wb-tile" data-arrangement="deadline" data-tone={taskTone(task)==='urgent'||task.urgency==='urgent'?'urgent':task.priority==='low'?'low':taskTone(task)} data-done={done || undefined}>
      {onToggle ? (
        <button
          type="button"
          className="workbench-task-check"
          aria-label={`标记完成：${task.title}`}
          aria-pressed={done}
          onClick={onToggle}
        >
          <span>{done ? <ClipboardCheck aria-hidden="true"/> : <ClipboardList aria-hidden="true"/>}</span>
        </button>
      ) : (
        <span className="workbench-task-check" role="img" aria-label={done ? '已完成' : '未完成'}>
          <span>{done ? <ClipboardCheck aria-hidden="true"/> : <ClipboardList aria-hidden="true"/>}</span>
        </span>
      )}
      <button type="button" className="workbench-row-button" onClick={onOpen}>
        <strong>{task.title}</strong>
        <span className="workbench-row-note">{context} <Priority task={task}/></span>
        <ChevronRight className="wb-task-arrow" aria-hidden="true"/>
      </button>
    </li>
  );
}

export function Workbench({
  session,
  statistics,
  statsDetail,
  statsOrigin,
  statsDate,
  today,
  active,
  demoUid,
  workspace,
  onEdit,
  onPlan,
  onStages,
  onPlans,
}: {
  session?: DeepSeekSession | null;
  statistics?: boolean;
  statsDetail?: StatsDetailKind;
  statsOrigin?: 'today' | 'growth';
  statsDate?: string;
  today: string;
  active: boolean;
  demoUid?: string;
  workspace: WorkspaceView;
  onPlan?: (prompt: string) => void;
  onEdit: (target: EditorTarget) => void;
  onStages: (id: string) => void;
  onPlans: (id: string) => void;
}) {
  // Keep the sample separate from any desktop or account data.
  const storageKey = scopedDemoKey(`workbench:mobile-demo-tasks:${today}`, demoUid);
  const [taskChanges, setTaskChanges] = useState(() => readDemoTaskChanges(storageKey));
  const [list, setList] = useState<WorkbenchList | null>(null);
  const [entry, setEntry] = useState<{
    record: AgendaEntry;
    back?: WorkbenchList;
    onBack?: () => void;
    backLabel?: string;
  }>();
  const [notice, setNotice] = useState('');
  const [visit, setVisit] = useState(0);
  const wasActive = useRef(active);
  useLayoutEffect(() => {
    if (active && !wasActive.current) setVisit((v) => v + 1);
    wasActive.current = active;
    if (!active) {
      plan(false);
      setList(null);
      setEntry(undefined);
    }
  }, [active]);
  const demo = workspace.phase === 'demo';
  const sample = useMemo(() => workbenchDemo(today), [today]);
  const sampleDate = demo ? demoDate(today) : today;
  const scheduleKey = scopedDemoKey(`workbench:mobile-schedule-executions:${sampleDate}`, demoUid);
  const [demoCompletions, setDemoCompletions] = useState(() =>
    readScheduleCompletions(scheduleKey),
  );
  const data = useMemo(() => {
    if (!demo) return workspace.data ?? emptyWorkspace;
    return {
      ...sample.data,
      tasks: sample.data.tasks.map(
        (task): Task =>
          taskChanges.includes(task.id)
            ? { ...task, status: task.status === 'done' ? 'todo' : 'done' }
            : task,
      ),
      schedules: sample.data.schedules.map((row) =>
        Object.hasOwn(demoCompletions, row.id)
          ? { ...row, completed_at: demoCompletions[row.id] }
          : row,
      ),
    };
  }, [demo, workspace.data, sample, taskChanges, demoCompletions]);
  const [, tick] = useState(0);
  const [planning, plan] = useState(false);
  useEffect(() => {
    if (!active) return;
    let timer:number
    const update=()=>{
      window.clearTimeout(timer)
      if(document.hidden)return
      tick(n=>n+1)
      timer=window.setTimeout(update,60000-Date.now()%60000+10)
    }
    update()
    document.addEventListener('visibilitychange',update)
    return ()=>{
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [active]);
  const now = new Date();
  const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const { marks,open:openReminders } = useReminders();
  const tomorrowDate = addDays(today, 1);
  const available=useMemo(()=>data.schedules.filter(item=>!['skip','cancel'].includes(marks[scheduleSlot(item)])),[data.schedules,marks])
  const todaySchedules=useMemo(()=>available.filter(item=>!item.reminder&&onDay(item,today)),[available,today,marks])
  const { live, percent } = liveSchedule(demo ? [] : todaySchedules, now);
  const upcomingSchedule =
    live ??
    (demo
      ? todaySchedules.find(({ id, completed_at }) => id === sample.upcoming.id && !completed_at)
      : todaySchedules
          .filter(
            (item) =>
              !item.completed_at &&
              (item.end_date && item.end_date > today
                ? '24:00'
                : (item.end_time ??
                  (item.period === 'morning'
                    ? '12:00'
                    : item.period === 'afternoon'
                      ? '18:00'
                      : '24:00'))) > currentTime,
          )
          .sort(compareSchedules)[0]);
  const points=useMemo(()=>available.filter(s=>s.reminder&&!s.completed_at&&s.date===today&&marks[scheduleSlot(s)]!=='ignore').sort((a,b)=>a.start_time!.localeCompare(b.start_time!)),[available,today])
  const due=points.filter(s=>s.start_time!<=currentTime)
  const point=due.at(-1)??points[0]
  const upcoming=!live&&point&&(due.length||!upcomingSchedule?.start_time||point.start_time!<=upcomingSchedule.start_time)?point:upcomingSchedule
  const deadlines = data.tasks
    .filter((item) => item.status !== 'done' && item.due_date)
    .sort((a, b) => a.due_date===b.due_date?priorityOrder(a,b):
      `${a.due_date} ${a.due_time ?? '23:59'}`.localeCompare(
        `${b.due_date} ${b.due_time ?? '23:59'}`,
      ),
    );
  const projectsInProgress = new Set(
    data.tasks.filter(({ status }) => status === 'doing').map(({ project_id }) => project_id),
  );
  const projects = demo
    ? [sample.project]
    : [...data.projects].sort(
        (a, b) => Number(projectsInProgress.has(b.id)) - Number(projectsInProgress.has(a.id)),
      );
  const tasksByProject = new Map<string, Task[]>();
  for (const task of (workspace.allData ?? data).tasks) {
    if (!task.project_id) continue;
    const group = tasksByProject.get(task.project_id) ?? [];
    group.push(task);
    tasksByProject.set(task.project_id, group);
  }
  const tasks = todayTasks(
    data.tasks,
    todaySchedules.map((s) => (s.date === today ? s : { ...s, date: today })),
    today,
  ).sort(priorityOrder);
  const pendingTasks=tasks.filter(task=>task.status!=='done');
  const time = upcoming ? scheduleTime(upcoming) : '';
  const canWrite = canCommitWorkspace(workspace) ? workspace.commit : undefined;
  const showEntry = (
    record: AgendaEntry,
    back?: WorkbenchList,
    onBack?: () => void,
    backLabel?: string,
  ) => setEntry({ record, back, onBack, backLabel });

  const free = workspace.data || demo ? nextFreeSlot(available, today, now) : null;
  const booked=new Set(todaySchedules.map(s=>s.task_id));
  const fit=free?data.tasks.filter(t=>t.status!=='done'&&!booked.has(t.id)&&t.estimated_minutes&&Number(t.estimated_minutes)<=free.minutes).sort(priorityOrder)[0]:undefined
  function taskContext(task: Task) {
    return [
      data.projects.find(({ id }) => id === task.project_id)?.title,
      data.stages.find(({ id }) => id === task.stage_id)?.title,
    ]
      .filter(Boolean)
      .join(' · ');
  }

  function toggleTask(taskId: string) {
    const next = taskChanges.includes(taskId)
      ? taskChanges.filter((id) => id !== taskId)
      : [...taskChanges, taskId];
    setTaskChanges(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // The demo stays usable when browser storage is unavailable.
    }
  }

  function taskRows(items: Task[], onOpen: (item: Task) => void) {
    return items.map((task) => (
      <TaskRow
        key={task.id}
        task={task}
        context={taskContext(task)}
        onToggle={demo ? () => toggleTask(task.id) : undefined}
        onOpen={() => onOpen(task)}
      />
    ));
  }

  function deadlineRow(item: Task, onOpen: () => void) {
    const date = item.due_date!;
    const days = dayDistance(date, today);
    return (
      <button
        key={item.id}
        type="button"
        style={{'--pigment':item.tint??undefined} as React.CSSProperties} className="workbench-deadline workbench-open wb-tile" data-arrangement="deadline"
        data-tone={days < 0 || taskTone(item)==='urgent'||item.urgency==='urgent' ? 'urgent' : 'deadline'}
        onClick={onOpen}
      >
        <time dateTime={date} aria-label={formatDate(date)} className="workbench-date-badge">
          <span>{Number(date.slice(5, 7))}月</span>
          <b>{date.slice(-2)}</b>
        </time>
        <span className="workbench-row-copy">
          <strong>{item.title}</strong>
          <span className="workbench-row-note">
            <Priority task={item}/>{days < 0 ? `已逾期 ${-days} 天` : days === 0 ? '今日截止' : `还剩 ${days} 天`}
            {item.due_time && ` · ${item.due_time}`}
          </span>
        </span>
        <ChevronRight aria-hidden="true" />
      </button>
    );
  }

  function toggleDemoSchedule(record: Schedule) {
    const next = { ...demoCompletions, [record.id]: record.completed_at ?? null };
    setDemoCompletions(next);
    try {
      localStorage.setItem(scheduleKey, JSON.stringify(next));
    } catch {
      /* Keep this visit usable. */
    }
  }

  const version=useGrowthData(active?demoUid:undefined,workspace.syncedAt);
  const stamps=useMemo(()=>demoUid?completionDates(demoUid):{},[version,demoUid]);
  const detailSheet = active && entry && (
    <AgendaDetail
      key={entry.record.item.id}
      open={entry.record}
      data={data}
      allData={workspace.allData}
      commit={canWrite}
      demo={demo}
      onDismiss={() => setEntry(undefined)}
      onBack={entry.onBack ?? (entry.back ? () => setList(entry.back!) : undefined)}
      backLabel={
        entry.backLabel ?? (entry.back === 'deadlines' ? '返回截止列表' : '返回待办')
      }
      onEdit={onEdit}
      onStages={onStages}
      onPlans={onPlans}
      onPlan={onPlan}
      setNotice={setNotice}
      toggleDemoSchedule={demo ? toggleDemoSchedule : undefined}
      toggleDemoTask={demo ? toggleTask : undefined}
    />
  );
  const readStatsDay = (day: string) => {
    const events = data.schedules.filter(
      (s) => !s.reminder&&onDay(s, day) && !['skip', 'cancel'].includes(marks[scheduleSlot(s)]),
    );
    const all = workspace.allData?.tasks ?? data.tasks;
    return { events, tasks: statsTasks(all, events, day, stamps) };
  };
  if (statsDetail)
    return (
      <>
        <ActivityDetailPage
          kind={statsDetail}
          day={statsDate ?? today}
          today={today}
          uid={demoUid}
          version={version}
          records={readStatsDay(statsDate ?? today)}
          allData={workspace.allData ?? data}
          onOpenSchedule={(item, back) =>
            showEntry({ kind: 'schedule', item }, undefined, back, back ? '返回专注时段' : undefined)
          }
          onOpenTask={(item, back) =>
            showEntry({ kind: 'deadline', item }, undefined, back, back ? '返回专注时段' : undefined)
          }
        />
        {detailSheet}
      </>
    );
  if (statistics)
    return (
      <>
        <Activity
          version={version}
          uid={demoUid}
          today={today}
          initialDate={statsDate}
          origin={statsOrigin}
          allData={workspace.allData ?? data}
          read={readStatsDay}
        />
        {detailSheet}
      </>
    );
  return (
    <div className="workbench-home">
      <header className="workbench-today">
        <h1>今天</h1>
        {workspace.retry ? (
          <button
            type="button"
            className="workbench-demo-label workbench-sync-trigger"
            data-pending={(workspace.pendingCount ?? 0) > 0 || undefined}
            role="status"
            onClick={() => workspace.retry?.()}
          >
            {workspaceLabel(workspace)}
          </button>
        ) : (
          <p className="workbench-demo-label" role="status">
            {workspaceLabel(workspace)}
          </p>
        )}
      </header>

      <Dashboard version={version}
        day={today}
        uid={demoUid}
        active={active}
        session={session}
        ready={!!workspace.data || demo}
        now={now}
        events={todaySchedules}
        tasks={statsTasks(workspace.allData?.tasks??data.tasks,todaySchedules,today,stamps)}
        populated={{tasks: pendingTasks.length > 0, deadlines: deadlines.length > 0, projects: projects.length > 0}}
        upcoming={upcoming}
        live={!!live}
        tomorrow={data.schedules.filter(
          (s) =>
            !s.reminder&&onDay(s, tomorrowDate) &&
            !s.completed_at &&
            !['skip', 'cancel'].includes(marks[scheduleSlot(s)]),
        )}
        dueTomorrow={deadlines.filter((t) => t.due_date === tomorrowDate)}
        actions={{
          brief:onPlan&&<button className="plan-now" onClick={()=>onPlan('帮我把今天剩余时间安排好，生成日程预览')}><Sparkles/>规划今天</button>,
          tasks: tasks.length > 0 && (
            <button type="button" className="workbench-view-all" onClick={() => setList('todos')}>
              查看全部 <ChevronRight aria-hidden="true" />
            </button>
          ),
          deadlines: deadlines.length > 1 && (
            <button
              type="button"
              className="workbench-view-all"
              aria-label="查看全部截止任务"
              onClick={() => setList('deadlines')}
            >
              查看全部 <ChevronRight aria-hidden="true" />
            </button>
          ),
        }}
        blocks={{
          next: (
            <section className="workbench-section">
              <FlowSwap identity={(upcoming?.id ?? 'empty') + (live ? '-live' : upcoming?.reminder&&due.length?'-due':'-next')}>
                {upcoming ? (
                  <button
                    type="button"
                    className="workbench-next workbench-open"
                    key={upcoming.id} style={{'--pigment':upcoming.tint??undefined} as React.CSSProperties}
                    data-arrangement="schedule" data-live={!!live||undefined}
                    data-point={upcoming.reminder?(due.length?'待处理':upcoming.snoozed?'已稍后提醒':'待提醒'):undefined}
                    data-tone={live ? 'event' : 'work'}
                    onClick={() => showEntry({ kind: 'schedule', item: upcoming })}
                  >
                    {upcoming.reminder&&<span className="wb-coffee"><PointBell size={22}/></span>}
                    <span className="workbench-next-copy">
                      <span className="workbench-row-note">{upcoming.reminder&&'提醒事项 · '}{time}</span>
                      <strong>{upcoming.title}</strong>
                      {live && (
                        <span className="wb-live">
                          <Meter key={visit} live label="日程已进行" value={percent} />
                          {percent}%
                        </span>
                      )}
                      {upcoming.notes&&<span className="workbench-row-note">{upcoming.notes}</span>}
                    </span>
                    <ChevronRight aria-hidden="true" />
                  </button>
                ) : (
                  <p className="workbench-empty">今天没有待执行的日程</p>
                )}
                <FlowSwap identity={point&&live?point.id:due.length>1?'pending':'none'}>
                {point&&live?<button style={{'--pigment':point.tint??undefined} as React.CSSProperties} className="point-strip" data-arrangement="schedule" data-point={due.length?'待处理':point?.snoozed?'已稍后提醒':'待提醒'} onClick={()=>due.length>1?openReminders():showEntry({kind:'schedule',item:point})}><PointBell size={16}/><strong>{point.start_time} · {point.title}</strong>{due.length>1&&<small>共 {due.length} 项</small>}<ChevronRight size={15}/></button>:due.length>1?<button className="point-strip" data-arrangement="schedule" data-point={due.length?'待处理':point?.snoozed?'已稍后提醒':'待提醒'} onClick={openReminders}>另有 {due.length-1} 项待处理提醒<ChevronRight size={15}/></button>:null}
                </FlowSwap>
                <FlowSwap identity={notice}>
                  {notice && (
                    <p className="workbench-detail-meta" role="status">
                      {notice}
                    </p>
                  )}
                </FlowSwap>
              </FlowSwap>
            </section>
          ),
          free: free && (
            <section className="workbench-section">
              <button className="wb-free workbench-next workbench-open" onClick={() => plan(true)}>
                <span className="wb-coffee">
                  <Coffee aria-hidden="true" />
                </span>
                <span className="workbench-next-copy">
                  <strong>
                    {free.start} – {free.end==='24:00'?'次日 00:00':free.end}
                  </strong>
                  <span className="workbench-row-note">
                    可安排 {free.minutes >= 60 ? Math.floor(free.minutes / 60) + ' 小时 ' : ''}
                    {free.minutes % 60 ? (free.minutes % 60) + ' 分钟' : ''}
                  </span>{fit&&<span className="workbench-row-note">推荐 · {fit.title} · {fit.estimated_minutes} 分钟</span>}
                </span>
                <ChevronRight aria-hidden="true" />
              </button>
            </section>
          ),
          tasks: (
            <section className="workbench-section">
              {pendingTasks.length ? (
                <ul className="workbench-task-list">
                  {taskRows(pendingTasks.slice(0, 2), (item) => showEntry({ kind: 'deadline', item }))}
                </ul>
              ) : (
                <p className="workbench-empty">今天没有待办</p>
              )}
            </section>
          ),
          deadlines: (
            <section className="workbench-section">
              {deadlines[0] ? (
                deadlineRow(deadlines[0], () => showEntry({ kind: 'deadline', item: deadlines[0] }))
              ) : (
                <p className="workbench-empty">暂无截止任务</p>
              )}
            </section>
          ),
          projects: (
            <section className="workbench-section">
              {projects.length ? (
                projects.map((project) => {
                  const percent = progress(tasksByProject.get(project.id) ?? []);
                  return (
                    <div className="workbench-project" key={project.id}>
                      <button
                        type="button"
                        className="workbench-open workbench-project-button"
                        onClick={() => showEntry({ kind: 'project', item: project })}
                      >
                        <strong>{project.title}</strong>
                        <span className="workbench-row-note">{percent}%</span>
                        <ChevronRight aria-hidden="true" />
                      </button>
                      <Meter key={visit} label={`${project.title}进度`} value={percent} />
                    </div>
                  );
                })
              ) : (
                <p className="workbench-empty">还没有项目</p>
              )}
            </section>
          ),
        }}
      />
      {planning && free && (
        <MobileSheet
          title="安排空闲时间"
          subtitle={
            today +
            ' · ' +
            free.start +
            ' – ' +
            (free.end==='24:00'?'次日 00:00':free.end) +
            (todaySchedules.some((s) => !s.completed_at && s.period === 'anytime')
              ? ' · 未扣除全天事项'
              : '')
          }
          onDismiss={() => plan(false)}
        >
          {(close) => (
            <div className="wb-plan">
              {fit&&<button onClick={()=>close(()=>{const [h,m]=free.start.split(':').map(Number);const end=h*60+m+Number(fit.estimated_minutes);onEdit({table:'schedules',time:free.start,endTime:String(Math.floor(end/60)).padStart(2,'0')+':'+String(end%60).padStart(2,'0'),taskId:fit.id})})}><CalendarPlus/>{fit.title} · {fit.estimated_minutes} 分钟<ChevronRight/></button>}
              <button
                onClick={() =>
                  close(() => onEdit({ table: 'schedules', time: free.start, endTime: free.end }))
                }
              >
                <CalendarPlus />
                自由安排
                <ChevronRight />
              </button>
              <button
                onClick={() =>
                  close(() =>
                    onPlan?.(
                      '请结合我的工作台任务、优先级和截止时间，帮我规划 ' +
                        today +
                        ' ' +
                        free.start +
                        '–' +
                        (free.end==='24:00'?'次日 00:00':free.end) +
                        ' 的空闲时间。请避开已有安排，给出可确认的日程草稿。',
                    ),
                  )
                }
              >
                <Sparkles />
                AI 帮忙规划
                <ChevronRight />
              </button>
            </div>
          )}
        </MobileSheet>
      )}
      {active && list && (
        <MobileSheet
          title={list === 'todos' ? '今日待办' : '即将截止'}
          subtitle={demo ? '演示数据' : null}
          swipeToClose
          onDismiss={() => setList(null)}
        >
          {(close) => {
            const view = list;
            const openTask = (item: Task) =>
              close(() => showEntry({ kind: 'deadline', item }, view));
            return view === 'todos' ? (
              <ul className="workbench-task-list">{taskRows(tasks, openTask)}</ul>
            ) : (
              <div>{deadlines.map((item) => deadlineRow(item, () => openTask(item)))}</div>
            );
          }}
        </MobileSheet>
      )}
      {detailSheet}
    </div>
  );
}
