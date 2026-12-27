import {ReminderBell} from './Reminders';
import { memo, useMemo, useState } from 'react';
import { Archive, ChevronDown, ChevronLeft, ChevronRight, CloudOff, Search } from 'lucide-react';
import { addDays, calendarDate, localDate } from '../../src/domain/dates';
import type { Data } from '../../src/domain/model';
import { emptyWorkspace, type WorkspaceView } from './cloud-workspace';
import { useCalendarPager } from './use-calendar-pager';
import { scheduleLink } from './navigation';
import { demoDate, scheduleDemo } from './schedule-demo';
import { FogSwap } from './FogSwap';
import './schedule.css';

export const weekdays = [...'一二三四五六日'];
const dayFormat = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' });
const weekdayFormat = new Intl.DateTimeFormat('zh-CN', { weekday: 'long' });
export const dateLabel = (date: string) => {
  const value = calendarDate(date);
  return dayFormat.format(value) + ' · ' + weekdayFormat.format(value);
};
const monthLabel = (date: string) =>
  calendarDate(date).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' });
export const startOfWeek = (date: string) =>
  addDays(date, -((calendarDate(date).getDay() + 6) % 7));

export function ScheduleHeader({
  date,
  today,
  online,
  onOpenMonth,
  monthOpen,
  onOpenArchive,
  onOpenSearch,
}: {
  date: string;
  today: string;
  online: boolean;
  onOpenMonth: () => void;
  monthOpen: boolean;
  onOpenArchive: () => void;
  onOpenSearch?: () => void;
}) {
  return (
    <header className="top-nav schedule-top-nav">
      <h1 className="schedule-heading" aria-label="日程">
        <button
          className="schedule-month-link"
          type="button"
          aria-haspopup="dialog"
          aria-controls={monthOpen ? 'agenda-month-drawer' : undefined}
          aria-expanded={monthOpen}
          onClick={onOpenMonth}
          aria-label={`${monthOpen ? '收起' : '展开'}月历，${monthLabel(date)}`}
        >
          <FogSwap inline compact view={date.slice(0, 7)}>
            <span className="schedule-heading-ym">
              <span className="schedule-heading-month">{Number(date.slice(5, 7))}月</span>
              <span className="schedule-heading-year">{date.slice(0, 4)}</span>
            </span>
          </FogSwap>
          <ChevronDown aria-hidden="true" />
        </button>
      </h1>
      <div>
        {!online && (
          <span className="offline-pill" role="status">
            <CloudOff aria-hidden="true" />
            离线
          </span>
        )}
        <button type="button"
          className="quiet-link schedule-today"
          data-current={today === date || undefined}
          onClick={() => {
            if (monthOpen) onOpenMonth();
            if (today === date) window.dispatchEvent(new Event('workbench:schedule-today'));
            else location.hash=scheduleLink(today);
          }}
        >
          今天
        </button>
        {onOpenSearch && (
          <button
            type="button"
            className="agenda-archive"
            aria-label="全局搜索"
            onClick={onOpenSearch}
          >
            <Search aria-hidden="true" />
          </button>
        )}
        <ReminderBell/>
        <button type="button" className="agenda-archive" aria-label="归档" aria-haspopup="dialog" onClick={onOpenArchive}>
          <Archive aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

export function scheduleTone(
  item: import('../../src/domain/model').Schedule,
  task?: import('../../src/domain/model').Task,
) {
  if (item.completed_at) return 'rest';
  if (task?.priority === 'high') return 'deadline';
  if (task?.project_id) return 'work';
  return task ? 'task' : 'schedule';
}

export function dateMarks(data: Data) {
  const marks = new Map<string, Set<string>>();
  function add(date: string, kind: string) {
    const kinds = marks.get(date) ?? new Set<string>();
    kinds.add(kind);
    marks.set(date, kinds);
  }
  const taskById = new Map(data.tasks.map((task) => [task.id, task]));
  data.schedules.forEach((item) => {
    const task = item.task_id ? taskById.get(item.task_id) : undefined;
    add(item.date, scheduleTone(item, task));
    if(item.end_date)for(let d=addDays(item.date,1);d.length===10&&d<=item.end_date;d=addDays(d,1)){
      if(d<item.end_date||item.end_time!=='00:00')add(d,scheduleTone(item,task))
    }
  });
  data.tasks.forEach((item) => {
    if (item.due_date && !item.archived_at)
      add(item.due_date, item.status === 'done' ? 'rest' : 'deadline');
  });
  data.events.forEach((item) => add(item.date, item.kind));
  return marks;
}

export function DateCell({
  day,
  date,
  today,
  marks,
  weekday,
  shownMonth,
  preview = false,
  onSelect,
}: {
  day: string;
  date: string;
  today: string;
  marks: Map<string, Set<string>>;
  weekday?: string;
  shownMonth?: string;
  preview?: boolean;
  onSelect?: (day: string) => void;
}) {
  if (day < '1900-01-01' || day.length !== 10) return <span aria-hidden="true" />;
  return (
    <a
      className="schedule-day"
      href={scheduleLink(day)}
      onClick={
        onSelect
          ? (event) => {
              event.preventDefault();
              onSelect(day);
            }
          : undefined
      }
      aria-label={`${dateLabel(day)}${day === today ? '，今天' : ''}`}
      aria-current={day === date && !preview ? 'date' : undefined}
      data-selected={day === date || undefined}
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

const MonthCell = memo(DateCell);

function shiftMonth(month: string, direction: number) {
  const next = calendarDate(month);
  next.setMonth(next.getMonth() + direction);
  return next.getFullYear() >= 1900 && next.getFullYear() <= 9999 ? localDate(next) : null;
}

export function ScheduleMonth({
  date,
  today,
  workspace,
  onSelect,
}: {
  date: string;
  today: string;
  workspace: WorkspaceView;
  onSelect?: (day: string) => void;
}) {
  const [sampleDate] = useState(() => demoDate(today));
  const sample = useMemo(() => scheduleDemo(sampleDate), [sampleDate]);
  const data = workspace.phase === 'demo' ? sample : (workspace.data ?? emptyWorkspace);
  const marks = useMemo(() => dateMarks(data), [data]);
  const [month, setMonth] = useState(() => `${date.slice(0, 7)}-01`);
  const pager = useCalendarPager(month, shiftMonth, setMonth);
  return (
    <div className="schedule-page schedule-month-page">
      {!onSelect && (
        <header className="schedule-title">
          <h1>月历</h1>
          <a className="quiet-link" href={scheduleLink(today)}>
            今天
          </a>
        </header>
      )}
      <div className="schedule-month-heading">
        <button
          className="icon-link"
          type="button"
          aria-label="上个月"
          onClick={() => pager.browse(-1)}
        >
          <ChevronLeft />
        </button>
        <h2 aria-live="polite" className="schedule-month-title">
          <FogSwap inline compact view={month.slice(0, 7)}>
            {monthLabel(month)}
          </FogSwap>
        </h2>
        <button
          className="icon-link"
          type="button"
          aria-label="下个月"
          onClick={() => pager.browse(1)}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="schedule-month-weekdays" aria-hidden="true">
        {weekdays.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
      <div className="calendar-pager-viewport" {...pager.gestureProps}>
        <div className="calendar-pager-track schedule-month-track" ref={pager.track}>
          {[-1, 0, 1].map((offset) => {
            const shown = shiftMonth(month, offset);
            const first = shown && startOfWeek(shown);
            return (
              <div
                key={shown ?? offset}
                className="schedule-month-grid"
                role="group"
                aria-label="选择日期"
                aria-hidden={offset !== 0 || undefined}
                inert={offset !== 0}
              >
                {first && shown &&
                  Array.from({ length: 42 }, (_, index) => addDays(first, index)).map(
                    (day) => (
                      <MonthCell
                        key={day}
                        day={day}
                        date={date}
                        today={today}
                        marks={marks}
                        shownMonth={shown}
                        preview={offset !== 0}
                        onSelect={onSelect}
                      />
                    ),
                  )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
