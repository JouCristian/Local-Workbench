import { DashboardLayout } from '../components/DashboardLayout';
import {
  dashboardModuleLabels,
  defaultDashboardModules,
  defaultLayout,
  type DashboardModuleId,
} from '../domain/preferences';
import { activeData, uniqueSchedules } from '../domain/records';
import { useContentEntrance } from '../components/motion';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  ArrowUpRight,
  CalendarDays,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Clock,
  Bell,
  Play,
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  CheckCircle2,
  BarChart3,
} from 'lucide-react';
import { useStore } from '../state';
import { useV2 } from '../v2-state';
import { addDays, scheduleTime } from '../domain/dates';
import {
  compareDeadlines,
  dateHeading,
  deadline,
  entryDone,
  formatDate,
  projectStyle,
  stageState,
  timeMinutes,
} from '../presentation/view';
import {
  compareTaskUrgency,
  findNextFreeSlot,
  formatMinutesLabel,
  isPointReminder,
  pointReminderState,
  scheduleOnDay,
  scheduleSlotKey,
} from '../domain/v2-planning';
import { DateStrip } from '../components/DateStrip';
import { useClock } from '../components/Timeline';
import { AgendaDeadlines, AgendaViewport } from '../components/AgendaViewport';
import { Empty, TaskRow } from '../components/Items';
import { Modal } from '../components/Modal';
import type { EditorSpec } from '../components/Editor';

function ProgressRings({
  schedulePct,
  taskPct,
  timePct,
}: {
  schedulePct: number;
  taskPct: number;
  timePct: number;
}) {
  const rings = [
    { r: 38, pct: schedulePct, color: 'var(--primary)' },
    { r: 29, pct: taskPct, color: 'var(--done)' },
    { r: 20, pct: Math.min(100, timePct), color: 'var(--today)' },
  ];
  return (
    <svg width="92" height="92" viewBox="0 0 92 92" aria-hidden="true">
      {rings.map((ring) => {
        const c = 2 * Math.PI * ring.r;
        const offset = c * (1 - Math.max(0, Math.min(100, ring.pct)) / 100);
        return (
          <g key={ring.r} transform="rotate(-90 46 46)">
            <circle
              cx="46"
              cy="46"
              r={ring.r}
              fill="none"
              stroke="var(--border)"
              strokeWidth="6.5"
              opacity={0.45}
            />
            <circle
              cx="46"
              cy="46"
              r={ring.r}
              fill="none"
              stroke={ring.color}
              strokeWidth="6.5"
              strokeLinecap="round"
              strokeDasharray={c}
              strokeDashoffset={offset}
              style={{ transition: 'stroke-dashoffset 420ms cubic-bezier(.22,1,.36,1)' }}
            />
          </g>
        );
      })}
    </svg>
  );
}

export function Dashboard({
  today,
  visitKey,
  showDone,
  setShowDone,
  edit,
  onDateSelect,
  onProjectSelect,
  onCalendar,
  onOpenTasksAll,
  onOpenReminders,
}: {
  today: string;
  visitKey: number;
  showDone: boolean;
  setShowDone: (value: boolean) => void;
  edit: (spec: EditorSpec) => void;
  onDateSelect: (date: string) => void;
  onProjectSelect: (id: string) => void;
  onCalendar: () => void;
  onOpenTasksAll?: () => void;
  onOpenReminders?: () => void;
}) {
  const entrance = useContentEntrance();
  const { data: allData, dashboardLayout, setDashboardLayout } = useStore();
  const {
    dashboardModules,
    setDashboardModules,
    aiBriefEnabled,
    setAiBriefEnabled,
    focusRecords,
    reminders,
    launchFocus,
    openAiWithContext,
    openDailyStats,
  } = useV2();

  const data = activeData(allData);
  const now = useClock();
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const tomorrow = addDays(today, 1);

  const [configuringModules, setConfiguringModules] = useState(false);

  const moduleVisible = (id: DashboardModuleId) =>
    dashboardModules.find((m) => m.id === id)?.visible ?? true;

  // Today's schedules (excluding point reminders for time/plan calculation!)
  const todayAllSchedules = useMemo(
    () =>
      uniqueSchedules(data.schedules).filter(
        (s) =>
          scheduleOnDay(s, today) &&
          !['skip', 'cancel'].includes(reminders.marks[scheduleSlotKey(s)] ?? ''),
      ),
    [data.schedules, today, reminders.marks],
  );
  const todayNormalSchedules = useMemo(
    () => todayAllSchedules.filter((s) => !isPointReminder(s)),
    [todayAllSchedules],
  );

  // Today's planned minutes (deduplicating overlapping intervals, ignoring point reminders & untimed)
  const plannedMinutes = useMemo(() => {
    const intervals: [number, number][] = [];
    for (const s of todayNormalSchedules) {
      if (s.period !== 'exact' || !s.start_time || !s.end_time) continue;
      const a = s.date < today ? 0 : timeMinutes(s.start_time);
      const b = (s.end_date ?? s.date) > today ? 1440 : timeMinutes(s.end_time);
      if (b > a) intervals.push([a, b]);
    }
    intervals.sort((a, b) => a[0] - b[0]);
    let end = 0;
    let total = 0;
    for (const [a, b] of intervals) {
      total += Math.max(0, b - Math.max(end, a));
      end = Math.max(end, b);
    }
    return total;
  }, [todayNormalSchedules, today]);

  // Today's actual focus minutes
  const actualFocusMinutes = useMemo(() => {
    let total = 0;
    for (const r of focusRecords) {
      for (const m of r.minutes) {
        if (m.day === today) total += m.minutes;
      }
    }
    return total;
  }, [focusRecords, today]);

  // Today's task stats
  const todayLinkedTaskIds = useMemo(
    () => new Set(todayNormalSchedules.map((s) => s.task_id).filter(Boolean)),
    [todayNormalSchedules],
  );
  const todayRelevantTasks = useMemo(
    () =>
      data.tasks.filter(
        (t) => t.due_date === today || todayLinkedTaskIds.has(t.id),
      ),
    [data.tasks, today, todayLinkedTaskIds],
  );
  const todayDoneTasks = todayRelevantTasks.filter((t) => t.status === 'done').length;
  const todayUnfinishedTasks = useMemo(
    () =>
      data.tasks
        .filter((t) => t.status !== 'done' && (t.due_date === today || todayLinkedTaskIds.has(t.id) || t.urgency === 'urgent'))
        .sort(compareTaskUrgency),
    [data.tasks, today, todayLinkedTaskIds],
  );

  const schedDoneCount = todayNormalSchedules.filter((s) => s.completed_at).length;
  const schedulePct = todayNormalSchedules.length
    ? Math.round((schedDoneCount / todayNormalSchedules.length) * 100)
    : 0;
  const taskPct = todayRelevantTasks.length
    ? Math.round((todayDoneTasks / todayRelevantTasks.length) * 100)
    : 0;
  const timePct = plannedMinutes > 0 ? Math.round((actualFocusMinutes / plannedMinutes) * 100) : actualFocusMinutes > 0 ? 100 : 0;

  // Next upcoming items (schedules + point reminders unified!)
  const nextItems = useMemo(() => {
    return todayAllSchedules
      .filter((s) => !s.completed_at)
      .filter((s) => {
        if (s.period !== 'exact' || !s.start_time) return true;
        if (s.reminder) return true;
        const endMin =
          s.end_date && s.end_date > today
            ? 1440
            : s.end_time
              ? timeMinutes(s.end_time)
              : timeMinutes(s.start_time) + 45;
        return endMin >= nowMins;
      })
      .sort((a, b) => (a.start_time ?? '23:59').localeCompare(b.start_time ?? '23:59'))
      .slice(0, 4);
  }, [todayAllSchedules, today, nowMins]);

  // Pending point reminders
  const pendingReminders = useMemo(
    () =>
      uniqueSchedules(data.schedules)
        .filter(
          (s) =>
            isPointReminder(s) &&
            !s.completed_at &&
            !['skip', 'cancel'].includes(reminders.marks[scheduleSlotKey(s)] ?? '') &&
            s.date <= today,
        )
        .sort((a, b) => a.date.localeCompare(b.date) || (a.start_time ?? '').localeCompare(b.start_time ?? ''))
        .slice(0, 4),
    [data.schedules, reminders.marks, today],
  );

  // Next free slot + recommended tasks
  const freeSlot = useMemo(
    () => findNextFreeSlot(data, today, now, reminders.bufferMinutes, reminders.marks),
    [data, today, now, reminders.bufferMinutes, reminders.marks],
  );
  const freeRecommendations = useMemo(() => {
    if (!freeSlot) return [];
    return data.tasks
      .filter((t) => t.status !== 'done')
      .filter((t) => !t.estimated_minutes || Number(t.estimated_minutes) <= freeSlot.minutes)
      .sort(compareTaskUrgency)
      .slice(0, 3);
  }, [data.tasks, freeSlot]);

  // Tomorrow preview
  const tomorrowSchedules = useMemo(
    () =>
      uniqueSchedules(data.schedules)
        .filter((s) => !isPointReminder(s) && scheduleOnDay(s, tomorrow))
        .sort((a, b) => (a.start_time ?? '23:59').localeCompare(b.start_time ?? '23:59')),
    [data.schedules, tomorrow],
  );

  // Rule-based vs AI daily brief (never flashes old system advice when AI brief is enabled!)
  const systemBrief = useMemo(() => {
    const parts: string[] = [];
    if (todayNormalSchedules.length) {
      parts.push(`今日共 ${todayNormalSchedules.length} 项日程，已完成 ${schedDoneCount} 项`);
    } else {
      parts.push('今日暂无固定日程，可按优先级推进待办');
    }
    if (plannedMinutes > 0) {
      parts.push(`计划投入 ${formatMinutesLabel(plannedMinutes)}，已专注 ${formatMinutesLabel(actualFocusMinutes)}`);
    } else if (actualFocusMinutes > 0) {
      parts.push(`今日已专注 ${formatMinutesLabel(actualFocusMinutes)}`);
    }
    if (freeSlot) {
      parts.push(`下一段空闲 ${freeSlot.start}–${freeSlot.end}（${formatMinutesLabel(freeSlot.minutes)}）`);
    }
    return parts.join('；') + '。';
  }, [todayNormalSchedules.length, schedDoneCount, plannedMinutes, actualFocusMinutes, freeSlot]);

  const [aiBriefText, setAiBriefText] = useState<string | null>(null);
  useEffect(() => {
    if (!aiBriefEnabled) {
      setAiBriefText(null);
      return;
    }
    // Synthesize contextual personalized brief cleanly without flashing system text
    setAiBriefText(null);
    const timer = window.setTimeout(() => {
      const topTask = todayUnfinishedTasks[0];
      const nextEv = nextItems[0];
      const lines: string[] = [];
      if (nextEv) {
        lines.push(
          `当前优先关注「${nextEv.title}」（${nextEv.start_time ? scheduleTime(nextEv) : '今天'}）。`,
        );
      }
      if (topTask && freeSlot) {
        lines.push(
          `建议利用 ${freeSlot.start}–${freeSlot.end} 的 ${formatMinutesLabel(freeSlot.minutes)} 空闲推进「${topTask.title}」。`,
        );
      } else if (topTask) {
        lines.push(`今日重点待办为「${topTask.title}」，可拆分为一次 25 分钟专注启动。`);
      } else {
        lines.push('当前重点事项已清空，适合复盘或预热明日计划。');
      }
      setAiBriefText(lines.join(' '));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [aiBriefEnabled, todayUnfinishedTasks, nextItems, freeSlot]);

  const agenda = useMemo(
    () => todayAllSchedules.map((s) => ({
      key: `schedule-${s.id}`,
      title: data.tasks.find((t) => t.id === s.task_id)?.title ?? s.title,
      task: data.tasks.find((t) => t.id === s.task_id),
      schedule: s,
      period: s.period,
      start: s.period === 'exact' ? (s.date < today ? '00:00' : s.start_time) : null,
      end: s.period === 'exact' && !s.reminder ? (s.end_date && s.end_date > today ? '23:59' : s.end_time) : null,
    })),
    [todayAllSchedules, data.tasks, today],
  );
  const active = agenda.filter((entry) => !entryDone(entry));
  const deadlines = data.tasks
    .filter((task) => task.status !== 'done' && task.due_date)
    .sort(compareDeadlines);
  const overdue = deadlines.filter((task) => deadline(task, now).tone === 'overdue');
  const upcoming = deadlines.filter(
    (task) => deadline(task, now).tone !== 'overdue' && task.due_date! <= addDays(today, 7),
  );
  const summary = [
    active.length ? `今天 ${active.length} 项安排` : '',
    upcoming.length ? `7 天内有 ${upcoming.length} 个截止` : '',
    overdue.length ? `${overdue.length} 项逾期` : '',
    pendingReminders.length ? `${pendingReminders.length} 条待处理提醒` : '',
  ].filter(Boolean);

  const [emptyReady, setEmptyReady] = useState(active.length === 0);
  useEffect(() => {
    if (active.length) {
      setEmptyReady(false);
      return;
    }
    const timer = setTimeout(() => setEmptyReady(true), 260);
    return () => clearTimeout(timer);
  }, [active.length]);
  const events = data.events.filter((event) => event.date === today);

  function moveModule(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= dashboardModules.length) return;
    const next = [...dashboardModules];
    [next[index], next[target]] = [next[target], next[index]];
    void setDashboardModules(next);
  }

  function toggleModule(id: DashboardModuleId) {
    void setDashboardModules(
      dashboardModules.map((m) => (m.id === id ? { ...m, visible: !m.visible } : m)),
    );
  }

  return (
    <div className="dashboard-page">
      <motion.div variants={entrance} className="dashboard-status">
        <h1>{dateHeading(today)}</h1>
        <div className="button-group">
          <button
            className="icon-button"
            aria-label="首页模块设置"
            title="自定义首页模块显示与排序"
            onClick={() => setConfiguringModules(true)}
          >
            <SlidersHorizontal size={17} />
          </button>
          <button
            className="icon-button"
            aria-label="查看月历"
            title="查看月历"
            onClick={onCalendar}
          >
            <CalendarDays size={18} />
          </button>
          <button
            className="icon-button"
            aria-label="恢复默认布局"
            title="恢复默认布局"
            disabled={
              Math.abs(dashboardLayout.columns - defaultLayout.columns) < 0.001 &&
              Math.abs(dashboardLayout.rows - defaultLayout.rows) < 0.001
            }
            onClick={() => void setDashboardLayout({ ...defaultLayout }).catch(() => {})}
          >
            <RotateCcw size={17} />
          </button>
          <button className="primary" onClick={() => edit({ table: 'tasks' })}>
            <Plus size={16} />
            新建任务
          </button>
        </div>
      </motion.div>

      {summary.length > 0 && (
        <p className="dashboard-summary">
          {summary.map((text, index) => (
            <span key={text} className={text.includes('逾期') ? 'overdue-text' : ''}>
              {index > 0 && <b aria-hidden="true">·</b>}
              {text}
            </span>
          ))}
        </p>
      )}

      {/* V2 Executive Hero Row: Progress Rings + Daily Brief/AI + Next Up */}
      {(moduleVisible('progress') || moduleVisible('brief') || moduleVisible('next')) && (
        <motion.div variants={entrance} className="dash-v2-hero">
          {moduleVisible('progress') && (
            <section className="dash-v2-card">
              <div className="dash-v2-card-head">
                <h3>
                  <BarChart3 size={15} /> 今日进度
                </h3>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => openDailyStats(today)}
                >
                  每日统计 <ArrowUpRight size={13} />
                </button>
              </div>
              <div
                className="dash-rings-wrap"
                role="button"
                tabIndex={0}
                onClick={() => openDailyStats(today)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') openDailyStats(today);
                }}
              >
                <ProgressRings schedulePct={schedulePct} taskPct={taskPct} timePct={timePct} />
                <div className="dash-ring-legend">
                  <div className="dash-ring-legend-row">
                    <i style={{ background: 'var(--primary)' }} />
                    <span>
                      日程 {schedDoneCount}/{todayNormalSchedules.length} ({schedulePct}%)
                    </span>
                  </div>
                  <div className="dash-ring-legend-row">
                    <i style={{ background: 'var(--done)' }} />
                    <span>
                      任务 {todayDoneTasks}/{todayRelevantTasks.length} ({taskPct}%)
                    </span>
                  </div>
                  <div className="dash-ring-legend-row">
                    <i style={{ background: 'var(--today)' }} />
                    <span>
                      专注 {actualFocusMinutes}m / {plannedMinutes}m ({timePct}%)
                    </span>
                  </div>
                </div>
              </div>
            </section>
          )}

          {moduleVisible('brief') && (
            <section className="dash-v2-card">
              <div className="dash-v2-card-head">
                <h3>
                  <Sparkles size={15} /> {aiBriefEnabled ? 'AI 个性化建议' : '每日简报'}
                </h3>
                <div className="button-group">
                  <button
                    type="button"
                    className={`text-button ${aiBriefEnabled ? 'selected' : ''}`}
                    onClick={() => void setAiBriefEnabled(!aiBriefEnabled)}
                  >
                    {aiBriefEnabled ? '切回简报' : '开启 AI 建议'}
                  </button>
                </div>
              </div>
              <p style={{ fontSize: '0.88rem', color: 'var(--text-2)', lineHeight: 1.55 }}>
                {aiBriefEnabled ? (aiBriefText ?? '正在结合今日日程与待办整理建议…') : systemBrief}
              </p>
              <div className="button-group" style={{ marginTop: 'auto' }}>
                <button
                  type="button"
                  onClick={() => launchFocus({ title: nextItems[0]?.title ?? '今日专注' })}
                >
                  <Play size={14} /> 快速专注
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openAiWithContext({
                      kind: 'freeSlot',
                      title: '今日工作台简报',
                      summary: systemBrief,
                      prompt: '结合我今天的日程、截止和空闲时间，帮我梳理接下来最值得做的事。',
                    })
                  }
                >
                  <Sparkles size={14} /> 深入问 AI
                </button>
              </div>
            </section>
          )}

          {moduleVisible('next') && (
            <section className="dash-v2-card">
              <div className="dash-v2-card-head">
                <h3>
                  <Clock size={15} /> 接下来
                </h3>
                <span className="item-meta">{nextItems.length} 项</span>
              </div>
              <div className="dash-mini-list">
                {nextItems.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="dash-mini-item"
                    style={s.tint ? { borderLeft: `3px solid ${s.tint}` } : undefined}
                    onClick={() => edit({ table: 'schedules', record: s })}
                  >
                    <span className="item-title" style={{ fontSize: '0.84rem' }}>
                      {isPointReminder(s) ? '🔔 ' : ''}
                      {s.title}
                    </span>
                    <span className="item-meta tabular-nums" style={{ fontSize: '0.76rem' }}>
                      {scheduleTime(s)}
                    </span>
                  </button>
                ))}
                {!nextItems.length && <p className="field-hint">今天后续暂无待办日程或提醒。</p>}
              </div>
            </section>
          )}
        </motion.div>
      )}

      {/* V2 Smart Strip: Free Slot + Pending Reminders + Today Todos + Tomorrow Preview */}
      {(moduleVisible('freeSlot') ||
        moduleVisible('reminders') ||
        moduleVisible('todayTasks') ||
        moduleVisible('tomorrow')) && (
        <motion.div variants={entrance} className="dash-v2-strip">
          {moduleVisible('freeSlot') && (
            <section className="dash-v2-card">
              <div className="dash-v2-card-head">
                <h3>
                  <Clock size={15} /> 下一段空闲时间
                </h3>
                <span className="item-meta">留 {reminders.bufferMinutes}m 缓冲</span>
              </div>
              {freeSlot ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
                    <strong className="tabular-nums" style={{ fontSize: '1.05rem' }}>
                      {freeSlot.start} – {freeSlot.end}
                    </strong>
                    <span className="badge">{formatMinutesLabel(freeSlot.minutes)}</span>
                  </div>
                  {freeRecommendations.length > 0 && (
                    <div className="dash-mini-list">
                      {freeRecommendations.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className="dash-mini-item"
                          onClick={() =>
                            edit({
                              table: 'schedules',
                              defaults: {
                                task_id: t.id,
                                title: t.title,
                                date: today,
                                period: 'exact',
                                start_time: freeSlot.start,
                                end_time: freeSlot.end,
                              },
                            })
                          }
                        >
                          <span className="item-title" style={{ fontSize: '0.82rem' }}>
                            {t.title}
                          </span>
                          <span className="item-meta" style={{ fontSize: '0.75rem' }}>
                            {t.estimated_minutes ? `${t.estimated_minutes}m` : '安排'}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() =>
                      openAiWithContext({
                        kind: 'freeSlot',
                        title: `空闲时段 ${freeSlot.start}–${freeSlot.end}`,
                        summary: `今天 ${freeSlot.start}–${freeSlot.end} 有 ${formatMinutesLabel(freeSlot.minutes)} 空闲（已预留 ${reminders.bufferMinutes} 分钟缓冲）`,
                        prompt: `请帮我把今天 ${freeSlot.start} 到 ${freeSlot.end} 的空闲时间合理安排给最合适的未完成任务。`,
                      })
                    }
                  >
                    <Sparkles size={13} /> 让 AI 安排这段空闲
                  </button>
                </>
              ) : (
                <p className="field-hint">今日剩余时段已排满或临近结束。</p>
              )}
            </section>
          )}

          {moduleVisible('reminders') && (
            <section className="dash-v2-card">
              <div className="dash-v2-card-head">
                <h3>
                  <Bell size={15} /> 待处理提醒
                </h3>
                {onOpenReminders && (
                  <button type="button" className="text-button" onClick={onOpenReminders}>
                    提醒中心 <ArrowUpRight size={13} />
                  </button>
                )}
              </div>
              <div className="dash-mini-list">
                {pendingReminders.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className="dash-mini-item"
                    onClick={() => edit({ table: 'schedules', record: r })}
                  >
                    <span className="item-title" style={{ fontSize: '0.82rem' }}>
                      {r.title}
                    </span>
                    <span className="item-meta" style={{ fontSize: '0.75rem' }}>
                      {r.start_time} · {pointReminderState(r, now, reminders.marks[scheduleSlotKey(r)])}
                    </span>
                  </button>
                ))}
                {!pendingReminders.length && <p className="field-hint">当前没有待处理的独立提醒。</p>}
              </div>
            </section>
          )}

          {moduleVisible('todayTasks') && (
            <section className="dash-v2-card">
              <div className="dash-v2-card-head">
                <h3>
                  <CheckCircle2 size={15} /> 今日待办
                </h3>
                {onOpenTasksAll && (
                  <button type="button" className="text-button" onClick={onOpenTasksAll}>
                    全部任务 <ArrowUpRight size={13} />
                  </button>
                )}
              </div>
              <div className="dash-mini-list">
                {todayUnfinishedTasks.slice(0, 4).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className="dash-mini-item"
                    onClick={() => edit({ table: 'tasks', record: t })}
                  >
                    <span className="item-title" style={{ fontSize: '0.82rem' }}>
                      {t.urgency === 'urgent' ? '🔥 ' : ''}
                      {t.title}
                    </span>
                    <span className="item-meta" style={{ fontSize: '0.75rem' }}>
                      {t.due_time || (t.due_date === today ? '今天截止' : '紧急')}
                    </span>
                  </button>
                ))}
                {!todayUnfinishedTasks.length && (
                  <p className="field-hint">今日待办已全部完成（可在全部任务中查看已完成）。</p>
                )}
              </div>
            </section>
          )}

          {moduleVisible('tomorrow') && (
            <section className="dash-v2-card">
              <div className="dash-v2-card-head">
                <h3>
                  <CalendarDays size={15} /> 明日安排预览
                </h3>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => onDateSelect(tomorrow)}
                >
                  查看明日 <ArrowUpRight size={13} />
                </button>
              </div>
              <div className="dash-mini-list">
                {tomorrowSchedules.slice(0, 4).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="dash-mini-item"
                    onClick={() => edit({ table: 'schedules', record: s })}
                  >
                    <span className="item-title" style={{ fontSize: '0.82rem' }}>
                      {s.title}
                    </span>
                    <span className="item-meta tabular-nums" style={{ fontSize: '0.75rem' }}>
                      {scheduleTime(s)}
                    </span>
                  </button>
                ))}
                {!tomorrowSchedules.length && <p className="field-hint">明天暂未安排具体日程。</p>}
              </div>
            </section>
          )}
        </motion.div>
      )}

      <motion.section
        variants={entrance}
        className="horizon-section"
        aria-labelledby="horizon-title"
      >
        <div className="view-section-heading">
          <h2 id="horizon-title">时间地平线</h2>
          <span>
            {formatDate(today)} 至 {formatDate(addDays(today, 13))}
          </span>
        </div>
        <DateStrip start={today} count={14} selected={today} onSelect={onDateSelect} now={now} />
        <div className="horizon-legend">
          <span>
            <i className="deadline-dot tone-today" />
            今天截止
          </span>
          <span>
            <i className="deadline-dot tone-soon" />7 天内截止
          </span>
          <span>
            <i className="legend-load" />
            安排量
          </span>
        </div>
      </motion.section>

      <DashboardLayout
        today={
          <motion.section
            variants={entrance}
            className="today-agenda"
            aria-labelledby="today-title"
          >
            <div className="view-section-heading">
              <h2 id="today-title">今天</h2>
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={showDone}
                  onChange={(event) => setShowDone(event.target.checked)}
                />
                显示已完成
              </label>
            </div>
            <AgendaDeadlines
              key={today}
              date={today}
              data={data}
              today
              showDone={showDone}
              now={now}
              edit={edit}
            />
            <AgendaViewport
              date={today}
              today
              entries={agenda}
              events={events}
              showDone={showDone}
              now={now}
              edit={edit}
              className="dashboard-agenda-scroll"
              visitKey={visitKey}
            >
              {emptyReady && !active.length && !showDone && (
                <Empty
                  action={() => edit({ table: 'schedules', defaults: { date: today } })}
                  label="安排今天"
                >
                  {agenda.length ? '今天的安排已完成。' : '今天还没有执行安排。'}
                </Empty>
              )}
            </AgendaViewport>
          </motion.section>
        }
        deadlines={
          <motion.section
            variants={entrance}
            className="deadline-section"
            aria-labelledby="deadline-title"
          >
            <div className="view-section-heading">
              <h2 id="deadline-title">即将截止</h2>
              <span>{deadlines.length} 项未完成</span>
            </div>
            <div className="deadline-list stable-scroll" tabIndex={0} aria-label="截止倒计时列表">
              <AnimatePresence initial={false}>
                {deadlines.map((task) => (
                  <TaskRow key={task.id} task={task} edit={edit} variant="deadline" now={now} />
                ))}
              </AnimatePresence>
              {!deadlines.length && <Empty>没有待完成的截止事项。</Empty>}
            </div>
          </motion.section>
        }
        projects={
          <motion.section
            variants={entrance}
            className="project-section"
            aria-labelledby="project-title"
          >
            <div className="view-section-heading">
              <h2 id="project-title">项目进展</h2>
              <button className="text-button" onClick={() => edit({ table: 'projects' })}>
                <Plus size={14} />
                新建项目
              </button>
            </div>
            <div
              className="project-progress-scroll stable-scroll"
              tabIndex={0}
              aria-label="项目进展列表"
            >
              {data.projects.map((project) => {
                const state = stageState(project, data.stages, data.tasks, today);
                return (
                  <div
                    className="project-overview-row"
                    key={project.id}
                    style={projectStyle(allData.projects, project.id)}
                  >
                    <button
                      type="button"
                      className="project-overview-title"
                      onClick={() => onProjectSelect(project.id)}
                    >
                      <i />
                      {project.title}
                      <ArrowUpRight size={14} />
                    </button>
                    <div className="stage-segments">
                      {state.ordered.length ? (
                        state.ordered.map((stage) => {
                          const tasks = allData.tasks.filter((task) => task.stage_id === stage.id);
                          const done = tasks.filter((task) => task.status === 'done').length;
                          const progress = tasks.length
                            ? Math.round((done / tasks.length) * 100)
                            : 0;
                          const current = state.active.some((a) => a.id === stage.id);
                          return (
                            <button
                              type="button"
                              key={stage.id}
                              className={`stage-segment ${current ? 'current' : ''}`}
                              aria-label={`${stage.title}，${formatDate(stage.start_date)}至${formatDate(stage.end_date)}，${done}/${tasks.length} 项完成`}
                              onClick={() => edit({ table: 'stages', record: stage })}
                            >
                              <span
                                role="progressbar"
                                aria-label={stage.title}
                                aria-valuenow={progress}
                                aria-valuemin={0}
                                aria-valuemax={100}
                              >
                                <i style={{ width: `${progress}%` }} />
                              </span>
                            </button>
                          );
                        })
                      ) : (
                        <span className="no-stage">暂无阶段</span>
                      )}
                    </div>
                    <span className="project-phase-label">
                      {state.ordered.length
                        ? `阶段${['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][state.index] ?? state.index}/共${state.ordered.length}段`
                        : '暂无阶段'}
                      <b>·</b>
                      {state.remaining} 项待完成
                    </span>
                  </div>
                );
              })}
              {!data.projects.length && (
                <Empty action={() => edit({ table: 'projects' })} label="创建项目">
                  还没有项目
                </Empty>
              )}
            </div>
          </motion.section>
        }
      />

      <AnimatePresence>
        {configuringModules && (
          <Modal title="首页模块显示与排序" close={() => setConfiguringModules(false)}>
            <div className="editor-body modal-scroll">
              <p className="field-hint" style={{ marginBottom: 12 }}>
                控制首页上方工作台卡片的显示与顺序；下方时间地平线、今日时间轴和分栏布局支持拖拽分隔线调整。
              </p>
              <div className="dash-mini-list">
                {dashboardModules.map((mod, idx) => (
                  <div key={mod.id} className="dash-mini-item">
                    <span>{dashboardModuleLabels[mod.id]}</span>
                    <div className="button-group">
                      <button
                        type="button"
                        className="icon-button"
                        disabled={idx === 0}
                        aria-label="上移"
                        onClick={() => moveModule(idx, -1)}
                      >
                        <ArrowUp size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        disabled={idx === dashboardModules.length - 1}
                        aria-label="下移"
                        onClick={() => moveModule(idx, 1)}
                      >
                        <ArrowDown size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={mod.visible ? '隐藏模块' : '显示模块'}
                        onClick={() => toggleModule(mod.id)}
                      >
                        {mod.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <footer className="modal-footer">
              <button
                type="button"
                onClick={() => void setDashboardModules(defaultDashboardModules)}
              >
                恢复默认
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => setConfiguringModules(false)}
              >
                完成
              </button>
            </footer>
          </Modal>
        )}
      </AnimatePresence>
    </div>
  );
}
