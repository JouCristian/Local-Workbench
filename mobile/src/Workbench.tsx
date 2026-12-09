import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDownToLine, Check, ChevronRight, CloudOff, UserRound } from 'lucide-react';
import {
  dayDistance,
  compareSchedules,
  formatDate,
  progress,
  scheduleTime,
  todayTasks,
} from '../../src/domain/dates';
import type { Schedule, Task } from '../../src/domain/model';
import { emptyWorkspace, workspaceLabel, type WorkspaceView } from './cloud-workspace';
import { MobileSheet } from './MobileSheet';
import { scopedDemoKey } from './demo-storage';
import { tabLinks } from './navigation';
import { demoDate } from './schedule-demo';
import { readDemoTaskChanges, workbenchDemo } from './workbench-demo';
import './workbench.css';

export function WorkbenchHeader({
  dateLabel,
  online,
  standalone,
  avatar,
  onOpenProfile,
}: {
  dateLabel: string;
  online: boolean;
  standalone: boolean;
  avatar?: string;
  onOpenProfile: () => void;
}) {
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
        <a href={tabLinks.me} className="workbench-avatar" aria-label="打开个人资料" onClick={(event) => {
          event.preventDefault();
          onOpenProfile();
        }}>
          <span>
            <UserRound aria-hidden="true" />
            {avatar && <img key={avatar} src={avatar} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />}
          </span>
        </a>
      </div>
    </header>
  );
}

type Detail =
  | { kind: 'todos' }
  | { kind: 'deadline' }
  | { kind: 'project' }
  | { kind: 'task'; taskId: string; fromTodos: boolean };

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
    <li className="workbench-task" data-done={done || undefined}>
      {onToggle ? (
        <button
          type="button"
          className="workbench-task-check"
          aria-label={`标记完成：${task.title}`}
          aria-pressed={done}
          onClick={onToggle}
        >
          <span>{done && <Check aria-hidden="true" />}</span>
        </button>
      ) : (
        <span className="workbench-task-check" role="img" aria-label={done ? '已完成' : '未完成'}>
          <span>{done && <Check aria-hidden="true" />}</span>
        </span>
      )}
      <button type="button" className="workbench-row-button" onClick={onOpen}>
        <strong>{task.title}</strong>
        <span className="workbench-row-note">{context}</span>
      </button>
    </li>
  );
}

export function Workbench({
  today,
  active,
  demoUid,
  workspace,
  onOpenSchedule,
}: {
  today: string;
  active: boolean;
  demoUid?: string;
  workspace: WorkspaceView;
  onOpenSchedule: (item: Schedule) => void;
}) {
  // Keep the sample separate from any desktop or account data.
  const storageKey = scopedDemoKey(`workbench:mobile-demo-tasks:${today}`, demoUid);
  const [taskChanges, setTaskChanges] = useState(() => readDemoTaskChanges(storageKey));
  const [detail, setDetail] = useState<Detail | null>(null);
  useLayoutEffect(() => {
    if (!active) setDetail(null);
  }, [active]);
  const demo = workspace.phase === 'demo';
  const sample = useMemo(() => workbenchDemo(today), [today]);
  const data = demo ? sample.data : (workspace.data ?? emptyWorkspace);
  const now = new Date();
  const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const todaySchedules = data.schedules.filter((item) => item.date === today);
  const upcoming = demo
    ? sample.upcoming
    : todaySchedules
        .filter(
          (item) =>
            !item.completed_at &&
            (!item.end_time || item.end_time >= currentTime),
        )
        .sort(compareSchedules)[0];
  const deadline = demo
    ? sample.deadline
    : data.tasks
        .filter((item) => item.status !== 'done' && item.due_date)
        .sort((a, b) =>
          `${a.due_date} ${a.due_time ?? '23:59'}`.localeCompare(
            `${b.due_date} ${b.due_time ?? '23:59'}`,
          ),
        )[0];
  const project = demo
    ? sample.project
    : (data.projects.find((item) =>
        data.tasks.some((task) => task.project_id === item.id && task.status === 'doing'),
      ) ?? data.projects[0]);
  const tasks = todayTasks(data.tasks, data.schedules, today).map(
    (task): Task =>
      !demo || !taskChanges.includes(task.id)
        ? task
        : { ...task, status: task.status === 'done' ? 'todo' : 'done' },
  );
  const completed = tasks.filter(({ status }) => status === 'done').length;
  const dueToday = data.tasks.filter((item) => item.due_date === today && item.status !== 'done').length;
  const projectTasks = project
    ? data.tasks.filter(({ project_id }) => project_id === project.id)
    : [];
  const projectProgress = progress(projectTasks);
  const dueDate = deadline?.due_date ?? today;
  const daysUntilDue = dayDistance(dueDate, today);
  const time = upcoming ? scheduleTime(upcoming) : '';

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

  function taskRows(items: Task[], fromTodos: boolean) {
    return items.map((task) => (
      <TaskRow
        key={task.id}
        task={task}
        context={taskContext(task)}
        onToggle={demo ? () => toggleTask(task.id) : undefined}
        onOpen={() => setDetail({ kind: 'task', taskId: task.id, fromTodos })}
      />
    ));
  }

  let sheet: { title: string; content: ReactNode } | undefined;
  if (detail?.kind === 'todos') {
    sheet = {
      title: '今日待办',
      content: <ul className="workbench-task-list">{taskRows(tasks, true)}</ul>,
    };
  } else if (detail?.kind === 'task' || detail?.kind === 'deadline') {
    const task =
      detail.kind === 'deadline' ? deadline : tasks.find(({ id }) => id === detail.taskId);
    if (task) {
      const canToggle = demo && detail.kind === 'task';
      sheet = {
        title: task.title,
        content: (
          <>
            <p className="workbench-detail-meta">{taskContext(task)}</p>
            {task.due_date && (
              <p>
                截止于 {formatDate(task.due_date, true)}
                {task.due_time && ` · ${task.due_time}`}
              </p>
            )}
            {task.notes && <p>{task.notes}</p>}
            {canToggle && (
              <button
                type="button"
                className="workbench-detail-button"
                onClick={() => toggleTask(task.id)}
              >
                {task.status === 'done' ? '标记为待办' : '标记为完成'}
              </button>
            )}
          </>
        ),
      };
    }
  } else if (detail?.kind === 'project' && project) {
    sheet = {
      title: project.title,
      content: (
        <>
          <p>{project.notes}</p>
          <p className="workbench-detail-meta">
            {projectTasks.filter(({ status }) => status === 'done').length} / {projectTasks.length}{' '}
            个任务已完成 · {projectProgress}%
          </p>
          <progress
            className="workbench-progress"
            aria-label="项目进度"
            max={100}
            value={projectProgress}
          />
          <ul className="workbench-project-tasks" aria-label="接下来的项目任务">
            {projectTasks
              .filter(({ status }) => status !== 'done')
              .map(({ id, title, status }) => (
                <li key={id}>
                  <span>{title}</span>
                  <span>{status === 'doing' ? '进行中' : '待办'}</span>
                </li>
              ))}
          </ul>
        </>
      ),
    };
  }

  return (
    <div className="workbench-home">
      <header className="workbench-today">
        <h1>今天</h1>
        <p className="workbench-demo-label" role="status">{workspaceLabel(workspace)}</p>
      </header>

      <div className="workbench-overview" aria-label="今日概览">
        <dl className="workbench-overview-counts">
          <div><dt>日程</dt><dd>{todaySchedules.length}</dd></div>
          <div><dt>待完成</dt><dd>{tasks.length - completed}</dd></div>
          <div><dt>今日截止</dt><dd>{dueToday}</dd></div>
        </dl>
        {tasks.length > 0 && <div className="workbench-overview-progress">
          <progress className="workbench-progress" aria-label="今日待办完成进度" max={100} value={progress(tasks)} />
          <span aria-live="polite">{completed} / {tasks.length} 已完成</span>
        </div>}
      </div>

      <section className="workbench-section" aria-labelledby="workbench-next-heading">
        <h2 id="workbench-next-heading">接下来</h2>
        {upcoming ? (
          <button
            type="button"
            className="workbench-next workbench-open"
            onClick={() => onOpenSchedule(demo ? { ...upcoming, date: demoDate(today) } : upcoming)}
          >
            <span className="workbench-next-copy">
              <span className="workbench-row-note">{time}</span>
              <strong>{upcoming.title}</strong>
              <span className="workbench-row-note">{upcoming.notes}</span>
            </span>
            <ChevronRight aria-hidden="true" />
          </button>
        ) : (
          <p className="workbench-empty">今天没有待执行的日程</p>
        )}
      </section>

      <section className="workbench-section" aria-labelledby="workbench-todos-heading">
        <div className="workbench-section-heading">
          <h2 id="workbench-todos-heading">今日待办</h2>
          {tasks.length > 0 && (
            <button
              type="button"
              className="workbench-view-all"
              onClick={() => setDetail({ kind: 'todos' })}
            >
              查看全部 <ChevronRight aria-hidden="true" />
            </button>
          )}
        </div>
        {tasks.length ? (
          <ul className="workbench-task-list">{taskRows(tasks.slice(0, 2), false)}</ul>
        ) : (
          <p className="workbench-empty">今天没有待办</p>
        )}
      </section>

      <section className="workbench-section" aria-labelledby="workbench-deadline-heading">
        <h2 id="workbench-deadline-heading">即将截止</h2>
        {deadline ? (
          <button
            type="button"
            className="workbench-deadline workbench-open"
            onClick={() => setDetail({ kind: 'deadline' })}
          >
            <time
              dateTime={dueDate}
              aria-label={formatDate(dueDate)}
              className="workbench-date-badge"
            >
              <span>{Number(dueDate.slice(5, 7))} /</span>
              <b>{dueDate.slice(-2)}</b>
            </time>
            <span className="workbench-row-copy">
              <strong>{deadline.title}</strong>
              <span className="workbench-row-note">
                {daysUntilDue < 0
                  ? `已逾期 ${-daysUntilDue} 天`
                  : daysUntilDue === 0
                    ? '今日截止'
                    : `还剩 ${daysUntilDue} 天`}
              </span>
            </span>
            <ChevronRight aria-hidden="true" />
          </button>
        ) : (
          <p className="workbench-empty">暂无截止任务</p>
        )}
      </section>

      <section className="workbench-section" aria-labelledby="workbench-project-heading">
        <h2 id="workbench-project-heading">正在推进</h2>
        {project ? (
          <div className="workbench-project">
            <button
              type="button"
              className="workbench-open workbench-project-button"
              onClick={() => setDetail({ kind: 'project' })}
            >
              <strong>{project.title}</strong>
              <span className="workbench-row-note">{projectProgress}%</span>
              <ChevronRight aria-hidden="true" />
            </button>
            <progress
              className="workbench-progress"
              aria-label={`${project.title}进度`}
              max={100}
              value={projectProgress}
            />
          </div>
        ) : (
          <p className="workbench-empty">还没有项目</p>
        )}
      </section>

      {active && sheet && (
        <MobileSheet
          title={sheet.title}
          withinTodos={detail?.kind === 'todos' || (detail?.kind === 'task' && detail.fromTodos)}
          onBack={
            detail?.kind === 'task' && detail.fromTodos
              ? () => setDetail({ kind: 'todos' })
              : undefined
          }
          onDismiss={() => setDetail(null)}
        >
          {sheet.content}
        </MobileSheet>
      )}
    </div>
  );
}
