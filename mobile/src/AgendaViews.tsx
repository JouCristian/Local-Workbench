import { useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, CheckCircle2, Circle, Clock3, ListChecks } from 'lucide-react';
import { calendarMotionReduced } from './use-calendar-pager';
import { dayDistance, formatDate } from '../../src/domain/dates';
import type { Data, Task } from '../../src/domain/model';
import './agenda-views.css';

export function AllDayStrip({ items }: { items: ReactNode[] }) {
  const pager = useRef<HTMLDivElement>(null);
  const [index, select] = useState(0);
  const [keep, retain] = useState(false);
  const [expanded, expand] = useState(false);
  if (!items.length) return null;
  const many = items.length > 1;
  const current = Math.min(items.length - 1, index);
  function next() {
    const el = pager.current!;
    el.scrollTo({
      left: ((current + 1) % items.length) * el.clientWidth,
      behavior: calendarMotionReduced() ? 'instant' : 'smooth',
    });
  }
  return (
    <section
      className="all-day-strip"
      aria-label="全天事项"
      data-expanded={(many && expanded) || undefined}
    >
      <div className="all-day-line">
        <h3>
          全天
          {many && (
            <small>
              {current + 1} / {items.length}
            </small>
          )}
        </h3>
        <div
          className="all-day-pager"
          ref={pager}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.clientWidth) select(Math.max(0, Math.round(el.scrollLeft / el.clientWidth)));
          }}
        >
          {items.map((item, i) => (
            <div key={i} inert={i !== current} aria-hidden={i !== current}>
              {item}
            </div>
          ))}
        </div>
        {many && (
          <>
            <button type="button" onClick={next} aria-label="下一条全天事项">
              <ChevronRight />
            </button>
            <button
              type="button"
              aria-label={expanded ? '收起全天事项' : '展开全天事项'}
              aria-expanded={expanded}
              onClick={() => {
                retain(!expanded || !calendarMotionReduced());
                expand(!expanded);
              }}
            >
              <ChevronDown />
            </button>
          </>
        )}
      </div>
      {many && (
        <div
          className="all-day-expand"
          onTransitionEnd={(e) => {
            if (
              e.target === e.currentTarget &&
              !expanded &&
              e.propertyName === 'grid-template-rows'
            )
              retain(false);
          }}
          inert={!expanded}
        >
          <div>
            <div className="all-day-more">{keep && items.filter((_, i) => i !== current)}</div>
          </div>
        </div>
      )}
    </section>
  );
}

export function AgendaTabs({ list, change }: { list: boolean; change: (value: boolean) => void }) {
  return (
    <div
      className="agenda-collection-tabs agenda-view-tabs"
      role="tablist"
      aria-label="日程视图"
      data-projects={list || undefined}
    >
      <span className="agenda-collection-indicator" aria-hidden="true" />
      <button role="tab" type="button" aria-selected={!list} onClick={() => change(false)}>
        <Clock3 />
        时间轴
      </button>
      <button role="tab" type="button" aria-selected={list} onClick={() => change(true)}>
        <ListChecks />
        任务清单
      </button>
    </div>
  );
}

export function TaskList({
  data,
  today,
  open,
}: {
  data: Data;
  today: string;
  open: (t: Task) => void;
}) {
  const groups = ['已逾期', '今天', '明天', '未来 7 天', '稍后', '无截止日期', '已完成'].map(
    (title) => ({ title, rows: [] as Task[] }),
  );
  const now = new Date().toTimeString().slice(0, 5);
  for (const task of data.tasks) {
    const n = task.due_date ? dayDistance(task.due_date, today) : Infinity;
    const overdue = n < 0 || (n === 0 && task.due_time && task.due_time <= now);
    const index =
      task.status === 'done'
        ? 6
        : !task.due_date
          ? 5
          : overdue
            ? 0
            : n === 0
              ? 1
              : n === 1
                ? 2
                : n <= 7
                  ? 3
                  : 4;
    groups[index].rows.push(task);
  }
  const projects = new Map(data.projects.map((p) => [p.id, p.title]));
  const sortKey = (t: Task) => (t.due_date ?? '9999-12-31') + (t.due_time ?? '24:00');
  return (
    <div className="agenda-checklist" aria-label="全部任务">
      {!data.tasks.length && <p className="agenda-empty">还没有任务</p>}
      {groups.map(
        ({ title, rows }, index) =>
          rows.length > 0 && (
            <section
              key={title}
              data-late={index === 0 || undefined}
              data-done={index === 6 || undefined}
            >
              <h3>
                {title}
                <span>{rows.length}</span>
              </h3>
              {rows
                .sort((a, b) => sortKey(a).localeCompare(sortKey(b)))
                .map((t) => (
                  <button key={t.id} type="button" onClick={() => open(t)}>
                    {index === 6 ? <CheckCircle2 /> : <Circle />}
                    <span>
                      <strong>{t.title}</strong>
                      <small>
                        {[
                          t.due_date && formatDate(t.due_date),
                          t.due_time,
                          projects.get(t.project_id ?? ''),
                          t.status === 'doing' ? '进行中' : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                ))}
            </section>
          ),
      )}
    </div>
  );
}
