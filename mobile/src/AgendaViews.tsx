import { useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, ListChecks } from 'lucide-react';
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

export type DaySpan=1|3|7
export function AgendaTabs({list,span,change}:{list:boolean;span:DaySpan;change:(value:DaySpan|0)=>void}){
  const values=[1,3,7,0] as const
  const index=values.findIndex(v=>v===(list?0:span))
  return <div className="agenda-collection-tabs agenda-view-tabs" role="tablist" aria-label="日程视图">
    <span className="agenda-collection-indicator" aria-hidden="true" style={{transform:'translateX(calc('+index*100+'% + '+index*6+'px))'}}/>
    {values.map((v,i)=><button key={v} type="button" role="tab" aria-selected={index===i} aria-label={v===1?'时间轴':v===0?'日程清单':v===3?'三日':'七日'} onClick={()=>change(v)}>
      {!v&&<ListChecks/>}{['一日','三日','七日','清单'][i]}
    </button>)}
  </div>
}
