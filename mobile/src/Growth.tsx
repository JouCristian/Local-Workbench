import { useGrowthData } from './growth-sync';
import { MobileSheet } from './MobileSheet';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Flame, CalendarClock } from 'lucide-react';
import { addDays, calendarDate } from '../../src/domain/dates';
import type { Data } from '../../src/domain/model';
import { useReminders } from './Reminders';
import { ActivityRings } from './Activity';
import { duration } from './day-metrics';
import { completionDates, analyze, bounds, periods, shift } from './growth-data';
import type { DeepSeekSession } from './assistant-deepseek';
import { Report } from './GrowthReport';
import { FogSwap } from './FogSwap';
import { FogMonthCalendar } from './CalendarDatePicker';
import { PlatformDateInput, PlatformSelect } from './IosPickers';
import './growth.css';

const colors = ['#ff5276', '#88d63d', '#21c6cf'];
const percent = (a: number, b: number) => (b ? Math.round((a / b) * 100) + '%' : '—');
type Review = ReturnType<typeof analyze>;

export function Growth({
  data,
  uid = 'demo',
  today,
  session,
  active = true,
}: {
  data: Data;
  uid?: string;
  today: string;
  session?: DeepSeekSession | null;
  active?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const scrollAnimRef = useRef<number>(0);
  const floorTimerRef = useRef<number>(0);
  const [visit, setVisit] = useState(1);
  const [entered, setEntered] = useState(false);
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) setVisit((v) => v + 1);
    wasActive.current = active;
  }, [active]);
  useEffect(() => {
    if (!active) return;
    setEntered(false);
    let f2 = 0;
    const f1 = requestAnimationFrame(() => {
      f2 = requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      cancelAnimationFrame(f1);
      cancelAnimationFrame(f2);
    };
  }, [visit, active]);
  useEffect(
    () => () => {
      cancelAnimationFrame(scrollAnimRef.current);
      clearTimeout(floorTimerRef.current);
    },
    [],
  );
  const [day, pick] = useState<string>(() =>
    history.state?.stats?.uid === uid ? history.state.stats.day : today,
  );
  const [period, choose] = useState<number>(() =>
    history.state?.stats?.uid === uid ? history.state.stats.period : 1,
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [browseYm, setBrowseYm] = useState<[number, number]>(() => [
    Number(today.slice(0, 4)),
    Number(today.slice(5, 7)),
  ]);
  const [browseYear, setBrowseYear] = useState<number>(() => Number(today.slice(0, 4)));
  const [yearEnd, setYearEnd] = useState<number>(() => Number(today.slice(0, 4)));
  const [customOpen, setCustomOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState<string>(() => bounds(today, 1)[0]);
  const [weekStart, setWeekStart] = useState<string | undefined>(() =>
    history.state?.stats?.uid === uid ? history.state.stats.weekStart : undefined,
  );

  const todayYear = Number(today.slice(0, 4));
  const todayMonth = today.slice(0, 7);
  const currentWeekStart = bounds(today, 1)[0];

  function navigate(d: string, customStart?: string) {
    setWeekStart(period === 1 ? (customStart ?? d) : undefined);
    pick(d);
  }

  function switchPeriod(nextPeriod: number) {
    if (nextPeriod === period) return;
    const root = rootRef.current;
    const scroller = root?.closest<HTMLElement>('.screen');
    cancelAnimationFrame(scrollAnimRef.current);
    clearTimeout(floorTimerRef.current);

    const prevTop = scroller?.scrollTop ?? 0;
    const prevHeight = root?.offsetHeight ?? 0;
    const reduced =
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.hasAttribute('data-reduced-motion');

    // Temporarily keep the previous scroll height so shrinking content (e.g. long AI weekly report
    // -> short monthly view) does not cause the browser to snap scrollTop abruptly in 1 frame.
    if (root && scroller && prevTop > 0 && prevHeight > 0 && !reduced) {
      root.style.minHeight = `${prevHeight}px`;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const navH = root.querySelector<HTMLElement>('.growth-nav')?.offsetHeight ?? 0;
          const bodyH = bodyRef.current?.offsetHeight ?? 0;
          const naturalH = navH + bodyH + 36;
          const maxScroll = Math.max(0, naturalH - scroller.clientHeight);
          const startTop = scroller.scrollTop;
          if (startTop <= maxScroll + 2) {
            root.style.removeProperty('min-height');
            return;
          }
          const duration = 380;
          const startAt = performance.now();
          let interrupted = false;
          const stop = () => {
            interrupted = true;
            cancelAnimationFrame(scrollAnimRef.current);
            root.style.removeProperty('min-height');
            scroller.removeEventListener('touchstart', stop);
            scroller.removeEventListener('wheel', stop);
          };
          scroller.addEventListener('touchstart', stop, { passive: true, once: true });
          scroller.addEventListener('wheel', stop, { passive: true, once: true });
          const step = (now: number) => {
            if (interrupted) return;
            const t = Math.min(1, (now - startAt) / duration);
            // Smooth iOS cubic ease-out deceleration.
            const eased = 1 - Math.pow(1 - t, 3);
            scroller.scrollTop = startTop + (maxScroll - startTop) * eased;
            if (t < 1) {
              scrollAnimRef.current = requestAnimationFrame(step);
            } else {
              scroller.scrollTop = maxScroll;
              root.style.removeProperty('min-height');
              scroller.removeEventListener('touchstart', stop);
              scroller.removeEventListener('wheel', stop);
            }
          };
          scrollAnimRef.current = requestAnimationFrame(step);
        });
      });
    }

    choose(nextPeriod);
    setWeekStart(undefined);
    if (nextPeriod < period && r.start <= today && today < r.end) {
      pick(today);
    }
  }

  function openPicker() {
    const anchor = r.start;
    const ay = Number(anchor.slice(0, 4));
    const am = Number(anchor.slice(5, 7));
    setBrowseYm([ay, am]);
    setBrowseYear(ay);
    setYearEnd(Math.min(todayYear, Math.max(ay + 4, todayYear)));
    setCustomOpen(false);
    setCustomDraft(anchor);
    setPickerOpen(true);
  }

  useEffect(() => {
    if (location.hash.startsWith('#/growth'))
      history.replaceState({ ...history.state, stats: { uid, day, period, weekStart } }, '');
  }, [uid, day, period, weekStart]);

  const { marks } = useReminders();
  const version = useGrowthData(uid, data.tasks.map((t) => t.updated_at).join());
  const r = useMemo(
    () => analyze(data, marks, uid, day, period, today, weekStart),
    [data, marks, uid, day, period, today, weekStart, version],
  );

  const activity = useMemo(() => {
    const days = new Set<string>();
    const months = new Set<string>();
    const years = new Set<number>();
    const add = (d?: string | null) => {
      if (!d || d.length !== 10) return;
      days.add(d);
      months.add(d.slice(0, 7));
      years.add(Number(d.slice(0, 4)));
    };
    for (const s of data.schedules) {
      add(s.date);
      if (s.end_date) add(s.end_date);
    }
    const stamps = completionDates(uid);
    for (const t of data.tasks) add(t.status === 'done' ? stamps[t.id] || t.due_date : t.due_date);
    return { days, months, years };
  }, [data, uid, version]);

  const m = { ...r.summary, used: r.actual, planned: r.summary.planned },
    year = r.year,
    first = year.length ? (calendarDate(year[0].date).getDay() + 6) % 7 : 0;
  const go = (d: string) => {
    location.hash = '#/me/stats?from=growth&date=' + d;
    history.replaceState({ growthParent: true }, '');
  };
  const prev = shift(r.start, period, -1);
  const y = Number(r.start.slice(0, 4));
  const label =
    period === 3
      ? y + ' 年'
      : period === 2
        ? r.start.slice(0, 7).replace('-', ' 年 ') + ' 月'
        : r.start + ' 至 ' + addDays(r.end, -1).slice(5);

  const stepMonth = (delta: number) => {
    setBrowseYm(([yr, mo]) => {
      const next = new Date(yr, mo - 1 + delta, 1);
      const ny = next.getFullYear();
      const nm = next.getMonth() + 1;
      if (ny < 1900 || `${ny}-${String(nm).padStart(2, '0')}` > todayMonth) return [yr, mo];
      return [ny, nm];
    });
  };

  const lastWeekStart = addDays(currentWeekStart, -7);
  const rolling7Start = addDays(today, -6);

  return (
    <div
      ref={rootRef}
      className="growth"
      role="region"
      aria-label="数据统计"
      data-entered={entered || undefined}
    >
      <div className="growth-nav">
        <div className="growth-tabs">
          <i style={{ transform: 'translateX(' + (period - 1) * 100 + '%)' }} />
          {periods.slice(1).map((x, i) => (
            <button key={x} aria-pressed={period === i + 1} onClick={() => switchPeriod(i + 1)}>
              {x}
            </button>
          ))}
        </div>
        <div className="growth-line">
          <button
            aria-label="上一时段"
            disabled={prev < '1900-01-01'}
            onClick={() => navigate(prev)}
          >
            <ChevronLeft />
          </button>
          <div className="growth-date">
            <button
              type="button"
              className="growth-date-trigger"
              aria-label={'选择统计' + periods[period]}
              onClick={openPicker}
            >
              <FogSwap inline compact view={label}>
                {label}
              </FogSwap>
            </button>
          </div>
          <button aria-label="下一时段" disabled={r.end > today} onClick={() => navigate(r.end)}>
            <ChevronRight />
          </button>
        </div>
      </div>

      {customOpen && (
        <MobileSheet
          title="自定义连续 7 天"
          subtitle={null}
          onDismiss={() => setCustomOpen(false)}
          swipeToClose
        >
          {(close) => (
            <div className="growth-picker-sheet">
              <div className="activity-date-sheet growth-week-sheet">
                {['开始日期', '结束日期'].map((text, i) => (
                  <label key={text}>
                    {text}
                    <span className="activity-date-field">
                      <PlatformDateInput
                        aria-label={text}
                        value={addDays(customDraft, i * 6)}
                        min={addDays('1900-01-01', i * 6)}
                        max={addDays(today, i * 6)}
                        onChange={(e) => {
                          if (e.target.value && e.target.validity.valid)
                            setCustomDraft(addDays(e.target.value, -6 * i));
                        }}
                      />
                    </span>
                  </label>
                ))}
                <button
                  type="button"
                  className="workbench-detail-button"
                  onClick={() => close(() => navigate(customDraft, customDraft))}
                >
                  确认
                </button>
              </div>
            </div>
          )}
        </MobileSheet>
      )}
      {pickerOpen && (
        <MobileSheet
          title={period === 1 ? '选择统计周' : period === 2 ? '选择统计月份' : '选择统计年份'}
          subtitle={null}
          onDismiss={() => setPickerOpen(false)}
          swipeToClose
        >
          {(close) => (
            <div className="growth-picker-sheet">
              {period === 1 && (
                <>
                  <div className="growth-presets">
                    {[
                      ['本周', currentWeekStart],
                      ['上周', lastWeekStart],
                      ['近 7 天', rolling7Start],
                    ].map(([text, target]) => (
                      <button
                        key={text}
                        type="button"
                        aria-pressed={r.start === target}
                        onClick={() => close(() => navigate(target, target))}
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                  <FogMonthCalendar
                    mode="week"
                    browseYm={browseYm} onBrowse={setBrowseYm}
                    onStepMonth={stepMonth}
                    today={today}
                    selected={r.start}
                    maxDate={today}
                    hasData={(d) => activity.days.has(d)}
                    onSelect={(start) => close(() => navigate(start, start))}
                  />
                  <div className="growth-custom-toggle">
                    <button
                      type="button"
                      className="growth-link"
                      onClick={() => close(() => setCustomOpen(true))}
                    >
                      自定义连续 7 天
                    </button>
                  </div>
                </>
              )}

              {period === 2 && (
                <>
                  <div className="growth-picker-head">
                    <button
                      type="button"
                      aria-label="上一年"
                      disabled={browseYear <= 1900}
                      onClick={() => setBrowseYear((yr) => Math.max(1900, yr - 1))}
                    >
                      <ChevronLeft size={18} />
                    </button>
                    <strong className="growth-picker-title"><label className="direct-year"><FogSwap inline compact view={String(browseYear)}>
                        {browseYear} 年
                      </FogSwap><PlatformSelect overlay aria-label="选择年份" value={browseYear} onChange={e=>setBrowseYear(+e.target.value)}>{Array.from({length:todayYear-1899},(_,i)=><option key={i} value={todayYear-i}>{todayYear-i} 年</option>)}</PlatformSelect></label>
                    </strong>
                    <button
                      type="button"
                      aria-label="下一年"
                      disabled={browseYear >= todayYear}
                      onClick={() => setBrowseYear((yr) => Math.min(todayYear, yr + 1))}
                    >
                      <ChevronRight size={18} />
                    </button>
                  </div>
                  <FogSwap compact view={String(browseYear)}>
                    <div className="growth-cell-grid">
                      {Array.from({ length: 12 }, (_, idx) => {
                        const ym = `${browseYear}-${String(idx + 1).padStart(2, '0')}`;
                        const selected = r.start.slice(0, 7) === ym;
                        const disabled = ym > todayMonth;
                        return (
                          <button
                            key={ym}
                            type="button"
                            className="growth-cell"
                            disabled={disabled}
                            aria-pressed={selected}
                            data-has-data={activity.months.has(ym) || undefined}
                            onClick={() => close(() => navigate(ym + '-01'))}
                          >
                            <span>{idx + 1} 月</span>
                            <i aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  </FogSwap>
                  {r.start.slice(0, 7) !== todayMonth && (
                    <button
                      type="button"
                      className="growth-today-btn"
                      onClick={() => close(() => navigate(todayMonth + '-01'))}
                    >
                      回到本月
                    </button>
                  )}
                </>
              )}

              {period === 3 && (
                <>
                  <div className="growth-picker-head">
                    <button
                      type="button"
                      aria-label="更早年份"
                      disabled={yearEnd - 8 <= 1900}
                      onClick={() => setYearEnd((end) => Math.max(1908, end - 9))}
                    >
                      <ChevronLeft size={18} />
                    </button>
                    <strong className="growth-picker-title"><label className="direct-year"><FogSwap inline compact view={String(yearEnd)}>
                        {Math.max(1900, yearEnd - 8)} – {yearEnd}
                      </FogSwap><PlatformSelect overlay aria-label="选择年份" value={yearEnd} onChange={e=>close(()=>navigate(e.target.value+"-01-01"))}>{Array.from({length:todayYear-1899},(_,i)=><option key={i} value={todayYear-i}>{todayYear-i} 年</option>)}</PlatformSelect></label>
                    </strong>
                    <button
                      type="button"
                      aria-label="更近年份"
                      disabled={yearEnd >= todayYear}
                      onClick={() => setYearEnd((end) => Math.min(todayYear, end + 9))}
                    >
                      <ChevronRight size={18} />
                    </button>
                  </div>
                  <FogSwap compact view={String(yearEnd)}>
                    <div className="growth-cell-grid">
                      {Array.from({ length: 9 }, (_, idx) => {
                        const yr = yearEnd - 8 + idx;
                        if (yr < 1900) return null;
                        const selected = y === yr;
                        const disabled = yr > todayYear;
                        return (
                          <button
                            key={yr}
                            type="button"
                            className="growth-cell"
                            disabled={disabled}
                            aria-pressed={selected}
                            data-has-data={activity.years.has(yr) || undefined}
                            onClick={() => close(() => navigate(`${yr}-01-01`))}
                          >
                            <span>{yr} 年</span>
                            <i aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  </FogSwap>
                  {y !== todayYear && (
                    <button
                      type="button"
                      className="growth-today-btn"
                      onClick={() => close(() => navigate(`${todayYear}-01-01`))}
                    >
                      回到今年
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </MobileSheet>
      )}

      <div ref={bodyRef} className="growth-body">
        <section className="growth-summary">
          <ActivityRings m={m} hero animate trigger={visit} />
          <div>
            {[
              ['日程完成', m.finished, m.events],
              ['任务完成', m.checked, m.tasks],
              ['时间利用', r.logged ? m.used : '—', m.planned],
            ].map(([title, n, total], i) => (
              <div key={title}>
                <small>
                  {title} · <Value text={`${n}/${total}${i === 2 ? ' 分钟' : ''}`} />
                </small>
                <strong style={{ color: colors[i] }}>
                  <Value text={Number.isFinite(+n) ? percent(+n, +total) : '—'} />
                </strong>
              </div>
            ))}
          </div>
        </section>
        {period !== 0 && (
          <Trend
            review={r}
            monthly={period === 3}
            today={today}
            open={
              period === 3
                ? (d) => {
                    navigate(d);
                    choose(2);
                  }
                : go
            }
          />
        )}
        <div className="growth-pair">
          <section>
            <Flame />
            <strong>
              <Value text={r.best + ' 天'} />
            </strong>
            最长连续完成
          </section>
          <section>
            <CalendarClock />
            <strong>
              <Value text={r.delays + ' 次'} />
            </strong>
            任务延期
          </section>
        </div>
        <section>
          <h3>
            计划时间
            <small>
              <Value align="end" text={'共 ' + duration(r.summary.planned)} />
            </small>
          </h3>
          <div className="growth-track">
            <i
              style={{
                background: 'var(--accent)',
                width:
                  percent(r.summary.used, r.summary.planned) === '—'
                    ? '0%'
                    : percent(r.summary.used, r.summary.planned),
              }}
            />
          </div>
          <div className="growth-time-stats">
            <div>
              <small>已完成</small>
              <b>
                <Value text={duration(r.summary.used)} />
              </b>
            </div>
            <div>
              <small>未完成</small>
              <b>
                <Value text={duration(r.summary.planned - r.summary.used)} />
              </b>
            </div>
          </div>
          <small>
            计划时段去重。时间利用按每日统计中已填报的 {r.logged} 天实际用时与对应计划计算。
          </small>
        </section>
        {!!(r.points.done+r.points.skipped+r.points.waiting)&&<section><h3>提醒事项<small>不计入计划时长</small></h3>
         <FogSwap compact view={JSON.stringify(r.points)}><div className="point-results">
          {([['已完成',r.points.done],['未完成',r.points.waiting],['已跳过',r.points.skipped]] as const).map(([label,n])=><div key={label}><b>{n}</b><small>{label}</small></div>)}
          <span aria-hidden="true">{[r.points.done,r.points.waiting,r.points.skipped].map((n,i)=><i key={i} style={{flex:n}}/>)}</span>
         </div></FogSwap></section>}
        <section>
          <h3>
            项目投入 <small>实际专注时长</small>
          </h3>
          <FogSwap compact view={JSON.stringify(r.projects)}>
            <Bars rows={r.projects} />
          </FogSwap>
        </section>
        <section>
          <h3>
            分类分布 <small>计划时长</small>
          </h3>
          <FogSwap compact view={JSON.stringify(r.categories)}>
            <Bars rows={r.categories} />
          </FogSwap>
        </section>
        <Report uid={uid} period={period} r={r} session={session} />
        {period === 3 && (
          <section className="annual-heat">
            <h3>
              <Value text={r.start.slice(0, 4) + ' 年活动'} />
              <button onClick={() => go(today)}>今天</button>
            </h3>
            <FogSwap compact view={r.start.slice(0, 4)}>
              <div
                className="growth-heat"
                style={{
                  gridTemplateColumns: 'repeat(' + Math.ceil((year.length + first) / 7) + ',1fr)',
                }}
              >
                {year.map((x, i) => (
                  <button
                    key={x.date}
                    disabled={x.date > today}
                    aria-label={x.date + ' 完成 ' + x.count + ' 项'}
                    aria-pressed={day === x.date}
                    style={{
                      gridRow: ((i + first) % 7) + 1,
                      gridColumn: Math.floor((i + first) / 7) + 1,
                      background: x.count
                        ? 'color-mix(in srgb,var(--accent) ' +
                          Math.min(100, 20 + x.count * 16) +
                          '%,var(--fill-press))'
                        : undefined,
                    }}
                    onClick={() => go(x.date)}
                  />
                ))}
              </div>
            </FogSwap>
            <div className="growth-line">
              <small>1 月</small>
              <small>完成越多，颜色越深</small>
              <small>12 月</small>
            </div>
            <small>点选日期查看每日统计</small>
          </section>
        )}
        <small>归档记录参与统计。延期次数从本机开始记录后累计。</small>
      </div>
    </div>
  );
}
function Value({ text, align = 'start' }: { text: string; align?: 'start' | 'end' }) {
  return (
    <span className={align === 'end' ? 'growth-value growth-value-end' : 'growth-value'}>
      <FogSwap inline compact view={text}>
        {text}
      </FogSwap>
    </span>
  );
}
function Trend({
  review,
  monthly,
  today,
  open,
}: {
  review: Review;
  monthly: boolean;
  today: string;
  open: (date: string) => void;
}) {
  const series = new Map<string, number>();
  for (const d of review.range) {
    const k = monthly ? d.date.slice(0, 7) : d.date;
    series.set(k, (series.get(k) ?? 0) + d.count);
  }
  const max = Math.max(1, ...series.values());
  return (
    <section>
      <h3>
        完成趋势<small>完成项次</small>
      </h3>
      <FogSwap compact view={JSON.stringify([...series])}>
        <div className="growth-trend">
          {Array.from(series, ([k, v], index) => {
            const date = monthly ? k + '-01' : k;
            return (
              <button
                key={k}
                aria-label={k + ' 完成 ' + v + ' 项'}
                disabled={date > today}
                onClick={() => open(date)}
              >
                <i style={{ height: Math.max(2, (v / max) * 70) + 'px', opacity: v ? 1 : 0.24 }} />
                <small>{series.size <= 12 || index % 5 === 0 ? Number(k.slice(-2)) : ''}</small>
              </button>
            );
          })}
        </div>
      </FogSwap>
    </section>
  );
}
function Bars({ rows, missing = false }: { rows: [string, number][]; missing?: boolean }) {
  const max = rows.reduce((a, b) => Math.max(a, b[1]), 1);
  return rows.length ? (
    <div className="growth-bars">
      {rows.map(([title, n], i) => (
        <div key={title}>
          <div className="growth-line">
            <span>{title}</span>
            <b>{missing && i === 1 ? '未记录' : duration(n)}</b>
          </div>
          <div className="growth-track">
            <i style={{ width: (n / max) * 100 + '%', background: colors[(i + 2) % 3] }} />
          </div>
        </div>
      ))}
    </div>
  ) : (
    <small>这段时间暂无定时日程记录</small>
  );
}
