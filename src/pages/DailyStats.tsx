import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Plus,
  CheckCircle2,
  Circle,
  Clock,
  Sparkles,
} from 'lucide-react';
import { useStore } from '../state';
import { useV2 } from '../v2-state';
import { addDays, localDate, scheduleTime } from '../domain/dates';
import { uniqueSchedules } from '../domain/records';
import { computeActualMinutesByDay, dayMetrics } from '../domain/v2-growth';
import { formatHHmm } from '../domain/v2-focus';
import { formatMinutesLabel, isPointReminder, scheduleOnDay, scheduleSlotKey } from '../domain/v2-planning';
import { dateHeading, formatDate } from '../presentation/view';
import { useContentEntrance } from '../components/motion';
import { DatePicker } from '../components/Controls';
import { FocusEditorModal } from '../components/FocusEditorModal';
import type { EditorSpec } from '../components/Editor';
import type { FocusRecord } from '../data/v2';

export function DailyStatsPage({
  date,
  setDate,
  onBack,
  edit,
}: {
  date: string;
  setDate: (d: string) => void;
  onBack: () => void;
  edit: (spec: EditorSpec) => void;
}) {
  const entrance = useContentEntrance();
  const { data } = useStore();
  const { focusRecords, growth, reminders, openAiWithContext } = useV2();
  const [editingFocus, setEditingFocus] = useState<FocusRecord | 'manual' | null>(null);

  const daySchedules = useMemo(
    () =>
      uniqueSchedules(data.schedules).filter(
        (s) =>
          !isPointReminder(s) &&
          scheduleOnDay(s, date) &&
          !['skip', 'cancel'].includes(reminders.marks[scheduleSlotKey(s)] ?? ''),
      ),
    [data.schedules, date, reminders.marks],
  );

  const dayTasks = useMemo(() => {
    const linked = new Set(daySchedules.map((s) => s.task_id).filter(Boolean));
    return data.tasks.filter((t) => {
      const doneDay = t.status === 'done' && (growth.completions[t.id] || t.due_date);
      return doneDay ? doneDay === date : t.due_date === date || linked.has(t.id);
    });
  }, [data.tasks, daySchedules, date, growth.completions]);

  const metrics = useMemo(() => dayMetrics(date, daySchedules, dayTasks), [date, daySchedules, dayTasks]);
  const actualMap = useMemo(() => computeActualMinutesByDay(focusRecords, growth), [focusRecords, growth]);
  const actualMin = actualMap[date] ?? 0;

  const dayFocus = useMemo(
    () =>
      focusRecords
        .map((r) => ({
          record: r,
          dayMin: r.minutes.find((m) => m.day === date)?.minutes ?? 0,
        }))
        .filter((x) => x.dayMin > 0),
    [focusRecords, date],
  );

  // Hourly activity distribution (0..23)
  const hourly = useMemo(() => {
    const buckets = Array.from({ length: 24 }, () => 0);
    for (const { record } of dayFocus) {
      const segs = record.segments?.length ? record.segments : [[record.started, record.ended]];
      for (const [s, e] of segs) {
        const d0 = new Date(s);
        if (localDate(d0) === date) {
          const h = d0.getHours();
          buckets[h] += Math.round((e - s) / 60000);
        }
      }
    }
    return buckets;
  }, [dayFocus, date]);
  const maxHour = Math.max(30, ...hourly);

  const schedRate = metrics.events ? Math.round((metrics.finished / metrics.events) * 100) : 0;
  const taskRate = metrics.tasks ? Math.round((metrics.checked / metrics.tasks) * 100) : 0;
  const timeRate = metrics.planned > 0 ? Math.round((actualMin / metrics.planned) * 100) : actualMin > 0 ? 100 : 0;

  const completedItems = [
    ...daySchedules.filter((s) => s.completed_at).map((s) => ({ id: s.id, title: s.title, meta: scheduleTime(s), open: () => edit({ table: 'schedules', record: s }) })),
    ...dayTasks.filter((t) => t.status === 'done').map((t) => ({ id: t.id, title: t.title, meta: '任务已完成', open: () => edit({ table: 'tasks', record: t }) })),
  ];
  const pendingItems = [
    ...daySchedules.filter((s) => !s.completed_at).map((s) => ({ id: s.id, title: s.title, meta: scheduleTime(s), open: () => edit({ table: 'schedules', record: s }) })),
    ...dayTasks.filter((t) => t.status !== 'done').map((t) => ({ id: t.id, title: t.title, meta: '任务未完成', open: () => edit({ table: 'tasks', record: t }) })),
  ];

  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));

  return (
    <div className="growth-page">
      <motion.div variants={entrance} className="page-heading">
        <div>
          <button type="button" className="text-button" onClick={onBack} style={{ padding: 0, marginBottom: 4 }}>
            <ArrowLeft size={14} /> 返回
          </button>
          <h1>每日统计 · {dateHeading(date)}</h1>
        </div>
        <div className="button-group">
          <button type="button" className="icon-button" aria-label="前一天" onClick={() => setDate(addDays(date, -1))}>
            <ChevronLeft size={16} />
          </button>
          <button type="button" onClick={() => setDate(localDate())}>
            今天
          </button>
          <button type="button" className="icon-button" aria-label="后一天" onClick={() => setDate(addDays(date, 1))}>
            <ChevronRight size={16} />
          </button>
          <select
            aria-label="快速切换年份"
            value={year}
            style={{ width: 88, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)' }}
            onChange={(e) => setDate(`${e.target.value}-${date.slice(5)}`)}
          >
            {[year - 2, year - 1, year, year + 1].map((y) => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
          </select>
          <select
            aria-label="快速切换月份"
            value={month}
            style={{ width: 80, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)' }}
            onChange={(e) => setDate(`${year}-${String(e.target.value).padStart(2, '0')}-01`)}
          >
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
              <option key={m} value={m}>
                {m} 月
              </option>
            ))}
          </select>
          <DatePicker label="选择统计日期" value={date} clearable={false} onChange={setDate} />
          <button type="button" className="primary" onClick={() => setEditingFocus('manual')}>
            <Plus size={15} /> 补录专注
          </button>
        </div>
      </motion.div>

      <div className="growth-kpi-grid">
        <div className="growth-kpi">
          <small>日程完成率</small>
          <strong>{schedRate}%</strong>
          <small>
            {metrics.finished} / {metrics.events} 项日程
          </small>
        </div>
        <div className="growth-kpi">
          <small>任务完成率</small>
          <strong>{taskRate}%</strong>
          <small>
            {metrics.checked} / {metrics.tasks} 项任务
          </small>
        </div>
        <div className="growth-kpi">
          <small>计划时间</small>
          <strong>{formatMinutesLabel(metrics.planned)}</strong>
          <small>重叠已去重，不含提醒事项</small>
        </div>
        <div className="growth-kpi">
          <small>实际专注时间</small>
          <strong style={{ color: 'var(--primary)' }}>{formatMinutesLabel(actualMin)}</strong>
          <small>
            时间利用 {timeRate}%{timeRate > 100 ? '（超额专注）' : ''}
          </small>
        </div>
      </div>

      {/* Hourly focus distribution */}
      <section className="panel" style={{ padding: 16 }}>
        <div className="view-section-heading">
          <h2>日内专注分布（小时）</h2>
          <button
            type="button"
            className="text-button"
            onClick={() =>
              openAiWithContext({
                kind: 'growth',
                title: `${formatDate(date)} 每日统计`,
                summary: `${date} 日程完成 ${metrics.finished}/${metrics.events}，任务完成 ${metrics.checked}/${metrics.tasks}，计划 ${metrics.planned} 分钟，实际专注 ${actualMin} 分钟。`,
              })
            }
          >
            <Sparkles size={14} /> 问 AI 复盘这一天
          </button>
        </div>
        <svg viewBox="0 0 720 130" style={{ width: '100%', height: 130 }}>
          {hourly.map((mins, h) => {
            const barH = Math.round((mins / maxHour) * 86);
            return (
              <g key={h} transform={`translate(${h * 30 + 6}, 0)`}>
                <rect
                  x="0"
                  y={96 - barH}
                  width="18"
                  height={Math.max(2, barH)}
                  rx="3"
                  fill={mins > 0 ? 'var(--primary)' : 'var(--border)'}
                  opacity={mins > 0 ? 0.9 : 0.35}
                >
                  <title>{`${String(h).padStart(2, '0')}:00 · ${mins} 分钟`}</title>
                </rect>
                {h % 3 === 0 && (
                  <text x="9" y="116" textAnchor="middle" fontSize="10" fill="var(--text-3)">
                    {h}h
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </section>

      <div className="growth-charts-grid">
        <section className="panel" style={{ padding: 16 }}>
          <h2 style={{ marginBottom: 10 }}>已完成事项 ({completedItems.length})</h2>
          <div className="dash-mini-list">
            {completedItems.map((it) => (
              <button key={it.id} type="button" className="dash-mini-item" onClick={it.open}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={14} style={{ color: 'var(--done)' }} />
                  {it.title}
                </span>
                <span className="item-meta">{it.meta}</span>
              </button>
            ))}
            {!completedItems.length && <p className="field-hint">当天暂无已完成记录。</p>}
          </div>
        </section>

        <section className="panel" style={{ padding: 16 }}>
          <h2 style={{ marginBottom: 10 }}>未完成事项 ({pendingItems.length})</h2>
          <div className="dash-mini-list">
            {pendingItems.map((it) => (
              <button key={it.id} type="button" className="dash-mini-item" onClick={it.open}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Circle size={14} style={{ color: 'var(--text-3)' }} />
                  {it.title}
                </span>
                <span className="item-meta">{it.meta}</span>
              </button>
            ))}
            {!pendingItems.length && <p className="field-hint">当天没有未完成事项。</p>}
          </div>
        </section>
      </div>

      {/* Focus records for this day */}
      <section className="panel" style={{ padding: 16 }}>
        <div className="view-section-heading">
          <h2>当日专注记录 ({dayFocus.length})</h2>
          <button type="button" className="text-button" onClick={() => setEditingFocus('manual')}>
            <Plus size={14} /> 补录专注
          </button>
        </div>
        <div className="dash-mini-list">
          {dayFocus.map(({ record, dayMin }) => {
            const spanMin = Math.round((record.ended - record.started) / 60000);
            const pauseMin = Math.max(0, spanMin - Math.round(record.duration / 60000));
            return (
              <div key={record.id} className="dash-mini-item">
                <button
                  type="button"
                  className="item-main"
                  style={{ border: 0, background: 'transparent', padding: 0 }}
                  onClick={() => setEditingFocus(record)}
                >
                  <span className="item-title">{record.title || record.scheduleTitle || '自由专注'}</span>
                  <span className="item-meta tabular-nums">
                    <Clock size={12} /> {formatHHmm(record.started)}–{formatHHmm(record.ended)} ·
                    有效 {formatMinutesLabel(dayMin)}
                    {pauseMin > 0 ? `（含暂停 ${formatMinutesLabel(pauseMin)}）` : ''}
                  </span>
                </button>
                <button type="button" className="text-button" onClick={() => setEditingFocus(record)}>
                  调整
                </button>
              </div>
            );
          })}
          {!dayFocus.length && <p className="field-hint">当天暂无专注记录。</p>}
        </div>
      </section>

      {editingFocus && (
        <FocusEditorModal
          record={editingFocus === 'manual' ? null : editingFocus}
          defaultDay={date}
          close={() => setEditingFocus(null)}
        />
      )}
    </div>
  );
}
