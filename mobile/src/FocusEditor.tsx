import {scheduleSlot,useReminders} from './Reminders'
import { AmountDuration } from './AmountDuration';
import { RuleReveal } from './Planning';
import { useState } from 'react';
import type { Data, Schedule } from '../../src/domain/model';
import { addDays, formatDate, localDate } from '../../src/domain/dates';
import { MobileSheet } from './MobileSheet';
import { FogSwap } from './FogSwap';
import { PlatformSelect, PlatformTimeInput } from './IosPickers';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';
import {
  formatHHmm,
  gaps,
  parseLocalDateTime,
  resize,
  snapshot,
  spans,
  withSpans,
  type FocusRecord,
} from './focus-records';
import { displayTime } from './focus-time';
import { ChevronRight, RotateCcw, Clock3, Sparkles, Scissors } from 'lucide-react';
import './focus-editor.css';

export const stamp = (ms: number) => localDate(new Date(ms)) + 'T' + formatHHmm(ms);
export const endOf = (s?: Schedule) =>
  s?.end_time ? parseLocalDateTime(s.end_date || s.date, s.end_time) : 0;
export const short = (ms: number) =>
  ms < 60000 ? Math.floor(ms / 1000) + ' 秒' : Math.floor(ms / 60000) + ' 分钟';

function parseStampLocal(value: string): number {
  const [day, hhmm] = value.split('T');
  if (!day || !hhmm || hhmm.length < 5) return Number.NaN;
  return parseLocalDateTime(day, hhmm.slice(0, 5));
}

export function LinkPicker({
  manualOnly=false,
  row,
  data,
  change,
}: {
  manualOnly?:boolean;
  row: FocusRecord;
  data?: Data;
  change: (r: FocusRecord) => void;
}) {
  const value = row.scheduleId
    ? 's' + row.scheduleId
    : row.taskId
      ? 't' + row.taskId
      : row.projectId
        ? 'p' + row.projectId
        : '';
  const {marks}=useReminders()
  const [all,showAll]=useState(!manualOnly)
  const schedules=data?.schedules.filter(x=>all||x.id===row.scheduleId||(!x.completed_at&&!['cancel','skip'].includes(marks[scheduleSlot(x)]??'')))
    .sort((a,b)=>Math.abs(parseLocalDateTime(a.date,'12:00')-row.started)-Math.abs(parseLocalDateTime(b.date,'12:00')-row.started))
  const groups = [
    ['日程', 's', schedules?.filter(x=>!x.reminder)],
    ['提醒事项','s',schedules?.filter(x=>!!x.reminder)],
    ['任务', 't', data?.tasks.filter(x=>all||x.id===row.taskId||(!x.archived_at&&x.status!=='done'))],
    ['项目', 'p', data?.projects.filter(x=>all||value==='p'+x.id)],
  ] as const;
  const missing =
    value && !groups.some(([, prefix, list]) => list?.some((x) => prefix + x.id === value));
  return (
    <div className="fe-line">
      <span className="fe-line-label">关联</span>
      <span className="fe-native">
        <PlatformSelect
          aria-label="关联对象"
          value={value}
          onChange={(e) => {
            if(e.target.value==='more'){showAll(!all);return}
            const v = e.target.value,
              id = v.slice(1);
            const s = v.startsWith('s') ? data?.schedules.find((x) => x.id === id) : undefined;
            const t = data?.tasks.find((x) => x.id === (v.startsWith('t') ? id : s?.task_id));
            const p = data?.projects.find((x) => x.id === (v.startsWith('p') ? id : t?.project_id));
            change({
              ...row,
              scheduleId: s?.id || '',
              scheduleTitle: s?.title,
              taskId: t?.id || null,
              projectId: p?.id || null,
              title: s?.title || t?.title || p?.title || '自由专注',
            });
          }}
        >
          <option value="">自由专注 · 不关联</option>
          {missing && <option value={value}>{row.scheduleTitle || row.title} · 已移除</option>}
          {groups.map(([name, prefix, list]) => (
            list?.length?<optgroup key={name} label={name}>
              {list?.map((x) => (
                <option key={x.id} value={prefix + x.id}>
                  {x.title}
                  {'date' in x ? ' · ' + x.date + ' ' + (x.start_time || '') : ''}
                </option>
              ))}
            </optgroup>:null
          ))}
          {manualOnly&&<option value="more">{all?'只显示未完成事项':'显示全部事项与项目'}</option>}
        </PlatformSelect>
        <ChevronRight size={14} aria-hidden="true" />
      </span>
    </div>
  );
}

function TimeControlRow({
  label,
  day,
  time,
  dayOptions,
  disabled,
  onDayChange,
  onTimeChange,
}: {
  label: string;
  day: string;
  time: string;
  dayOptions?: string[];
  disabled?: boolean;
  onDayChange: (nextDay: string) => void;
  onTimeChange: (nextTime: string) => void;
}) {
  const showDay = Boolean(dayOptions && dayOptions.length > 1);
  return (
    <div className="fe-line fe-time-line">
      <span className="fe-line-label">{label}</span>
      <div className="fe-time-controls">
        {showDay && dayOptions && (
          <div className="fe-day-toggle" role="group" aria-label={label + '日期'}>
            {dayOptions.map((d) => (
              <button
                key={d}
                type="button"
                disabled={disabled}
                aria-pressed={d === day}
                onClick={() => onDayChange(d)}
              >
                {formatDate(d)}
              </button>
            ))}
          </div>
        )}
        <label className="fe-time-pill" data-disabled={disabled || undefined}>
          <span>{time || '--:--'}</span>
          <PlatformTimeInput
            overlay
            aria-label={label + '时间'}
            disabled={disabled}
            value={time}
            onChange={(e) => {
              if (e.target.value) onTimeChange(e.target.value.slice(0, 5));
            }}
          />
        </label>
      </div>
    </div>
  );
}

export function FocusEditor({
  initial,
  data,
  onSave,
  onDismiss,
  mode,
}: {
  initial: FocusRecord;
  data?: Data;
  mode: 'manual' | 'edit' | 'draft';
  onSave: (r: FocusRecord) => Promise<void>;
  onDismiss: () => void;
}) {
  const [r, set] = useState(initial),
    [problem, warn] = useState(''),
    [busy, lock] = useState(false);
  const [from, start] = useState(stamp(initial.started)),
    [to, end] = useState(stamp(initial.ended));
  const feedback = useSaveFeedback(true);
  const [basis, rebase] = useState(initial);
  const [list, unfold] = useState(false);
  const original = initial.original ?? snapshot(initial);
  const planned = endOf(data?.schedules.find((s) => s.id === r.scheduleId));

  // Filter tiny sub-minute pauses from the interactive gap list (full recovery still merges all).
  const allPauses = gaps(r);
  const pauses = allPauses.filter(([a, b]) => b - a >= 60000);
  const gapKeys = Array.from(
    new Set(
      [
        ...gaps({ ...r, ...snapshot(basis) }),
        ...gaps({ ...r, ...original, segments: original.segments }),
        ...allPauses,
      ]
        .filter(([a, b]) => b - a >= 60000)
        .map(([a]) => a),
    ),
  ).sort((a, b) => a - b);

  const legacy = !r.segments && r.ended - r.started > r.duration;
  const dirty = stamp(r.started) !== from || stamp(r.ended) !== to;
  const message = problem.replace(/与「(.{7}).+?」重叠/, '与「$1…」重叠');
  const action = mode === 'draft' ? '应用调整' : '保存专注记录';
  const span = Math.max(0, r.ended - r.started);
  const paused = Math.max(0, span - r.duration);
  const focusPercent = span > 0 ? Math.min(100, Math.round((r.duration / span) * 100)) : 100;

  const fromDay = from.slice(0, 10);
  const fromTime = from.slice(11, 16);
  const toDay = to.slice(0, 10);
  const toTime = to.slice(11, 16);
  const todayStr = localDate(new Date());
  const crossesDays = fromDay !== toDay || localDate(new Date(initial.started)) !== localDate(new Date(initial.ended));
  const startDayOptions = crossesDays
    ? Array.from(new Set([fromDay, toDay].sort()))
    : undefined;
  const endDayOptions = crossesDays
    ? Array.from(new Set([fromDay, toDay].sort()))
    : fromTime >= '21:00' && addDays(fromDay, 1) <= todayStr
      ? [fromDay, addDays(fromDay, 1)]
      : undefined;

  const isChangedFromOriginal =
    r.started !== original.started ||
    r.ended !== original.ended ||
    r.duration !== original.duration;

  function apply(fn: () => FocusRecord, changing = false) {
    try {
      const x = fn();
      if (!changing) rebase(x);
      set(x);
      start(stamp(x.started));
      end(stamp(x.ended));
      warn('');
    } catch (e) {
      warn((e as Error).message);
    }
  }
  function adjust(s: string, e: string) {
    start(s);
    end(e);
    const a = s === stamp(basis.started) ? basis.started : parseStampLocal(s),
      b = e === stamp(basis.ended) ? basis.ended : parseStampLocal(e);
    apply(() => resize({ ...r, ...snapshot(basis) }, a, b), true);
  }
  function reset() {
    apply(() => ({
      ...r,
      ...original,
      segments: original.segments,
      pausedMs: original.ended - original.started - original.duration,
    }));
  }
  function recalc() {
    apply(() => withSpans(r, [[r.started, r.ended]]));
  }
  async function save() {
    if (busy || dirty) return;
    lock(true);
    warn('');
    try {
      let row = r.segments ? withSpans(r, r.segments) : r;
      // Guard legacy records without segments against server sum(minutes) == floor(duration / 60000) check.
      if (!row.segments && row.minutes.length > 0) {
        const minSum = row.minutes.reduce((sum, m) => sum + m.minutes, 0);
        if (Math.floor(row.duration / 60000) !== minSum && minSum > 0) {
          row = { ...row, duration: minSum * 60000 };
        }
      }
      await feedback.run(() =>
        onSave({ ...row, original: mode === 'manual' ? snapshot(row) : original }),
      );
    } catch (e) {
      lock(false);
      warn(e instanceof Error ? e.message : '保存失败，请重试');
    }
  }

  return (
    <MobileSheet
      title={mode === 'manual' ? '补录专注' : '调整专注记录'}
      kind="focus-editor"
      subtitle={null}
      swipeToClose
      dismissDisabled={busy}
      onDismiss={onDismiss}
    >
      {(close) => (
        <div className="fe-panel">
          <div className="fe-meter">
            <FogSwap inline compact view={String(r.duration)}>
              <strong>{displayTime(r.duration)}</strong>
            </FogSwap>
            <div className="fe-meter-meta">
              <span className="fe-meta-dot" data-tone="focus">
                有效专注 {short(r.duration)}
              </span>
              {paused >= 1000 && (
                <span className="fe-meta-dot" data-tone="pause">
                  暂停 {short(paused)}
                </span>
              )}
            </div>
            {span > 0 && (
              <div className="fe-ratio">
                <div className="fe-track" aria-hidden="true">
                  <div className="fe-track-fill" style={{ width: focusPercent + '%' }} />
                </div>
                <div className="fe-ratio-labels">
                  <span>{formatHHmm(r.started)}</span>
                  <span>有效占比 {focusPercent}%</span>
                  <span>{formatHHmm(r.ended)}</span>
                </div>
              </div>
            )}
          </div>

          <div className="fe-body">
            <fieldset disabled={busy} className="fe-card">
              <LinkPicker manualOnly={mode==='manual'} row={r} data={data} change={set} />
              <TimeControlRow
                label="开始"
                day={fromDay}
                time={fromTime}
                dayOptions={startDayOptions}
                disabled={legacy}
                onDayChange={(d) => adjust(d + 'T' + fromTime, to)}
                onTimeChange={(t) => adjust(fromDay + 'T' + t, to)}
              />
              <TimeControlRow
                label="结束"
                day={toDay}
                time={toTime}
                dayOptions={endDayOptions}
                disabled={legacy}
                onDayChange={(d) => adjust(from, d + 'T' + toTime)}
                onTimeChange={(t) => adjust(from, toDay + 'T' + t)}
              />
            </fieldset>

            {(legacy || paused >= 1000 || (r.segments && r.segments.length > 1)) && (
              <fieldset disabled={busy} className="fe-card">
                {legacy && (
                  <p className="fe-card-note">
                    旧记录仅保存有效时长，无法拆分暂停位置；按整段重算将计入所有暂停。
                  </p>
                )}
                {paused >= 1000 && (
                  <button type="button" className="fe-action fe-action-accent" onClick={recalc}>
                    <Sparkles size={16} aria-hidden="true" />
                    <span>{legacy ? '按整段重算' : '补回全部暂停'}</span>
                    <em className="fe-action-badge">+{short(paused)}</em>
                  </button>
                )}
                {!legacy &&
                  gapKeys.map((a) => {
                    const gap = pauses.find(([startMs]) => startMs === a);
                    return (
                      <RuleReveal key={a} open={!!gap}>
                        {gap && (
                          <Gap
                            a={a}
                            b={gap[1]}
                            onApply={(x, y) => apply(() => withSpans(r, [...spans(r), [x, y]]))}
                          />
                        )}
                      </RuleReveal>
                    );
                  })}
                {r.segments && r.segments.length > 1 && (
                  <div className="fe-expand-block">
                    <button
                      type="button"
                      className="fe-action"
                      aria-expanded={list}
                      onClick={() => unfold(!list)}
                    >
                      <span>有效专注分段 · {r.segments.length} 段</span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                    <RuleReveal open={list}>
                      <div className="fe-seg-list">
                        {r.segments.map(([a, b]) => (
                          <div className="fe-seg-row" key={a}>
                            <span>
                              {formatHHmm(a)} – {formatHHmm(b)}
                            </span>
                            <b>{short(b - a)}</b>
                          </div>
                        ))}
                      </div>
                    </RuleReveal>
                  </div>
                )}
              </fieldset>
            )}

            {((!legacy && planned > r.started && planned < r.ended) ||
              (mode !== 'manual' && isChangedFromOriginal)) && (
              <fieldset disabled={busy} className="fe-card">
                {!legacy && planned > r.started && planned < r.ended && (
                  <button
                    type="button"
                    className="fe-action fe-action-accent"
                    onClick={() => apply(() => resize(r, r.started, planned))}
                  >
                    <Scissors size={15} aria-hidden="true" />
                    <span>截到原定结束时间 · {formatHHmm(planned)}</span>
                  </button>
                )}
                {mode !== 'manual' && isChangedFromOriginal && (
                  <button type="button" className="fe-action fe-action-muted" onClick={reset}>
                    <RotateCcw size={15} aria-hidden="true" />
                    <span>恢复原始计时</span>
                  </button>
                )}
              </fieldset>
            )}
          </div>

          <div className="fe-footer">
            <button
              type="button"
              className="workbench-detail-button me-avatar-action focus-slot-save"
              data-invalid={!!problem || undefined}
              aria-live="polite"
              aria-label={problem || action}
              data-fog-feedback=""
              data-feedback={feedback.phase ?? undefined}
              disabled={busy || dirty}
              onClick={save}
            >
              <SaveFeedbackContent feedback={feedback} fog onFinished={() => close()}>
                <FogSwap inline compact view={message}>
                  {message || action}
                </FogSwap>
              </SaveFeedbackContent>
            </button>
          </div>
        </div>
      )}
    </MobileSheet>
  );
}

function Gap({ a, b, onApply }: { a: number; b: number; onApply: (s: number, e: number) => void }) {
  const [open, expand] = useState(false);
  const max = Math.max(1, Math.floor((b - a) / 1000));
  const [selection, pick] = useState<number>();
  const seconds = Math.min(max, selection ?? max);
  return (
    <div className="fe-expand-block">
      <button
        type="button"
        className="fe-action"
        aria-expanded={open}
        onClick={() => expand(!open)}
      >
        <Clock3 size={15} aria-hidden="true" />
        <span>
          暂停 {formatHHmm(a)} – {formatHHmm(b)} · {short(b - a)}
        </span>
        <ChevronRight size={15} aria-hidden="true" />
      </button>
      <RuleReveal open={open}>
        <div className="fe-gap">
          <AmountDuration seconds={seconds} max={max} onChange={pick} />
          <button
            type="button"
            className="fe-gap-apply"
            onClick={() => {
              if (seconds < max) expand(false);
              onApply(seconds >= max ? a : b - seconds * 1000, b);
            }}
          >
            补回 {short(seconds * 1000)}
          </button>
        </div>
      </RuleReveal>
    </div>
  );
}
