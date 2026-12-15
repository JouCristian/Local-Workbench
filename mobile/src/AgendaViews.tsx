import { useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Clock3, ListChecks } from 'lucide-react';
import { calendarMotionReduced } from './use-calendar-pager';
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
        日程清单
      </button>
    </div>
  );
}
