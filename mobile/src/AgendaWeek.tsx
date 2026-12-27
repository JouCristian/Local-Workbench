import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays } from '../../src/domain/dates';
import { DateCell, startOfWeek, weekdays } from './SchedulePage';
import { useCalendarPager, calendarMotionReduced } from './use-calendar-pager';

function shiftWeek(week: string, direction: number) {
  const next = addDays(week, 7 * direction);
  return next >= '1900-01-01' && next.length === 10 ? next : null;
}

export function AgendaWeek({
  date,
  today,
  marks,
}: {
  date: string;
  today: string;
  marks: Map<string, Set<string>>;
}) {
  const selectedWeek = startOfWeek(date);
  const [view, setView] = useState(() => ({ week: selectedWeek, date }));
  if (view.date !== date) setView({ week: selectedWeek, date });

  const { week } = view;
  const dayIndex = weekdays.findIndex((_, index) => addDays(selectedWeek, index) === date);
  const capsule = useRef<HTMLSpanElement>(null);
  const previous = useRef({ date, visible: true,week });
  const [outgoing,setOutgoing]=useState<string>()
  const browse = useCallback((week: string) => setView((current) => ({ ...current, week })), []);
  const pager = useCalendarPager(week, shiftWeek, browse);

  useLayoutEffect(() => {
    const prior = previous.current;
    const visible = week === selectedWeek;
    previous.current = { date, visible,week };
    if(prior.week!==week&&prior.date!==date&&visible&&!calendarMotionReduced()){
      setOutgoing(prior.week)
    }else setOutgoing(undefined)
    if (
      !visible ||
      (prior.visible && startOfWeek(prior.date) === week) ||
      prior.date === date ||
      !capsule.current ||
      calendarMotionReduced()
    )
      return;
    const motion = capsule.current.animate(
      [
        { opacity: 0, transform: `translateX(${dayIndex * 100}%) scale(.88)` },
        { opacity: 1, transform: `translateX(${dayIndex * 100}%)` },
      ],
      { duration: 390, easing: 'cubic-bezier(.65,0,.35,1)' },
    );
    return () => motion.cancel();
  }, [date, week, selectedWeek, dayIndex]);

  useEffect(() => {
    const showToday = () => setView({ week: selectedWeek, date });
    window.addEventListener('workbench:schedule-today', showToday);
    return () => window.removeEventListener('workbench:schedule-today', showToday);
  }, [date, selectedWeek]);

  return (
    <div className="schedule-week agenda-week" aria-label="周日历">
      <button
        className="agenda-week-prev"
        type="button"
        aria-label="上一周"
        onClick={() => pager.browse(-1)}
      >
        <ChevronLeft />
      </button>
      <div className="calendar-pager-viewport agenda-week-viewport" {...pager.gestureProps}>
        <div className="calendar-pager-track agenda-week-track" ref={pager.track}>
          {[-1, 0, 1].map((offset) => {
            const start = addDays(week, offset * 7);
            const hasSelection = start === selectedWeek;
            return (
              <div
                key={start}
                className="schedule-week-grid"
                role="group"
                aria-label="选择本周日期"
                aria-hidden={offset !== 0 || undefined}
                inert={offset !== 0}
                style={{ '--agenda-day': dayIndex } as CSSProperties}
              >
                {offset===0&&outgoing&&<div className="week-fog-old" key={outgoing} aria-hidden="true" inert
                  onAnimationEnd={e=>{if(e.target===e.currentTarget)setOutgoing(undefined)}}>
                  {weekdays.map((weekday,i)=>{
                    const old=addDays(outgoing,i)
                    return <div key={weekday} className="schedule-day"><span style={{visibility:"hidden"}} className="schedule-weekday">{weekday}</span>
                      <strong>{Number(old.slice(-2))}</strong>
                      <span className="schedule-day-marks">{[...(marks.get(old)??[])].map(kind=><i key={kind} data-kind={kind}/>)}</span>
                    </div>
                  })}
                </div>}
                {hasSelection && (
                  <span ref={capsule} className="agenda-capsule" aria-hidden="true" />
                )}
                {weekdays.map((weekday, index) => (
                  <DateCell
                    key={weekday}
                    weekday={weekday}
                    day={addDays(start, index)}
                    date={date}
                    today={today}
                    marks={marks}
                    preview={offset !== 0}
                  />
                ))}
              </div>
            );
          })}
        </div>
      </div>
      <button
        className="agenda-week-next"
        type="button"
        aria-label="下一周"
        onClick={() => pager.browse(1)}
      >
        <ChevronRight />
      </button>
    </div>
  );
}
