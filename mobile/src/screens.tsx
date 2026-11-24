import {
  Archive,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Flag,
  Folder,
  Inbox,
  ListTodo,
  Moon,
  Plus,
  type LucideIcon,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useId, useState, type ReactNode } from 'react';
import { AgendaViewport } from '../../src/components/AgendaViewport';
import { DateStrip } from '../../src/components/DateStrip';
import { type EditorSpec } from '../../src/components/Editor';
import { TaskCheck, completionExit } from '../../src/components/Items';
import { ViewSwitch } from '../../src/components/PageTransition';
import { ScheduleCheck } from '../../src/components/ScheduleCompletion';
import { useClock } from '../../src/components/Timeline';
import { appleEase, useMotionPreference } from '../../src/components/motion';
import {
  addDays,
  calendarDate,
  compareSchedules,
  progress,
  scheduleTime,
} from '../../src/domain/dates';
import type { Data, Schedule, Task } from '../../src/domain/model';
import {
  agendaForDate,
  compareDeadlines,
  dateHeading,
  deadline,
  formatDate,
  formatDateTime,
} from '../../src/presentation/view';
import { scheduleTasksTransition as transition } from '../../src/presentation/routeTransitions';

export type Edit = (spec: EditorSpec) => void;

export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="phone-section" aria-label={title}>
      {title && <h2>{title}</h2>}
      <div className="phone-group">{children}</div>
    </section>
  );
}

export function LinkRow({
  icon: Icon,
  title,
  meta,
  value,
  onClick,
}: {
  icon?: LucideIcon;
  title: string;
  meta?: string;
  value?: string | number;
  onClick: () => void;
}) {
  return (
    <button className="phone-row" type="button" onClick={onClick}>
      {Icon && <Icon className="phone-row-icon" size={19} aria-hidden="true" />}
      <span className="phone-row-copy">
        <strong>{title}</strong>
        {meta && <small>{meta}</small>}
      </span>
      {value != null && <span className="phone-row-value">{value}</span>}
      <ChevronRight className="phone-chevron" size={17} aria-hidden="true" />
    </button>
  );
}

export function ScreenTitle({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <header className="phone-title">
      <div>
        {subtitle && <p>{subtitle}</p>}
        <h1>{title}</h1>
      </div>
      {action}
    </header>
  );
}

export function IconAction({
  icon: Icon,
  label,
  onClick,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      className="phone-icon"
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon size={22} aria-hidden="true" />
    </button>
  );
}

function AgendaRow({ plan, edit }: { plan: Schedule; edit: Edit }) {
  return (
    <div className="phone-check-row">
      <div className="phone-check">
        <ScheduleCheck schedule={plan} />
      </div>
      <LinkRow
        title={plan.title}
        meta={scheduleTime(plan)}
        onClick={() => edit({ table: 'schedules', record: plan })}
      />
    </div>
  );
}

function DueRow({ task, edit, now }: { task: Task; edit: Edit; now: Date }) {
  const info = deadline(task, now);
  return (
    <div className="phone-check-row">
      <div className="phone-check">
        <TaskCheck task={task} />
      </div>
      <button
        type="button"
        className="phone-row"
        onClick={() => edit({ table: 'tasks', record: task })}
      >
        <span className="phone-row-copy">
          <strong>{task.title}</strong>
          {task.due_date && <small>{formatDateTime(task.due_date, task.due_time)}</small>}
        </span>
        <span className={'phone-row-value tone-' + info.tone}>{info.label}</span>
        <ChevronRight className="phone-chevron" size={17} aria-hidden="true" />
      </button>
    </div>
  );
}

export function Home({
  today,
  data,
  openDay,
  openDue,
  openLibrary,
  openProjects,
  create,
}: {
  today: string;
  data: Data;
  openDay: () => void;
  openDue: () => void;
  openLibrary: () => void;
  openProjects: () => void;
  create: () => void;
}) {
  const now = useClock();
  const remaining = data.schedules
    .filter((schedule) => schedule.date === today && !schedule.completed_at)
    .sort(compareSchedules);
  const clock = now.toTimeString().slice(0, 5);
  const next =
    remaining.find(
      (schedule) => schedule.start_time && (schedule.end_time ?? schedule.start_time) >= clock,
    ) ?? remaining.find((schedule) => !schedule.start_time);
  const due = data.tasks.filter(
    (task) => task.status !== 'done' && task.due_date && task.due_date <= today,
  ).length;
  return (
    <>
      <ScreenTitle
        title="工作台"
        subtitle={dateHeading(today)}
        action={<IconAction icon={Plus} label="快速新建" onClick={create} />}
      />
      <button className="phone-today" type="button" onClick={openDay}>
        <span className="phone-today-label">
          <CalendarDays size={18} aria-hidden="true" /> 今日安排
        </span>
        <strong>{next?.title ?? (remaining.length ? '查看剩余安排' : '今天的安排已清空')}</strong>
        <span className="phone-today-foot">
          {next && `${scheduleTime(next)} · `}
          {remaining.length} 项待执行
        </span>
        <ChevronRight className="phone-today-arrow" size={21} aria-hidden="true" />
      </button>
      <Group title="待处理">
        <LinkRow
          title="截止日期"
          icon={Flag}
          value={due ? `${due} 项到期` : '近期'}
          onClick={openDue}
        />
        <LinkRow title="任务与项目" icon={ListTodo} onClick={openLibrary} />
      </Group>
      <Group title="项目">
        <LinkRow
          title="进行中的项目"
          icon={Folder}
          value={data.projects.length}
          onClick={openProjects}
        />
      </Group>
    </>
  );
}

export function Library({
  data,
  archived,
  openIndependent,
  openProjects,
  openArchive,
}: {
  data: Data;
  archived: number;
  openIndependent: () => void;
  openProjects: () => void;
  openArchive: () => void;
}) {
  return (
    <Group>
      <LinkRow
        title="独立任务"
        icon={Inbox}
        value={data.tasks.filter((task) => !task.project_id && task.status !== 'done').length}
        onClick={openIndependent}
      />
      <LinkRow title="项目" icon={Folder} value={data.projects.length} onClick={openProjects} />
      <LinkRow title="归档" icon={Archive} value={archived} onClick={openArchive} />
    </Group>
  );
}

export function Projects({
  data,
  allTasks,
  openProject,
  edit,
}: {
  data: Data;
  allTasks: Task[];
  openProject: (id: string) => void;
  edit: Edit;
}) {
  return (
    <>
      <ScreenTitle
        title="项目"
        action={
          <IconAction icon={Plus} label="新建项目" onClick={() => edit({ table: 'projects' })} />
        }
      />
      <Group>
        {data.projects.map((project) => {
          const tasks = allTasks.filter((task) => task.project_id === project.id);
          const stages = data.stages.filter((stage) => stage.project_id === project.id).length;
          return (
            <LinkRow
              key={project.id}
              icon={Folder}
              title={project.title}
              meta={`${stages} 个阶段 · ${tasks.filter((task) => task.status === 'done').length}/${tasks.length} 已完成`}
              value={`${progress(tasks)}%`}
              onClick={() => openProject(project.id)}
            />
          );
        })}
        {!data.projects.length && (
          <p className="phone-empty">新建项目后，可以在这里查看阶段和任务。</p>
        )}
      </Group>
    </>
  );
}

export function Deadlines({
  today,
  data,
  edit,
  date,
}: {
  today: string;
  data: Data;
  edit: Edit;
  date?: string;
}) {
  const now = useClock();
  const tasks = data.tasks
    .filter((task) => task.due_date && task.status !== 'done')
    .sort(compareDeadlines);
  if (date) {
    const daily = tasks.filter((task) => task.due_date === date);
    return (
      <Group>
        {daily.map((task) => (
          <DueRow key={task.id} task={task} edit={edit} now={now} />
        ))}
        {!daily.length && <p className="phone-empty">当天没有待处理的截止任务。</p>}
      </Group>
    );
  }
  const urgent = tasks.filter((task) => task.due_date! <= today);
  const future = tasks.filter((task) => task.due_date! > today);
  return (
    <>
      <Group title="已到期">
        {urgent.map((task) => (
          <DueRow key={task.id} task={task} edit={edit} now={now} />
        ))}
        {!urgent.length && <p className="phone-empty">今天没有到期任务。</p>}
      </Group>
      {!!future.length && (
        <Group title="接下来">
          {future.map((task) => (
            <DueRow key={task.id} task={task} edit={edit} now={now} />
          ))}
        </Group>
      )}
    </>
  );
}

export function DayAgenda({
  today,
  date,
  data,
  onDate,
  onCalendar,
  onTimeline,
  onDeadlines,
  edit,
  timeline = false,
}: {
  today: string;
  date: string;
  data: Data;
  onDate: (date: string) => void;
  onCalendar: () => void;
  onTimeline: () => void;
  onDeadlines: () => void;
  edit: Edit;
  timeline?: boolean;
}) {
  const now = useClock();
  const reduced = useMotionPreference();
  const [showDone, setShowDone] = useState(false);
  const [actions, setActions] = useState(false);
  const doneId = useId();
  const entries = agendaForDate(data, date);
  const plans = entries
    .flatMap((entry) => (entry.schedule ? [{ entry, schedule: entry.schedule }] : []))
    .sort(
      (a, b) =>
        Number(!a.schedule.start_time) - Number(!b.schedule.start_time) ||
        compareSchedules(a.schedule, b.schedule),
    );
  const completed = plans.filter(({ schedule }) => schedule.completed_at);
  const pending = plans.filter(({ schedule }) => !schedule.completed_at);
  const deadlines = data.tasks
    .filter((task) => task.due_date === date && task.status !== 'done')
    .sort(compareDeadlines);
  const events = data.events.filter((event) => event.date === date);
  const weekStart = addDays(date, -((calendarDate(date).getDay() + 6) % 7));
  const newPlan = () => edit({ table: 'schedules', defaults: { date } });

  if (timeline) {
    return (
      <section className="phone-timeline">
        <div className="phone-timeline-head">
          <strong>{dateHeading(date)}</strong>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={showDone}
              onChange={(event) => setShowDone(event.target.checked)}
            />
            显示已完成
          </label>
        </div>
        <AgendaViewport
          date={date}
          today={date === today}
          entries={entries.filter((entry) => entry.schedule)}
          events={events}
          showDone={showDone}
          now={now}
          edit={edit}
          className="schedule-agenda-scroll"
        />
      </section>
    );
  }

  return (
    <>
      <ScreenTitle
        title="日程"
        subtitle={dateHeading(date)}
        action={
          <div className="phone-title-actions">
            <IconAction icon={CalendarDays} label="查看月历" onClick={onCalendar} />
            <IconAction icon={Plus} label="添加安排" onClick={() => setActions((open) => !open)} />
          </div>
        }
      />
      <AnimatePresence initial={false}>
        {actions && (
          <motion.div
            className="phone-add-actions"
            initial={{ opacity: 0, y: reduced ? 0 : -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduced ? 0 : -5 }}
            transition={{ duration: reduced ? 0.12 : 0.22, ease: appleEase }}
          >
            <button
              type="button"
              onClick={() => {
                setActions(false);
                newPlan();
              }}
            >
              <Plus size={16} />
              新建日程
            </button>
            <button
              type="button"
              onClick={() => {
                setActions(false);
                edit({ table: 'events', defaults: { date } });
              }}
            >
              <Flag size={16} />
              标记事件
            </button>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="phone-week">
        <div className="phone-week-bar">
          <IconAction
            icon={ChevronLeft}
            label="上一周"
            disabled={date < '1900-01-08'}
            onClick={() => onDate(addDays(date, -7))}
          />
          <span>{formatDate(weekStart)}起</span>
          <button
            type="button"
            className="phone-text"
            onClick={() => onDate(today)}
            disabled={date === today}
          >
            今天
          </button>
          <IconAction
            icon={ChevronRight}
            label="下一周"
            disabled={date > '9999-12-24'}
            onClick={() => onDate(addDays(date, 7))}
          />
        </div>
        <DateStrip start={weekStart} count={7} selected={date} onSelect={onDate} now={now} />
      </div>
      <ViewSwitch
        viewKey={date}
        order={Number(date.replaceAll('-', ''))}
        className="phone-day-switch"
      >
        <Group title="当天安排">
          {events.map((event) => (
            <LinkRow
              key={event.id}
              title={event.title}
              icon={event.kind === 'rest' ? Moon : Flag}
              meta={event.kind === 'rest' ? '休息日' : '重要事件'}
              onClick={() => edit({ table: 'events', record: event })}
            />
          ))}
          <AnimatePresence initial={false}>
            {pending.map(({ entry, schedule }) => (
              <motion.div
                key={entry.key}
                exit={completionExit(false, reduced)}
                style={{ overflow: 'hidden' }}
              >
                <AgendaRow plan={schedule} edit={edit} />
              </motion.div>
            ))}
          </AnimatePresence>
          {!pending.length && !events.length && (
            <p className="phone-empty">当天没有待执行的安排。</p>
          )}
          {!!completed.length && (
            <button
              className="phone-row phone-disclosure"
              type="button"
              aria-expanded={showDone}
              aria-controls={doneId}
              onClick={() => setShowDone((shown) => !shown)}
            >
              <span className="phone-row-copy">
                <strong>已完成</strong>
              </span>
              <span className="phone-row-value">{completed.length}</span>
              <ChevronRight className="phone-chevron" size={17} aria-hidden="true" />
            </button>
          )}
          <div id={doneId}>
            <AnimatePresence initial={false}>
              {showDone && !!completed.length && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{
                    duration: reduced ? 0.12 : transition.enterMs / 1000,
                    ease: transition.ease,
                  }}
                  className="phone-disclosure-content"
                >
                  {completed.map(({ entry, schedule }) => (
                    <AgendaRow key={entry.key} plan={schedule} edit={edit} />
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </Group>
        <Group>
          {!!deadlines.length && (
            <LinkRow title="当天截止" icon={Flag} value={deadlines.length} onClick={onDeadlines} />
          )}
          <LinkRow title="查看当天时间轴" icon={Clock3} onClick={onTimeline} />
        </Group>
      </ViewSwitch>
    </>
  );
}
