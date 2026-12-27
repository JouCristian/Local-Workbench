import { useMemo } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays } from '../../src/domain/dates';
import { FogSwap } from './FogSwap';
import { PlatformSelect } from './IosPickers';
import { startOfWeek, weekdays } from './SchedulePage';
import './growth.css';

export function monthWeeks(year: number, month: number) {
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  const gridStart = startOfWeek(first);
  const weeks: { start: string; days: string[] }[] = [];
  for (let w = 0; w < 6; w++) {
    const ws = addDays(gridStart, w * 7);
    const days = Array.from({ length: 7 }, (_, d) => addDays(ws, d));
    weeks.push({ start: ws, days });
  }
  return weeks;
}

export function FogMonthCalendar({
  mode,
  browseYm,
  onStepMonth,
  onBrowse,
  today,
  selected,
  maxDate,
  hasData,
  onSelect,
}: {
  mode: 'week' | 'day';
  browseYm: [number, number];
  onBrowse?: (value: [number, number]) => void;
  onStepMonth: (delta: number) => void;
  today: string;
  selected: string;
  maxDate?: string;
  hasData?: (date: string) => boolean;
  onSelect: (date: string) => void;
}) {
  const ym = `${browseYm[0]}-${String(browseYm[1]).padStart(2, '0')}`;
  const maxMonth = maxDate ? maxDate.slice(0, 7) : '9999-12';
  const canPrev = browseYm[0] > 1900 || browseYm[1] > 1;
  const canNext = ym < maxMonth;
  const weeks = useMemo(() => monthWeeks(browseYm[0], browseYm[1]), [browseYm[0], browseYm[1]]);

  return (
    <>
      <div className="growth-picker-head">
        <button
          type="button"
          aria-label="上个月"
          disabled={!canPrev}
          onClick={() => onStepMonth(-1)}
        >
          <ChevronLeft size={18} />
        </button>
        <strong className="growth-picker-title">
          {onBrowse ? (
            <span className="daily-browse">
              {(['年', '月'] as const).map((unit, i) => (
                <label key={unit}>
                  <FogSwap inline compact view={ym}>
                    {browseYm[i]} {unit}
                  </FogSwap>
                  <PlatformSelect
                    overlay
                    aria-label={i ? '选择月份' : '选择年份'}
                    value={browseYm[i]}
                    onChange={(e) =>
                      onBrowse(i ? [browseYm[0], +e.target.value] : [+e.target.value, browseYm[1]])
                    }
                  >
                    {Array.from(
                      {
                        length: i
                          ? 12
                          : Math.max(Number(today.slice(0, 4)) + 20, browseYm[0]) - 1899,
                      },
                      (_, k) => {
                        const n = i ? k + 1 : 1900 + k;
                        return (
                          <option key={n} value={n}>
                            {n} {unit}
                          </option>
                        );
                      },
                    )}
                  </PlatformSelect>
                </label>
              ))}
            </span>
          ) : (
            <FogSwap inline compact view={ym}>
              {browseYm[0]} 年 {browseYm[1]} 月
            </FogSwap>
          )}
        </strong>
        <button
          type="button"
          aria-label="下个月"
          disabled={!canNext}
          onClick={() => onStepMonth(1)}
        >
          <ChevronRight size={18} />
        </button>
      </div>
      <div className="growth-cal-weekdays" aria-hidden="true">
        {weekdays.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <FogSwap compact view={ym}>
        <div className="growth-cal-grid">
          {mode === 'week'
            ? weeks.map((wk) => {
                const isSelected = selected === wk.start;
                const disabled = Boolean(maxDate && wk.start > maxDate);
                return (
                  <button
                    key={wk.start}
                    type="button"
                    className="growth-cal-week"
                    disabled={disabled}
                    aria-pressed={isSelected}
                    aria-label={`${wk.start} 至 ${wk.days[6]}`}
                    onClick={() => onSelect(wk.start)}
                  >
                    {wk.days.map((d) => (
                      <span
                        key={d}
                        className="growth-cal-day"
                        data-outside={!d.startsWith(ym) || undefined}
                        data-today={d === today || undefined}
                        data-has-data={hasData?.(d) || undefined}
                      >
                        <span>{Number(d.slice(8))}</span>
                        <i aria-hidden="true" />
                      </span>
                    ))}
                  </button>
                );
              })
            : weeks.map((wk) => (
                <div key={wk.start} className="growth-cal-day-row">
                  {wk.days.map((d) => {
                    const isSelected = selected === d;
                    const disabled = d < '1900-01-01' || Boolean(maxDate && d > maxDate);
                    return (
                      <button
                        key={d}
                        type="button"
                        className="growth-cal-day growth-cal-day-btn"
                        disabled={disabled}
                        aria-pressed={isSelected}
                        aria-label={d}
                        data-outside={!d.startsWith(ym) || undefined}
                        data-today={d === today || undefined}
                        data-has-data={hasData?.(d) || undefined}
                        onClick={() => onSelect(d)}
                      >
                        <span>{Number(d.slice(8))}</span>
                        <i aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              ))}
        </div>
      </FogSwap>
    </>
  );
}
