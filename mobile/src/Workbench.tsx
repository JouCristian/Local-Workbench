import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownToLine,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  UserRound,
  X,
} from 'lucide-react';
import {
  dayDistance,
  formatDate,
  progress,
  scheduleTime,
  todayTasks,
} from '../../src/domain/dates';
import type { Task } from '../../src/domain/model';
import { tabLinks } from './navigation';
import { workbenchDemo } from './workbench-demo';
import './workbench.css';

export function WorkbenchHeader({
  dateLabel,
  online,
  standalone,
}: {
  dateLabel: string;
  online: boolean;
  standalone: boolean;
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
        <a href={tabLinks.me} className="workbench-avatar" aria-label="我的">
          <span>
            <UserRound aria-hidden="true" />
          </span>
        </a>
      </div>
    </header>
  );
}

type Detail =
  | { kind: 'todos' }
  | { kind: 'schedule' }
  | { kind: 'deadline' }
  | { kind: 'project' }
  | { kind: 'task'; taskId: string; fromTodos: boolean };

function savedTaskChanges(key: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function TaskRow({
  task,
  context,
  onToggle,
  onOpen,
}: {
  task: Task;
  context: string;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const done = task.status === 'done';
  return (
    <li className="workbench-task" data-done={done || undefined}>
      <button
        type="button"
        className="workbench-task-check"
        aria-label={`标记完成：${task.title}`}
        aria-pressed={done}
        onClick={onToggle}
      >
        <span>{done && <Check aria-hidden="true" />}</span>
      </button>
      <button type="button" className="workbench-row-button" onClick={onOpen}>
        <strong>{task.title}</strong>
        <span className="workbench-row-note">{context}</span>
      </button>
    </li>
  );
}

function WorkbenchSheet({
  title,
  children,
  withinTodos,
  onBack,
  onDismiss,
}: {
  title: string;
  children: ReactNode;
  withinTodos: boolean;
  onBack?: () => void;
  onDismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const titleHeading = useRef<HTMLHeadingElement>(null);
  const [closing, setClosing] = useState(false);

  useLayoutEffect(() => {
    const element = dialog.current;
    const heading = titleHeading.current;
    if (!element || !heading) return;
    if (!element.open) {
      heading.setAttribute('autofocus', '');
      element.showModal();
    }
    heading.focus({ preventScroll: true });
  }, [title]);

  function dismiss() {
    if (closing || !panel.current) return;
    const { transform, opacity } = getComputedStyle(panel.current);
    panel.current.style.setProperty('--workbench-exit-transform', transform);
    panel.current.style.setProperty('--workbench-exit-opacity', opacity);
    if (scrim.current) {
      scrim.current.style.setProperty(
        '--workbench-exit-opacity',
        getComputedStyle(scrim.current).opacity,
      );
    }
    setClosing(true);
  }

  return createPortal(
    <dialog
      ref={dialog}
      className="workbench-sheet"
      aria-labelledby="workbench-sheet-title"
      data-closing={closing || undefined}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div ref={scrim} className="workbench-sheet-scrim" aria-hidden="true" />
      <div
        ref={panel}
        className="workbench-sheet-panel"
        data-todo-flow={withinTodos || undefined}
        onAnimationEnd={(event) => {
          if (!closing || event.currentTarget !== event.target) return;
          dialog.current?.close();
          onDismiss();
        }}
      >
        <header className="workbench-sheet-heading">
          <div className="workbench-sheet-title">
            <p>演示数据</p>
            <h2 id="workbench-sheet-title" ref={titleHeading} tabIndex={-1}>
              {title}
            </h2>
          </div>
          <div className="workbench-sheet-actions">
            {onBack && (
              <button
                type="button"
                aria-label="返回待办"
                className="workbench-sheet-action"
                onClick={onBack}
              >
                <span>
                  <ChevronLeft aria-hidden="true" />
                </span>
              </button>
            )}
            <button
              type="button"
              className="workbench-sheet-action workbench-sheet-close"
              aria-label="关闭详情"
              onClick={dismiss}
            >
              <span>
                <X aria-hidden="true" />
              </span>
            </button>
          </div>
        </header>
        <div key={title} className="workbench-sheet-content" data-step={withinTodos || undefined}>
          {children}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

export function Workbench({ today, active }: { today: string; active: boolean }) {
  // Keep the sample separate from any desktop or account data.
  const storageKey = `workbench:mobile-demo-tasks:${today}`;
  const [taskChanges, setTaskChanges] = useState(() => savedTaskChanges(storageKey));
  const [detail, setDetail] = useState<Detail | null>(null);
  useLayoutEffect(() => {
    if (!active) setDetail(null);
  }, [active]);
  const { data, upcoming, deadline, project } = useMemo(() => workbenchDemo(today), [today]);
  const tasks = todayTasks(data.tasks, data.schedules, today).map(
    (task): Task =>
      !taskChanges.includes(task.id)
        ? task
        : { ...task, status: task.status === 'done' ? 'todo' : 'done' },
  );
  const completed = tasks.filter(({ status }) => status === 'done').length;
  const projectTasks = data.tasks.filter(({ project_id }) => project_id === project.id);
  const projectProgress = progress(projectTasks);
  const dueDate = deadline.due_date ?? today;
  const daysUntilDue = dayDistance(dueDate, today);
  const time = scheduleTime(upcoming);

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
        onToggle={() => toggleTask(task.id)}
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
  } else if (detail?.kind === 'schedule') {
    sheet = {
      title: upcoming.title,
      content: (
        <>
          <p className="workbench-detail-meta">
            {formatDate(upcoming.date)} · {time}
          </p>
          <p>{upcoming.notes}</p>
        </>
      ),
    };
  } else if (detail?.kind === 'task' || detail?.kind === 'deadline') {
    const task =
      detail.kind === 'deadline' ? deadline : tasks.find(({ id }) => id === detail.taskId);
    if (task) {
      const canToggle = detail.kind === 'task';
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
  } else if (detail?.kind === 'project') {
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
        <div>
          <p aria-live="polite">
            {completed} / {tasks.length} 已完成
          </p>
          <p className="workbench-demo-label">演示数据</p>
        </div>
      </header>

      <section className="workbench-section" aria-labelledby="workbench-next-heading">
        <h2 id="workbench-next-heading">接下来</h2>
        <button
          type="button"
          className="workbench-next workbench-open"
          onClick={() => setDetail({ kind: 'schedule' })}
        >
          <span className="workbench-next-copy">
            <span className="workbench-row-note">{time}</span>
            <strong>{upcoming.title}</strong>
            <span className="workbench-row-note">{upcoming.notes}</span>
          </span>
          <ChevronRight aria-hidden="true" />
        </button>
      </section>

      <section className="workbench-section" aria-labelledby="workbench-todos-heading">
        <div className="workbench-section-heading">
          <h2 id="workbench-todos-heading">今日待办</h2>
          <button
            type="button"
            className="workbench-view-all"
            onClick={() => setDetail({ kind: 'todos' })}
          >
            查看全部 <ChevronRight aria-hidden="true" />
          </button>
        </div>
        <ul className="workbench-task-list">{taskRows(tasks.slice(0, 2), false)}</ul>
      </section>

      <section className="workbench-section" aria-labelledby="workbench-deadline-heading">
        <h2 id="workbench-deadline-heading">即将截止</h2>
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
            <span className="workbench-row-note">还剩 {daysUntilDue} 天</span>
          </span>
          <ChevronRight aria-hidden="true" />
        </button>
      </section>

      <section className="workbench-section" aria-labelledby="workbench-project-heading">
        <h2 id="workbench-project-heading">正在推进</h2>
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
            aria-label="一生一芯学习计划进度"
            max={100}
            value={projectProgress}
          />
        </div>
      </section>

      {active && sheet && (
        <WorkbenchSheet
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
        </WorkbenchSheet>
      )}
    </div>
  );
}
