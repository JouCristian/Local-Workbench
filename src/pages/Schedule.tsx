import { ViewSwitch } from '../components/PageTransition';
import { activeData } from '../domain/records';
import { useContentEntrance } from '../components/motion';
import { motion } from 'motion/react';
import { useMemo, useRef, useState } from 'react';
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Flag,
  CalendarDays,
  ZoomIn,
  ZoomOut,
  ListTodo,
  Bell,
} from 'lucide-react';
import { useStore } from '../state';
import { addDays, calendarDate } from '../domain/dates';
import { validDate } from '../domain/model';
import { agendaForDate, dateHeading } from '../presentation/view';
import { DateStrip } from '../components/DateStrip';
import { DatePicker, Popover } from '../components/Controls';
import { useClock } from '../components/Timeline';
import { AgendaDeadlines, AgendaViewport } from '../components/AgendaViewport';
import { ScheduleListView, ScheduleMultiDayView } from '../components/ScheduleMultiView';
import type { EditorSpec } from '../components/Editor';

type ScheduleViewMode = 'day' | '3day' | '7day' | 'list';

function ScheduleHelp() {
  const [help, setHelp] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="icon-button help-trigger"
        aria-label="日程说明"
        aria-expanded={help}
        onClick={() => setHelp(!help)}
      >
        <CircleHelp size={16} />
      </button>
      <Popover
        label="日程说明"
        open={help}
        close={() => setHelp(false)}
        anchor={anchor}
        className="help-popover"
      >
        <p>支持一日、三日、七日时间轴、日程清单及月历/年历视图。</p>
        <p>在多日时间轴中：按住拖动日程移动/跨日，拖动底边调整时长，框选空白新建，Ctrl + 滚轮缩放刻度。</p>
        <p>展开右侧「待安排任务」可直接把任务拖入时间轴；右键日程块可快捷专注、推迟或取消。</p>
      </Popover>
    </>
  );
}

export function SchedulePage({
  today,
  date,
  setDate,
  edit,
  onCalendar,
}: {
  today: string;
  date: string;
  setDate: (date: string) => void;
  edit: (spec: EditorSpec) => void;
  onCalendar?: () => void;
}) {
  const entrance = useContentEntrance();
  const { data: allData } = useStore();
  const data = activeData(allData);
  const now = useClock();
  const [showDone, setShowDone] = useState(false);
  const [viewMode, setViewMode] = useState<ScheduleViewMode>('day');
  const [pxPerHour, setPxPerHour] = useState(56);
  const [showTaskDock, setShowTaskDock] = useState(false);

  const weekStart = addDays(date, -((calendarDate(date).getDay() + 6) % 7));
  const isToday = date === today;
  const agenda = agendaForDate(data, date).filter((entry) => entry.schedule);
  const events = data.events.filter((event) => event.date === date);

  const visibleDays = useMemo(() => {
    if (viewMode === '3day') return [date, addDays(date, 1), addDays(date, 2)];
    if (viewMode === '7day') return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    return [date];
  }, [viewMode, date, weekStart]);

  const unscheduledTasks = useMemo(() => {
    const scheduledTaskIds = new Set(
      data.schedules.filter((s) => s.task_id && !s.completed_at).map((s) => s.task_id!),
    );
    return data.tasks
      .filter((t) => t.status !== 'done' && !scheduledTaskIds.has(t.id))
      .slice(0, 24);
  }, [data.tasks, data.schedules]);

  const stepDays = viewMode === '3day' ? 3 : viewMode === '7day' ? 7 : 7;

  return (
    <div className="schedule-page">
      <motion.div variants={entrance} className="page-heading">
        <h1>日程</h1>
        <div className="button-group">
          <div className="segmented" role="group" aria-label="日程视图切换">
            {(
              [
                ['day', '一日'],
                ['3day', '三日'],
                ['7day', '七日'],
                ['list', '清单'],
              ] as [ScheduleViewMode, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={viewMode === id ? 'selected' : ''}
                aria-pressed={viewMode === id}
                onClick={() => setViewMode(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {onCalendar && (
            <button
              type="button"
              onClick={onCalendar}
              title="月历 / 年历视图"
            >
              <CalendarDays size={15} />
              月历/年历
            </button>
          )}
          <button
            type="button"
            className={showTaskDock ? 'selected' : ''}
            onClick={() => setShowTaskDock(!showTaskDock)}
            title="拖拽待安排任务到时间轴"
          >
            <ListTodo size={15} />
            拖入任务 ({unscheduledTasks.length})
          </button>
          <button
            type="button"
            onClick={() =>
              edit({
                table: 'schedules',
                defaults: { date, period: 'exact', start_time: '09:00', reminder: 'once' },
              })
            }
          >
            <Bell size={15} />
            提醒
          </button>
          <button onClick={() => edit({ table: 'events', defaults: { date } })}>
            <Flag size={15} />
            标记事件
          </button>
          <button
            className="primary"
            onClick={() => edit({ table: 'schedules', defaults: { date } })}
          >
            <Plus size={16} />
            新建日程
          </button>
        </div>
      </motion.div>

      <motion.div variants={entrance} className="schedule-date-navigation">
        <h2>{dateHeading(date)}</h2>
        <div className="button-group">
          {(viewMode === '3day' || viewMode === '7day') && (
            <>
              <button
                type="button"
                className="icon-button"
                aria-label="缩小时间轴"
                title="缩小刻度（Ctrl+滚轮）"
                onClick={() => setPxPerHour((p) => Math.max(36, p - 8))}
              >
                <ZoomOut size={16} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="放大时间轴"
                title="放大刻度（Ctrl+滚轮）"
                onClick={() => setPxPerHour((p) => Math.min(110, p + 8))}
              >
                <ZoomIn size={16} />
              </button>
            </>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label="上一周期"
            onClick={() => setDate(addDays(date, -stepDays))}
          >
            <ChevronLeft size={17} />
          </button>
          <button type="button" onClick={() => setDate(today)}>
            今天
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="下一周期"
            onClick={() => setDate(addDays(date, stepDays))}
          >
            <ChevronRight size={17} />
          </button>
          <DatePicker
            label="选择日程日期"
            value={date}
            clearable={false}
            onChange={(value) => {
              if (validDate(value)) setDate(value);
            }}
          />
        </div>
      </motion.div>

      <motion.div variants={entrance}>
        <DateStrip start={weekStart} count={7} selected={date} onSelect={setDate} now={now} />
      </motion.div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: showTaskDock ? 'minmax(0, 1fr) 248px' : 'minmax(0, 1fr)',
          gap: 14,
          alignItems: 'start',
          minHeight: 0,
        }}
      >
        <div style={{ minWidth: 0 }}>
          {viewMode === 'day' && (
            <ViewSwitch
              viewKey={date}
              order={Number(date.replaceAll('-', ''))}
              layout="viewport"
              className="schedule-day-switch"
            >
              <motion.section variants={entrance} className="daily-agenda">
                <div className="view-section-heading">
                  <h2>当天安排</h2>
                  <div className="agenda-toolbar">
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={showDone}
                        onChange={(event) => setShowDone(event.target.checked)}
                      />
                      显示已完成
                    </label>
                    <ScheduleHelp />
                  </div>
                </div>
                <AgendaDeadlines
                  date={date}
                  data={data}
                  today={isToday}
                  showDone={showDone}
                  now={now}
                  edit={edit}
                />
                <AgendaViewport
                  date={date}
                  today={isToday}
                  entries={agenda}
                  events={events}
                  showDone={showDone}
                  now={now}
                  edit={edit}
                  className="schedule-agenda-scroll"
                />
              </motion.section>
            </ViewSwitch>
          )}

          {(viewMode === '3day' || viewMode === '7day') && (
            <section className="daily-agenda">
              <div className="view-section-heading">
                <h2>{viewMode === '3day' ? '三日时间轴' : '七日时间轴'}</h2>
                <div className="agenda-toolbar">
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={showDone}
                      onChange={(event) => setShowDone(event.target.checked)}
                    />
                    显示已完成
                  </label>
                  <ScheduleHelp />
                </div>
              </div>
              <ScheduleMultiDayView
                data={data}
                days={visibleDays}
                today={today}
                now={now}
                showDone={showDone}
                pxPerHour={pxPerHour}
                onZoomChange={setPxPerHour}
                edit={edit}
                onSelectDate={(d) => {
                  setDate(d);
                  setViewMode('day');
                }}
              />
            </section>
          )}

          {viewMode === 'list' && (
            <section className="daily-agenda">
              <div className="view-section-heading">
                <h2>未来 14 天日程清单</h2>
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={showDone}
                    onChange={(event) => setShowDone(event.target.checked)}
                  />
                  显示已完成
                </label>
              </div>
              <ScheduleListView data={data} startDate={date} showDone={showDone} edit={edit} />
            </section>
          )}
        </div>

        {showTaskDock && (
          <aside className="panel" style={{ padding: 12, position: 'sticky', top: 8 }}>
            <h3 style={{ fontSize: '0.92rem', marginBottom: 6 }}>待安排任务</h3>
            <p className="field-hint" style={{ marginBottom: 10 }}>
              在三日/七日视图中，拖动任务卡片到时间轴即可直接排程。
            </p>
            <div className="dash-mini-list">
              {unscheduledTasks.map((t) => (
                <div
                  key={t.id}
                  className="dash-mini-item"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/workbench-task-id', t.id);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  style={t.tint ? { borderLeft: `3px solid ${t.tint}` } : undefined}
                >
                  <span className="item-title" style={{ fontSize: '0.82rem' }}>
                    {t.title}
                  </span>
                  <button
                    type="button"
                    className="text-button"
                    style={{ padding: '2px 4px', fontSize: '0.75rem' }}
                    onClick={() =>
                      edit({
                        table: 'schedules',
                        defaults: { task_id: t.id, title: t.title, date, period: 'exact', start_time: '10:00' },
                      })
                    }
                  >
                    排程
                  </button>
                </div>
              ))}
              {!unscheduledTasks.length && <p className="field-hint">所有未完成任务都已有安排。</p>}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
