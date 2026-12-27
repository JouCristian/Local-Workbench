import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Copy,
  RefreshCw,
  Loader2,
  Check,
  Calendar,
} from 'lucide-react';
import { useStore } from '../state';
import { useV2 } from '../v2-state';
import { addDays, localDate } from '../domain/dates';
import { analyzeGrowthPeriod, shiftPeriodDay } from '../domain/v2-growth';
import { formatMinutesLabel } from '../domain/v2-planning';
import { formatDate } from '../presentation/view';
import { useContentEntrance } from '../components/motion';
import { DatePicker } from '../components/Controls';
import { MarkdownMessage } from '../components/assistant/MarkdownMessage';

export function GrowthPage({
  onOpenDailyStats,
}: {
  onOpenDailyStats: (date: string) => void;
}) {
  const entrance = useContentEntrance();
  const { data, notify } = useStore();
  const { focusRecords, growth, reminders, saveGrowthReport, openAiWithContext } = useV2();
  const today = localDate();

  // Strictly 周 / 月 / 年 (no duplicate Day view here; Day stats is accessed from Dashboard or Heatmap!)
  const [period, setPeriod] = useState<1 | 2 | 3>(1);
  const [anchor, setAnchor] = useState(today);
  const [custom7Start, setCustom7Start] = useState('');
  const [generating, setGenerating] = useState(false);
  const [reportError, setReportError] = useState('');
  const [copied, setCopied] = useState(false);

  const stats = useMemo(
    () =>
      analyzeGrowthPeriod(
        data,
        reminders.marks,
        focusRecords,
        growth,
        anchor,
        period,
        today,
        period === 1 && custom7Start ? custom7Start : undefined,
      ),
    [data, reminders.marks, focusRecords, growth, anchor, period, today, custom7Start],
  );

  const reportKey = `${period}:${stats.start}`;
  const savedReport = growth.reports[reportKey];
  const periodTitle = period === 1 ? '周报' : period === 2 ? '月报' : '年报';
  const rangeLabel =
    period === 1
      ? `${formatDate(stats.start)} – ${formatDate(addDays(stats.end, -1))}`
      : period === 2
        ? `${stats.start.slice(0, 4)}年${Number(stats.start.slice(5, 7))}月`
        : `${stats.start.slice(0, 4)}年`;

  async function generateAiReport() {
    setGenerating(true);
    setReportError('');
    try {
      const s = stats.summary;
      const topProj = stats.projects.slice(0, 3).map(([n, m]) => `${n}（${formatMinutesLabel(m)}）`).join('、');
      const topCat = stats.categories.slice(0, 3).map(([n, m]) => `${n} ${formatMinutesLabel(m)}`).join('、');
      const lines = [
        `### ${rangeLabel} · Local Workbench AI ${periodTitle}`,
        '',
        `- **日程执行**：完成 ${s.finished}/${s.events} 项（完成率 ${s.scheduleRate}%）`,
        `- **任务推进**：完成 ${s.checked}/${s.tasks} 项（完成率 ${s.taskRate}%），任务延期 ${s.delays} 次`,
        `- **时间投入**：计划 ${formatMinutesLabel(s.planned)}，实际专注 ${formatMinutesLabel(s.actual)}，时间利用率 ${s.utilizationPct}%${s.utilizationPct > 100 ? '（超额投入）' : ''}`,
        `- **节奏与准确度**：最长连续活跃 ${s.bestStreak} 天${s.accuracyPct != null ? `，计划准确度 ${s.accuracyPct}%` : ''}`,
        `- **提醒事项**：已完成 ${stats.points.done} 条，待处理 ${stats.points.waiting} 条，跳过 ${stats.points.skipped} 条`,
        topProj ? `- **项目专注主力**：${topProj}` : '- **项目专注**：本周期暂无绑定项目的专注投入',
        topCat ? `- **分类计划分布**：${topCat}` : '',
        '',
        '#### 复盘建议',
        s.scheduleRate < 60 && s.events > 0
          ? '1. 本周期日程完成率偏低，建议适当拉长单次任务预计耗时并保留缓冲间隔，减少过度排满。'
          : '1. 日程执行稳定，可继续保持当前时间分块与专注节奏。',
        s.delays > 2
          ? `2. 检测到 ${s.delays} 次截止顺延，建议对高风险任务提前拆分为 30–60 分钟可执行日程。`
          : '2. 截止控制良好，延期较少。',
        s.actual === 0
          ? '3. 尚未记录有效专注时长，建议从「专注模式」启动 25 分钟番茄钟建立真实投入账本。'
          : `3. 已累计 ${formatMinutesLabel(s.actual)} 真实有效专注（暂停已排除），可结合每日统计继续优化高能时段。`,
      ].filter(Boolean);

      await saveGrowthReport(reportKey, {
        text: lines.join('\n'),
        createdAt: new Date().toISOString(),
        rangeLabel,
      });
      notify(`AI ${periodTitle}已生成并持久保存`);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  }

  function copyReport() {
    if (!savedReport?.text) return;
    void navigator.clipboard.writeText(savedReport.text).then(() => {
      setCopied(true);
      notify('报告已复制到剪贴板');
      window.setTimeout(() => setCopied(false), 1800);
    });
  }

  // Bar chart series (up to 31 bars in month / 7 in week / 12 monthly aggregates in year)
  const chartBars = useMemo(() => {
    if (period === 3) {
      return Array.from({ length: 12 }, (_, mIdx) => {
        const prefix = `${stats.start.slice(0, 4)}-${String(mIdx + 1).padStart(2, '0')}`;
        const slice = stats.rows.filter((r) => r.date.startsWith(prefix));
        return {
          key: prefix,
          label: `${mIdx + 1}月`,
          planned: slice.reduce((a, b) => a + b.planned, 0),
          actual: slice.reduce((a, b) => a + (b.actual ?? 0), 0),
          date: `${prefix}-01`,
        };
      });
    }
    return stats.rows.map((r) => ({
      key: r.date,
      label: period === 1 ? r.date.slice(5) : String(Number(r.date.slice(8))),
      planned: r.planned,
      actual: r.actual ?? 0,
      date: r.date,
    }));
  }, [period, stats.rows, stats.start]);

  const maxBar = Math.max(60, ...chartBars.flatMap((b) => [b.planned, b.actual]));

  // Annual Heatmap columns (53 weeks x 7 days)
  const heatmapWeeks = useMemo(() => {
    if (period !== 3) return [];
    const cols: Array<Array<{ date: string; count: number; level: number } | null>> = [];
    let current: Array<{ date: string; count: number; level: number } | null> = [];
    const firstDow = (new Date(`${stats.start}T12:00:00`).getDay() + 6) % 7;
    for (let i = 0; i < firstDow; i++) current.push(null);
    for (const r of stats.rows) {
      const level = r.count === 0 ? 0 : r.count <= 1 ? 1 : r.count <= 3 ? 2 : r.count <= 5 ? 3 : 4;
      current.push({ date: r.date, count: r.count, level });
      if (current.length === 7) {
        cols.push(current);
        current = [];
      }
    }
    if (current.length) {
      while (current.length < 7) current.push(null);
      cols.push(current);
    }
    return cols;
  }, [period, stats.rows, stats.start]);

  return (
    <div className="growth-page">
      <motion.div variants={entrance} className="page-heading">
        <div>
          <h1>数据统计与成长</h1>
          <p className="item-meta">{rangeLabel} · 全部基于真实本地与云端记录（已去重、排除暂停时长）</p>
        </div>
        <div className="growth-toolbar">
          <div className="segmented" role="group" aria-label="统计周期">
            {(
              [
                [1, '周'],
                [2, '月'],
                [3, '年'],
              ] as const
            ).map(([p, label]) => (
              <button
                key={p}
                type="button"
                className={period === p ? 'selected' : ''}
                aria-pressed={period === p}
                onClick={() => {
                  setPeriod(p);
                  setCustom7Start('');
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="上一周期"
            onClick={() => {
              setCustom7Start('');
              setAnchor(shiftPeriodDay(anchor, period, -1));
            }}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            onClick={() => {
              setCustom7Start('');
              setAnchor(today);
            }}
          >
            当前
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="下一周期"
            onClick={() => {
              setCustom7Start('');
              setAnchor(shiftPeriodDay(anchor, period, 1));
            }}
          >
            <ChevronRight size={16} />
          </button>
          {period === 1 && (
            <div className="growth-custom-date">
              <DatePicker
                label="自定义连续 7 天起始日"
                placeholder="自定义 7 天起始"
                value={custom7Start}
                onChange={(d) => setCustom7Start(d)}
              />
            </div>
          )}
          {period === 1 && custom7Start && (
            <button
              type="button"
              className="text-button"
              onClick={() => setCustom7Start('')}
            >
              恢复自然周
            </button>
          )}
        </div>
      </motion.div>

      {/* KPI Row */}
      <div className="growth-kpi-grid">
        <div className="growth-kpi">
          <small>日程完成率</small>
          <strong>{stats.summary.scheduleRate}%</strong>
          <small>
            {stats.summary.finished} / {stats.summary.events} 项
          </small>
        </div>
        <div className="growth-kpi">
          <small>任务完成率</small>
          <strong>{stats.summary.taskRate}%</strong>
          <small>
            {stats.summary.checked} / {stats.summary.tasks} 项 · 延期 {stats.summary.delays} 次
          </small>
        </div>
        <div className="growth-kpi">
          <small>实际专注投入</small>
          <strong style={{ color: 'var(--primary)' }}>
            {formatMinutesLabel(stats.summary.actual)}
          </strong>
          <small>计划 {formatMinutesLabel(stats.summary.planned)}</small>
        </div>
        <div className="growth-kpi">
          <small>时间利用率</small>
          <strong style={{ color: stats.summary.utilizationPct > 100 ? 'var(--done)' : undefined }}>
            {stats.summary.utilizationPct}%
          </strong>
          <small>
            {stats.summary.utilizationPct > 100
              ? '超额完成计划投入'
              : stats.summary.accuracyPct != null
                ? `计划准确度 ${stats.summary.accuracyPct}%`
                : '记录专注后自动评估准确度'}
          </small>
        </div>
        <div className="growth-kpi">
          <small>连续活跃天数</small>
          <strong>{stats.summary.bestStreak} 天</strong>
          <small>
            提醒完成 {stats.points.done} · 待处理 {stats.points.waiting}
          </small>
        </div>
      </div>

      {/* Planned vs Actual Chart */}
      <section className="panel" style={{ padding: 16 }}>
        <div className="view-section-heading">
          <h2>计划时间 vs 实际专注时间（点击柱子查看当日统计）</h2>
          <div className="item-meta">
            <span>
              <i className="tint-dot" style={{ background: 'var(--border)', marginRight: 4 }} />
              计划
            </span>
            <span>
              <i className="tint-dot" style={{ background: 'var(--primary)', marginRight: 4 }} />
              实际专注
            </span>
          </div>
        </div>
        {(() => {
          const count = Math.max(chartBars.length, 1);
          const vbWidth = Math.max(640, count * 30 + 24);
          const slot = (vbWidth - 24) / count;
          const barW = Math.max(6, Math.min(18, Math.floor(slot * 0.34)));
          return (
            <svg
              viewBox={`0 0 ${vbWidth} 182`}
              style={{ width: '100%', height: 192 }}
              role="img"
              aria-label="计划时间与实际专注时间对比柱状图"
            >
              {[0.25, 0.5, 0.75, 1].map((ratio) => {
                const y = Math.round(148 - ratio * 126);
                return (
                  <line
                    key={ratio}
                    x1="8"
                    x2={vbWidth - 8}
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeDasharray="3 4"
                    strokeOpacity="0.55"
                  />
                );
              })}
              <line x1="8" x2={vbWidth - 8} y1="148" y2="148" stroke="var(--border)" />
              {chartBars.map((bar, idx) => {
                const cx = 12 + idx * slot + slot / 2;
                const pH = Math.round((bar.planned / maxBar) * 126);
                const aH = Math.round((bar.actual / maxBar) * 126);
                return (
                  <g
                    key={bar.key}
                    className="growth-bar-group"
                    onClick={() => onOpenDailyStats(bar.date)}
                  >
                    <rect
                      x={cx - barW - 1}
                      y={148 - Math.max(2, pH)}
                      width={barW}
                      height={Math.max(2, pH)}
                      rx="2.5"
                      fill="var(--border)"
                    >
                      <title>{`${bar.label} 计划 ${formatMinutesLabel(bar.planned)}`}</title>
                    </rect>
                    <rect
                      x={cx + 1}
                      y={148 - Math.max(2, aH)}
                      width={barW}
                      height={Math.max(2, aH)}
                      rx="2.5"
                      fill="var(--primary)"
                    >
                      <title>{`${bar.label} 实际专注 ${formatMinutesLabel(bar.actual)}`}</title>
                    </rect>
                    <text x={cx} y="168" textAnchor="middle" fontSize="10" fill="var(--text-2)">
                      {bar.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          );
        })()}
      </section>

      {/* Project investment & Category distribution */}
      <div className="growth-charts-grid">
        <section className="panel" style={{ padding: 16 }}>
          <h2 style={{ marginBottom: 12 }}>项目实际专注投入</h2>
          <div className="dash-mini-list">
            {stats.projects.map(([name, mins]) => {
              const max = stats.projects[0]?.[1] || 1;
              return (
                <div key={name} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem' }}>
                    <span>{name}</span>
                    <strong className="tabular-nums">{formatMinutesLabel(mins)}</strong>
                  </div>
                  <div style={{ height: 7, borderRadius: 4, background: 'var(--canvas)', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${Math.round((mins / max) * 100)}%`,
                        height: '100%',
                        background: 'var(--primary)',
                        borderRadius: 4,
                      }}
                    />
                  </div>
                </div>
              );
            })}
            {!stats.projects.length && <p className="field-hint">本周期暂无专注投入记录。</p>}
          </div>
        </section>

        <section className="panel" style={{ padding: 16 }}>
          <h2 style={{ marginBottom: 12 }}>分类计划时间分布</h2>
          <div className="dash-mini-list">
            {stats.categories.map(([name, mins]) => {
              const total = stats.categories.reduce((a, b) => a + b[1], 0) || 1;
              const pct = Math.round((mins / total) * 100);
              return (
                <div key={name} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem' }}>
                    <span>{name}</span>
                    <strong className="tabular-nums">
                      {formatMinutesLabel(mins)} ({pct}%)
                    </strong>
                  </div>
                  <div style={{ height: 7, borderRadius: 4, background: 'var(--canvas)', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${pct}%`,
                        height: '100%',
                        background: 'var(--done)',
                        borderRadius: 4,
                      }}
                    />
                  </div>
                </div>
              );
            })}
            {!stats.categories.length && <p className="field-hint">本周期暂无定时计划分布。</p>}
          </div>
        </section>
      </div>

      {/* Annual Activity Heatmap (only in Year view!) */}
      {period === 3 && (
        <section className="panel" style={{ padding: 16 }}>
          <div className="view-section-heading">
            <h2>
              <Calendar size={16} /> {stats.start.slice(0, 4)} 年度活动热力图
            </h2>
            <span className="item-meta">点击任意一天进入每日统计详情</span>
          </div>
          <div className="heatmap-grid">
            {heatmapWeeks.map((week, wIdx) => (
              <div key={wIdx} className="heatmap-col">
                {week.map((cell, dIdx) =>
                  cell ? (
                    <button
                      key={cell.date}
                      type="button"
                      className={`heatmap-cell lv-${cell.level}`}
                      title={`${cell.date} · ${cell.count} 项活跃记录`}
                      aria-label={`${cell.date} ${cell.count} 项活跃`}
                      onClick={() => onOpenDailyStats(cell.date)}
                    />
                  ) : (
                    <span key={dIdx} style={{ width: 12, height: 12 }} />
                  ),
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* AI Growth Report (persisted per period) */}
      <section className="panel" style={{ padding: 18 }}>
        <div className="view-section-heading">
          <h2>
            <Sparkles size={16} /> AI {periodTitle}
          </h2>
          <div className="button-group">
            {savedReport?.text && (
              <button type="button" onClick={copyReport}>
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? '已复制' : '复制报告'}
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                openAiWithContext({
                  kind: 'growth',
                  title: `${rangeLabel} 统计分析`,
                  summary: `${rangeLabel} 日程完成率 ${stats.summary.scheduleRate}%，任务完成率 ${stats.summary.taskRate}%，计划 ${formatMinutesLabel(stats.summary.planned)}，实际专注 ${formatMinutesLabel(stats.summary.actual)}，延期 ${stats.summary.delays} 次。`,
                  prompt: `请基于我的 ${rangeLabel} 真实统计数据，给我一份更深入的复盘与下阶段改进建议。`,
                })
              }
            >
              <Sparkles size={14} /> 在 AI 助手中深聊
            </button>
            <button
              type="button"
              className="primary"
              disabled={generating}
              onClick={() => void generateAiReport()}
            >
              {generating ? <Loader2 size={14} className="v2-spin" /> : <RefreshCw size={14} />}
              {generating ? '正在查询数据并生成…' : savedReport ? `重新生成${periodTitle}` : `生成 AI ${periodTitle}`}
            </button>
          </div>
        </div>

        {reportError && (
          <p role="alert" className="form-error">
            生成失败：{reportError}（点击上方按钮可重试）
          </p>
        )}

        {savedReport?.text ? (
          <div className="growth-report-body">
            <MarkdownMessage text={savedReport.text} data={data} />
          </div>
        ) : (
          <p className="field-hint" style={{ marginTop: 8 }}>
            点击「生成 AI {periodTitle}」，将基于真实日程、任务、提醒与专注记录生成总结并自动持久保存，切换页面后不丢失。
          </p>
        )}
      </section>
    </div>
  );
}
