import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import {
  Bell,
  BellOff,
  Check,
  Clock,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  AlarmClock,
} from 'lucide-react';
import { useStore } from '../state';
import { useV2 } from '../v2-state';
import { activeData, uniqueSchedules } from '../domain/records';
import { localDate } from '../domain/dates';
import {
  afterMinutes,
  isPointReminder,
  parseNaturalPointReminder,
  pointReminderState,
  scheduleSlotKey,
} from '../domain/v2-planning';
import { formatDate } from '../presentation/view';
import { useContentEntrance } from '../components/motion';
import { useClock } from '../components/Timeline';
import { Empty } from '../components/Items';
import SquishSwitch from '../vendor/squish-switch/SquishSwitch';
import type { EditorSpec } from '../components/Editor';
import type { Schedule } from '../domain/model';

type FilterTab = 'pending' | 'today' | 'all' | 'handled';

export function RemindersPage({ edit }: { edit: (spec: EditorSpec) => void }) {
  const entrance = useContentEntrance();
  const { data: allData, save, remove, busy, notify, report } = useStore();
  const {
    reminders,
    setReminderMark,
    setPlannerAlerts,
    setBufferMinutes,
    reminderNotify,
    setReminderNotify,
    openAiWithContext,
  } = useV2();
  const data = activeData(allData);
  const now = useClock();
  const today = localDate(now);

  const [tab, setTab] = useState<FilterTab>('pending');
  const [quickInput, setQuickInput] = useState('');
  const [quickError, setQuickError] = useState('');
  const [alertsDraft, setAlertsDraft] = useState(reminders.alerts);
  useEffect(() => {
    setAlertsDraft(reminders.alerts);
  }, [reminders.alerts]);

  const allPoints = useMemo(
    () =>
      uniqueSchedules(data.schedules)
        .filter(isPointReminder)
        .sort(
          (a, b) =>
            a.date.localeCompare(b.date) ||
            (a.start_time ?? '').localeCompare(b.start_time ?? '') ||
            a.created_at.localeCompare(b.created_at),
        ),
    [data.schedules],
  );

  const classified = useMemo(() => {
    const pending: Schedule[] = [];
    const todayList: Schedule[] = [];
    const handled: Schedule[] = [];
    for (const s of allPoints) {
      const st = pointReminderState(s, now, reminders.marks[scheduleSlotKey(s)]);
      if (st === '已完成' || st === '已跳过' || st === '已取消') {
        handled.push(s);
      } else {
        if (st === '待处理' || s.date <= today) pending.push(s);
        if (s.date === today) todayList.push(s);
      }
    }
    return { pending, todayList, handled };
  }, [allPoints, now, reminders.marks, today]);

  const list =
    tab === 'pending'
      ? classified.pending
      : tab === 'today'
        ? classified.todayList
        : tab === 'handled'
          ? classified.handled
          : allPoints;

  async function addQuick(e: FormEvent) {
    e.preventDefault();
    if (!quickInput.trim() || busy) return;
    setQuickError('');
    const parsed = parseNaturalPointReminder(quickInput, today, now);
    const fallback = afterMinutes(15, now);
    const stamp = new Date().toISOString();
    const record: Schedule = {
      id: crypto.randomUUID(),
      task_id: null,
      title: parsed ? parsed.title : quickInput.trim(),
      date: parsed ? parsed.date : fallback.date,
      period: 'exact',
      start_time: parsed ? parsed.time : fallback.time,
      end_time: null,
      notes: '',
      reminder: 'once',
      place: '',
      address: '',
      created_at: stamp,
      updated_at: stamp,
      completed_at: null,
    };
    try {
      await save('schedules', record);
      setQuickInput('');
      notify(`已创建提醒：${record.date} ${record.start_time} ${record.title}`);
    } catch (err) {
      setQuickError(err instanceof Error ? err.message : String(err));
    }
  }

  async function snooze(s: Schedule, mins: number) {
    const next = afterMinutes(mins, now);
    try {
      await save('schedules', {
        ...s,
        date: next.date,
        start_time: next.time,
        snoozed: 'yes',
        completed_at: null,
        updated_at: new Date().toISOString(),
      });
      notify(`已推迟 ${mins} 分钟，将在 ${next.time} 提醒`);
    } catch (err) {
      report(err);
    }
  }

  async function toggleDone(s: Schedule) {
    const done = !s.completed_at;
    try {
      await save('schedules', {
        ...s,
        completed_at: done ? new Date().toISOString() : null,
        snoozed: null,
        updated_at: new Date().toISOString(),
      });
      notify(done ? '提醒已完成' : '已恢复为待提醒');
    } catch (err) {
      report(err);
    }
  }

  return (
    <div className="tasks-page">
      <motion.div variants={entrance} className="page-heading">
        <div>
          <h1>提醒中心</h1>
          <p className="item-meta">
            独立提醒事项不占用日程计划时长；支持单次、持续提醒、稍后提醒与桌面通知。
          </p>
        </div>
        <div className="button-group">
          <button
            className="primary"
            onClick={() =>
              edit({
                table: 'schedules',
                defaults: {
                  date: today,
                  period: 'exact',
                  start_time: afterMinutes(30, now).time,
                  reminder: 'once',
                },
              })
            }
          >
            <Plus size={16} />
            新建提醒
          </button>
        </div>
      </motion.div>

      <motion.form
        variants={entrance}
        className="quick-add"
        onSubmit={(e) => void addQuick(e)}
      >
        <Bell size={18} />
        <input
          aria-label="快速添加提醒"
          value={quickInput}
          onChange={(e) => setQuickInput(e.target.value)}
          placeholder="例如：30分钟后提醒我喝水、明天下午3点提醒我交报告…"
        />
        <button type="submit" disabled={!quickInput.trim() || busy}>
          添加提醒
        </button>
      </motion.form>
      {quickError && (
        <p role="alert" className="form-error">
          {quickError}
        </p>
      )}

      <div className="task-toolbar">
        <div className="segmented" role="group" aria-label="提醒筛选">
          {(
            [
              ['pending', `待处理 (${classified.pending.length})`],
              ['today', `今日 (${classified.todayList.length})`],
              ['all', `全部 (${allPoints.length})`],
              ['handled', `已处理 (${classified.handled.length})`],
            ] as [FilterTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              className={tab === id ? 'selected' : ''}
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <section className="panel task-group">
        {list.map((s) => {
          const mark = reminders.marks[scheduleSlotKey(s)];
          const state = pointReminderState(s, now, mark);
          const isDone = Boolean(s.completed_at);
          return (
            <div
              key={s.id}
              className={`task-row ${isDone ? 'is-done' : ''}`}
              style={
                s.tint
                  ? ({ '--project-color': s.tint, borderLeft: `3px solid ${s.tint}` } as React.CSSProperties)
                  : undefined
              }
            >
              <button
                type="button"
                className={`check-button ${isDone ? 'done' : ''}`}
                aria-label={isDone ? '取消完成提醒' : '标记提醒完成'}
                onClick={() => void toggleDone(s)}
              >
                {isDone && <Check size={14} />}
              </button>
              <button
                type="button"
                className="item-main"
                onClick={() => edit({ table: 'schedules', record: s })}
              >
                <span className="item-title">{s.title}</span>
                <span className="item-meta">
                  <AlarmClock size={13} />
                  <span>
                    {formatDate(s.date)} {s.start_time}
                  </span>
                  <span>
                    {s.reminder === 'once' ? '单次提醒' : `每 ${s.reminder} 分钟持续提醒`}
                  </span>
                  {s.repeat_stop && (
                    <span>
                      结束：{s.repeat_stop === 'done' ? '直到完成' : /^\d+$/.test(s.repeat_stop) ? `响 ${s.repeat_stop} 次` : `至 ${s.repeat_stop}`}
                    </span>
                  )}
                  <span className={`badge ${state === '待处理' ? 'overdue-text' : ''}`}>{state}</span>
                </span>
              </button>
              <div className="button-group">
                {!isDone && (
                  <>
                    <button type="button" className="text-button" onClick={() => void snooze(s, 15)}>
                      <Clock size={13} /> +15分
                    </button>
                    <button type="button" className="text-button" onClick={() => void snooze(s, 60)}>
                      +1小时
                    </button>
                  </>
                )}
                {mark && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => void setReminderMark(scheduleSlotKey(s), null)}
                  >
                    <RotateCcw size={13} /> 恢复提醒
                  </button>
                )}
                <button
                  type="button"
                  className="icon-button"
                  title="向 AI 询问此提醒"
                  onClick={() =>
                    openAiWithContext({
                      kind: 'reminder',
                      id: s.id,
                      title: s.title,
                      summary: `提醒事项「${s.title}」，时间 ${s.date} ${s.start_time ?? ''}，类型 ${s.reminder === 'once' ? '单次' : `每${s.reminder}分钟`}`,
                    })
                  }
                >
                  <Sparkles size={14} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  title="删除提醒"
                  onClick={() => void remove('schedules', s.id)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          );
        })}
        {!list.length && (
          <Empty
            action={() =>
              edit({
                table: 'schedules',
                defaults: {
                  date: today,
                  period: 'exact',
                  start_time: afterMinutes(30, now).time,
                  reminder: 'once',
                },
              })
            }
            label="新建一条提醒"
          >
            当前分类下没有提醒事项。
          </Empty>
        )}
      </section>

      <section className="panel settings-section">
        <h2>提醒与通知规则</h2>
        <div className="setting-row">
          <span className="setting-icon">
            {reminderNotify ? <Bell size={18} /> : <BellOff size={18} />}
          </span>
          <div>
            <h3>桌面系统通知</h3>
            <p>到点自动弹出 Windows 通知；已完成或已删除的事项会立即停止提醒</p>
          </div>
          <SquishSwitch
            ariaLabel="桌面系统通知"
            checked={reminderNotify}
            onChange={(v) => void setReminderNotify(v)}
            width={44}
            height={26}
            trackColor="var(--scroll-thumb)"
            trackOnColor="var(--primary)"
            thumbColor="var(--on-primary)"
            thumbOnColor="var(--on-primary)"
          />
        </div>
        <div className="setting-row">
          <span className="setting-icon">
            <Clock size={18} />
          </span>
          <div>
            <h3>默认日程提前提醒（分钟）</h3>
            <p>多个时间点用英文逗号分隔，支持 0,5,15,30,60,1440,-1（0 为准时，-1 为结束提醒）</p>
          </div>
          <input
            aria-label="默认日程提醒分钟"
            style={{ width: 120 }}
            value={alertsDraft}
            onChange={(e) => setAlertsDraft(e.target.value)}
            onBlur={() => {
              const v = alertsDraft.trim();
              if (v !== reminders.alerts) void setPlannerAlerts(v).catch(report);
            }}
          />
        </div>
        <div className="setting-row">
          <span className="setting-icon">
            <Sparkles size={18} />
          </span>
          <div>
            <h3>AI 日程缓冲时间（分钟）</h3>
            <p>计算下一段空闲时间与 AI 智能顺延时，在相邻日程之间保留的最小缓冲间隔</p>
          </div>
          <input
            aria-label="AI 缓冲时间"
            type="number"
            min={0}
            max={120}
            style={{ width: 88 }}
            value={reminders.bufferMinutes}
            onChange={(e) => void setBufferMinutes(Number(e.target.value) || 0)}
          />
        </div>
      </section>
    </div>
  );
}
