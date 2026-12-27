import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  Play,
  CheckCircle2,
  SkipForward,
  Ban,
  Pencil,
  Trash2,
  Sparkles,
  CalendarArrowUp,
  Bell,
  Clock,
  MapPin,
} from 'lucide-react';
import type { Data, Schedule } from '../domain/model';
import { addDays, localDate, scheduleTime } from '../domain/dates';
import { uniqueSchedules } from '../domain/records';
import {
  checkScheduleConflicts,
  isPointReminder,
  minutesToHHmm,
  scheduleOnDay,
  scheduleSlotKey,
} from '../domain/v2-planning';
import { formatDate, timeMinutes, weekday } from '../presentation/view';
import { useStore } from '../state';
import { useV2 } from '../v2-state';
import { ContextMenu, type ContextMenuItem } from './ActionFeedback';
import type { EditorSpec } from './Editor';

type DragState =
  | {
      mode: 'move' | 'resize';
      schedule: Schedule;
      originY: number;
      origStartMin: number;
      origDuration: number;
      currentDay: string;
      currentStartMin: number;
      currentDuration: number;
    }
  | {
      mode: 'select';
      day: string;
      anchorMin: number;
      currentMin: number;
    };

function snap15(mins: number) {
  return Math.max(0, Math.min(23 * 60 + 45, Math.round(mins / 15) * 15));
}

function packLanes(items: Array<{ id: string; start: number; end: number }>) {
  const sorted = [...items].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const result = new Map<string, { lane: number; lanes: number }>();
  let cluster: typeof sorted = [];
  let clusterEnd = -1;
  let laneEnds: number[] = [];
  const flush = () => {
    for (const c of cluster) {
      const prev = result.get(c.id)!;
      result.set(c.id, { ...prev, lanes: Math.max(1, laneEnds.length) });
    }
  };
  for (const item of sorted) {
    if (item.start >= clusterEnd) {
      flush();
      cluster = [];
      laneEnds = [];
      clusterEnd = -1;
    }
    let lane = laneEnds.findIndex((e) => e <= item.start);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = item.end;
    result.set(item.id, { lane, lanes: 1 });
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  flush();
  return result;
}

export function ScheduleMultiDayView({
  data,
  days,
  today,
  now,
  showDone,
  pxPerHour,
  onZoomChange,
  edit,
  onSelectDate,
}: {
  data: Data;
  days: string[];
  today: string;
  now: Date;
  showDone: boolean;
  pxPerHour: number;
  onZoomChange: (next: number) => void;
  edit: (spec: EditorSpec) => void;
  onSelectDate: (date: string) => void;
}) {
  const { save, remove, toggleSchedule, notify, report } = useStore();
  const { reminders, setReminderMark, launchFocus, openAiWithContext } = useV2();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [optimistic, setOptimistic] = useState<Record<string, Schedule>>({});
  const [menu, setMenu] = useState<{ pos: { x: number; y: number }; schedule: Schedule } | null>(
    null,
  );

  // Scroll to 08:00 or current time ONCE on initial mount — never jump back to 00:00 on date switch!
  const didInitScroll = useRef(false);
  useEffect(() => {
    if (didInitScroll.current || !bodyRef.current) return;
    didInitScroll.current = true;
    const focusHour = Math.max(6, Math.min(20, now.getHours() - 1));
    bodyRef.current.scrollTop = focusHour * pxPerHour;
  }, [now, pxPerHour]);

  const allSchedules = useMemo(() => {
    const raw = uniqueSchedules(data.schedules).map((s) => optimistic[s.id] ?? s);
    return raw.filter((s) => {
      if (!showDone && s.completed_at) return false;
      const mark = reminders.marks[scheduleSlotKey(s)];
      if (!showDone && (mark === 'skip' || mark === 'cancel')) return false;
      return true;
    });
  }, [data.schedules, optimistic, showDone, reminders.marks]);

  // Clear optimistic override once store reflects the saved schedule
  useEffect(() => {
    setOptimistic((prev) => {
      const keys = Object.keys(prev);
      if (!keys.length) return prev;
      const next = { ...prev };
      let changed = false;
      for (const id of keys) {
        const live = data.schedules.find((s) => s.id === id);
        if (live && live.updated_at >= prev[id].updated_at) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [data.schedules]);

  // Global pointer listeners while dragging
  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      if (drag.mode === 'select') {
        const colEl = document.querySelector<HTMLElement>(`[data-day-col="${drag.day}"]`);
        if (!colEl) return;
        const rect = colEl.getBoundingClientRect();
        const mins = snap15(((e.clientY - rect.top) / pxPerHour) * 60);
        setDrag((d) => (d && d.mode === 'select' ? { ...d, currentMin: mins } : d));
        return;
      }
      const deltaMin = Math.round(((e.clientY - drag.originY) / pxPerHour) * 60 / 15) * 15;
      if (drag.mode === 'resize') {
        const nextDur = Math.max(15, Math.min(12 * 60, drag.origDuration + deltaMin));
        setDrag((d) => (d && d.mode === 'resize' ? { ...d, currentDuration: nextDur } : d));
        return;
      }
      // Move across time and columns
      let hoveredDay = drag.currentDay;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const col = el?.closest<HTMLElement>('[data-day-col]');
      if (col?.dataset.dayCol) hoveredDay = col.dataset.dayCol;
      const nextStart = snap15(drag.origStartMin + deltaMin);
      setDrag((d) =>
        d && d.mode === 'move'
          ? { ...d, currentDay: hoveredDay, currentStartMin: nextStart }
          : d,
      );
    };
    const onUp = () => {
      const current = drag;
      setDrag(null);
      if (current.mode === 'select') {
        const a = Math.min(current.anchorMin, current.currentMin);
        const b = Math.max(a + 30, Math.max(current.anchorMin, current.currentMin));
        if (b - a >= 15) {
          edit({
            table: 'schedules',
            defaults: {
              date: current.day,
              period: 'exact',
              start_time: minutesToHHmm(a),
              end_time: minutesToHHmm(Math.min(23 * 60 + 55, b)),
            },
          });
        }
        return;
      }
      const startTime = minutesToHHmm(current.currentStartMin);
      const endMin = Math.min(23 * 60 + 55, current.currentStartMin + current.currentDuration);
      const endTime = current.schedule.reminder ? null : minutesToHHmm(endMin);
      if (
        current.currentDay === current.schedule.date &&
        startTime === current.schedule.start_time &&
        endTime === current.schedule.end_time
      ) {
        return;
      }
      const updated: Schedule = {
        ...current.schedule,
        date: current.currentDay,
        end_date: undefined,
        period: 'exact',
        start_time: startTime,
        end_time: endTime,
        updated_at: new Date().toISOString(),
      };
      // Optimistically render at dropped slot immediately (never snap back!)
      setOptimistic((old) => ({ ...old, [updated.id]: updated }));
      void save('schedules', updated).catch((err) => {
        setOptimistic((old) => {
          const copy = { ...old };
          delete copy[updated.id];
          return copy;
        });
        report(err);
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [drag, pxPerHour, edit, save, report]);

  function handleTaskDrop(day: string, e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    const taskId = e.dataTransfer.getData('text/workbench-task-id');
    if (!taskId) return;
    const task = data.tasks.find((t) => t.id === taskId);
    if (!task) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const startMin = snap15(((e.clientY - rect.top) / pxPerHour) * 60);
    const est = task.estimated_minutes ? Math.min(240, Math.max(15, Number(task.estimated_minutes))) : 60;
    const endMin = Math.min(23 * 60 + 55, startMin + est);
    const stamp = new Date().toISOString();
    const candidate: Schedule = {
      id: crypto.randomUUID(),
      task_id: task.id,
      title: task.title,
      date: day,
      period: 'exact',
      start_time: minutesToHHmm(startMin),
      end_time: minutesToHHmm(endMin),
      notes: '',
      place: '',
      address: '',
      tint: task.tint ?? null,
      completed_at: null,
      created_at: stamp,
      updated_at: stamp,
    };
    const conflict = checkScheduleConflicts([candidate], data.schedules, reminders.bufferMinutes, reminders.marks);
    if (conflict) {
      notify(`拖放时段冲突：${conflict}，已打开编辑器供微调`);
      edit({
        table: 'schedules',
        defaults: {
          task_id: task.id,
          title: task.title,
          date: day,
          period: 'exact',
          start_time: candidate.start_time!,
          end_time: candidate.end_time!,
        },
      });
      return;
    }
    void save('schedules', candidate)
      .then(() => notify(`已为「${task.title}」安排 ${day} ${candidate.start_time}–${candidate.end_time}`))
      .catch(report);
  }

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const totalHeight = 24 * pxPerHour;
  const colTemplate = `58px repeat(${days.length}, minmax(0, 1fr))`;

  const menuItems: ContextMenuItem[] = menu
    ? [
        {
          id: 'edit',
          label: '编辑详情',
          icon: <Pencil size={14} />,
          onSelect: () => edit({ table: 'schedules', record: menu.schedule }),
        },
        ...(!menu.schedule.reminder
          ? [
              {
                id: 'focus',
                label: '开始专注',
                icon: <Play size={14} />,
                onSelect: () =>
                  launchFocus({
                    scheduleId: menu.schedule.id,
                    taskId: menu.schedule.task_id,
                    title: menu.schedule.title,
                    scheduleDate: menu.schedule.date,
                    scheduleEndDate: menu.schedule.end_date,
                    scheduleEndTime: menu.schedule.end_time,
                  }),
              },
              {
                id: 'tomorrow',
                label: '推迟到明天',
                icon: <CalendarArrowUp size={14} />,
                onSelect: () => {
                  const next: Schedule = {
                    ...menu.schedule,
                    date: addDays(menu.schedule.date, 1),
                    end_date: menu.schedule.end_date
                      ? addDays(menu.schedule.end_date, 1)
                      : undefined,
                    updated_at: new Date().toISOString(),
                  };
                  const conflict = checkScheduleConflicts(
                    [next],
                    data.schedules,
                    reminders.bufferMinutes,
                    reminders.marks,
                  );
                  if (conflict) {
                    notify(`推迟到明天存在冲突：${conflict}，请先在编辑器中确认`);
                    edit({ table: 'schedules', record: menu.schedule });
                    return;
                  }
                  void save('schedules', next)
                    .then(() => notify(`已推迟到 ${next.date}`))
                    .catch(report);
                },
              },
            ]
          : []),
        {
          id: 'complete',
          label: menu.schedule.completed_at ? '恢复未执行' : '标记已执行',
          icon: <CheckCircle2 size={14} />,
          onSelect: () => void toggleSchedule(menu.schedule),
        },
        {
          id: 'skip',
          label: '跳过此次',
          icon: <SkipForward size={14} />,
          onSelect: () =>
            void setReminderMark(scheduleSlotKey(menu.schedule), 'skip').then(() =>
              notify('已跳过此次日程'),
            ),
        },
        {
          id: 'cancel',
          label: '取消日程',
          icon: <Ban size={14} />,
          onSelect: () =>
            void setReminderMark(scheduleSlotKey(menu.schedule), 'cancel').then(() =>
              notify('已取消此次日程'),
            ),
        },
        {
          id: 'ai',
          label: '问 AI',
          icon: <Sparkles size={14} />,
          divider: true,
          onSelect: () =>
            openAiWithContext({
              kind: menu.schedule.reminder ? 'reminder' : 'schedule',
              id: menu.schedule.id,
              title: menu.schedule.title,
              summary: `${menu.schedule.reminder ? '提醒' : '日程'}「${menu.schedule.title}」(${menu.schedule.date} ${scheduleTime(menu.schedule)})`,
            }),
        },
        {
          id: 'delete',
          label: '删除日程',
          icon: <Trash2 size={14} />,
          danger: true,
          divider: true,
          onSelect: () => void remove('schedules', menu.schedule.id),
        },
      ]
    : [];

  return (
    <div
      className="multiday-grid"
      onWheel={(e) => {
        if (e.ctrlKey) {
          e.preventDefault();
          const delta = e.deltaY < 0 ? 6 : -6;
          onZoomChange(Math.max(36, Math.min(110, pxPerHour + delta)));
        }
      }}
    >
      <div className="multiday-header" style={{ gridTemplateColumns: colTemplate }}>
        <div className="multiday-corner">时间</div>
        {days.map((d) => {
          const dueCount = data.tasks.filter(
            (t) => t.due_date === d && t.status !== 'done',
          ).length;
          return (
            <button
              type="button"
              key={d}
              className={`multiday-day-head ${d === today ? 'is-today' : ''}`}
              onClick={() => onSelectDate(d)}
            >
              <span>
                <strong>{d.slice(5)}</strong> <small>{weekday(d)}</small>
              </span>
              {dueCount > 0 && <span className="badge">{dueCount} 截止</span>}
            </button>
          );
        })}
      </div>

      <div ref={bodyRef} className="multiday-body stable-scroll">
        <div
          className="multiday-columns"
          style={{ gridTemplateColumns: colTemplate, height: totalHeight }}
        >
          {/* Time gutter */}
          <div className="multiday-time-gutter">
            {Array.from({ length: 24 }, (_, h) => (
              <span
                key={h}
                className="multiday-time-label"
                style={{ top: h * pxPerHour }}
              >
                {String(h).padStart(2, '0')}:00
              </span>
            ))}
          </div>

          {/* Day columns */}
          {days.map((day) => {
            const dayItems = allSchedules.filter((s) => {
              if (drag && drag.mode !== 'select' && drag.schedule.id === s.id) {
                return drag.currentDay === day;
              }
              return scheduleOnDay(s, day) && s.period === 'exact' && Boolean(s.start_time);
            });

            const positioned = dayItems.map((s) => {
              const draggedMove = drag && drag.mode !== 'select' && drag.schedule.id === s.id ? drag : null;
              let startMin = draggedMove
                ? draggedMove.currentStartMin
                : s.date < day
                  ? 0
                  : timeMinutes(s.start_time!);
              let endMin = draggedMove
                ? startMin + draggedMove.currentDuration
                : s.reminder
                  ? startMin + 28
                  : s.end_date && s.end_date > day
                    ? 1440
                    : s.end_time
                      ? timeMinutes(s.end_time)
                      : startMin + 45;
              endMin = Math.max(startMin + 24, Math.min(1440, endMin));
              return { schedule: s, startMin, endMin };
            });

            const lanes = packLanes(
              positioned.map((p) => ({ id: p.schedule.id, start: p.startMin, end: p.endMin })),
            );

            return (
              <div
                key={day}
                data-day-col={day}
                className="multiday-col"
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes('text/workbench-task-id')) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'copy';
                  }
                }}
                onDrop={(e) => handleTaskDrop(day, e)}
                onPointerDown={(e) => {
                  if (e.button !== 0 || (e.target as HTMLElement).closest('.multiday-block')) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const startM = snap15(((e.clientY - rect.top) / pxPerHour) * 60);
                  setDrag({ mode: 'select', day, anchorMin: startM, currentMin: startM + 30 });
                }}
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <div
                    key={h}
                    className="multiday-hour-line"
                    style={{ top: h * pxPerHour }}
                  />
                ))}

                {drag?.mode === 'select' && drag.day === day && (
                  <div
                    className="multiday-selection-box"
                    style={{
                      top: (Math.min(drag.anchorMin, drag.currentMin) / 60) * pxPerHour,
                      height: Math.max(
                        18,
                        (Math.abs(drag.currentMin - drag.anchorMin) / 60) * pxPerHour,
                      ),
                    }}
                  />
                )}

                {day === today && (
                  <div
                    className="multiday-now-line"
                    style={{ top: (nowMinutes / 60) * pxPerHour }}
                  />
                )}

                {positioned.map(({ schedule, startMin, endMin }) => {
                  const slot = lanes.get(schedule.id) ?? { lane: 0, lanes: 1 };
                  const top = (startMin / 60) * pxPerHour;
                  const height = Math.max(24, ((endMin - startMin) / 60) * pxPerHour);
                  const isRem = isPointReminder(schedule);
                  const live =
                    day === localDate(now) &&
                    !schedule.completed_at &&
                    !isRem &&
                    nowMinutes >= startMin &&
                    nowMinutes < endMin;
                  const widthPct = 100 / slot.lanes;
                  const leftPct = slot.lane * widthPct;
                  return (
                    <div
                      key={schedule.id}
                      className={`multiday-block ${schedule.completed_at ? 'is-done' : ''} ${isRem ? 'is-reminder' : ''}`}
                      title={`${schedule.title}\n${formatDate(schedule.date)} ${scheduleTime(schedule)}${schedule.place ? `\n地点：${schedule.place}` : ''}${schedule.notes ? `\n${schedule.notes}` : ''}`}
                      style={
                        {
                          top,
                          height,
                          left: `calc(${leftPct}% + 2px)`,
                          width: `calc(${widthPct}% - 4px)`,
                          '--block-color':
                            schedule.tint ??
                            (isRem ? 'var(--today)' : live ? 'var(--done)' : 'var(--primary)'),
                        } as React.CSSProperties
                      }
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        if ((e.target as HTMLElement).classList.contains('multiday-resize-handle'))
                          return;
                        e.stopPropagation();
                        const duration = Math.max(15, endMin - startMin);
                        setDrag({
                          mode: 'move',
                          schedule,
                          originY: e.clientY,
                          origStartMin: startMin,
                          origDuration: duration,
                          currentDay: day,
                          currentStartMin: startMin,
                          currentDuration: duration,
                        });
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        edit({ table: 'schedules', record: schedule });
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setMenu({ pos: { x: e.clientX, y: e.clientY }, schedule });
                      }}
                    >
                      <span className="multiday-block-title">
                        {isRem && <Bell size={11} style={{ marginRight: 3, verticalAlign: -1 }} />}
                        {schedule.title}
                      </span>
                      <span className="multiday-block-meta">
                        {minutesToHHmm(startMin)}
                        {!isRem && `–${minutesToHHmm(endMin)}`}
                        {live ? ' · 进行中' : ''}
                        {schedule.place ? ` · ${schedule.place}` : ''}
                      </span>
                      {!isRem && (
                        <div
                          className="multiday-resize-handle"
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            e.stopPropagation();
                            setDrag({
                              mode: 'resize',
                              schedule,
                              originY: e.clientY,
                              origStartMin: startMin,
                              origDuration: Math.max(15, endMin - startMin),
                              currentDay: day,
                              currentStartMin: startMin,
                              currentDuration: Math.max(15, endMin - startMin),
                            });
                          }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      <ContextMenu position={menu?.pos ?? null} items={menuItems} close={() => setMenu(null)} />
    </div>
  );
}

export function ScheduleListView({
  data,
  startDate,
  showDone,
  edit,
}: {
  data: Data;
  startDate: string;
  showDone: boolean;
  edit: (spec: EditorSpec) => void;
}) {
  const { reminders, launchFocus } = useV2();
  const endDate = addDays(startDate, 13);
  const grouped = useMemo(() => {
    const map = new Map<string, Schedule[]>();
    for (const s of uniqueSchedules(data.schedules)) {
      if (s.date < startDate || s.date > endDate) continue;
      if (!showDone && s.completed_at) continue;
      const mark = reminders.marks[scheduleSlotKey(s)];
      if (!showDone && (mark === 'skip' || mark === 'cancel')) continue;
      const list = map.get(s.date) ?? [];
      list.push(s);
      map.set(s.date, list);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [data.schedules, startDate, endDate, showDone, reminders.marks]);

  return (
    <div className="task-groups">
      {grouped.map(([d, items]) => (
        <section key={d} className="panel task-group">
          <div className="section-heading">
            <h2>
              {formatDate(d)} {weekday(d)} <span className="count">{items.length}</span>
            </h2>
          </div>
          <div className="dash-mini-list">
            {items
              .sort((a, b) => (a.start_time ?? '99:99').localeCompare(b.start_time ?? '99:99'))
              .map((s) => (
                <div
                  key={s.id}
                  className="dash-mini-item"
                  style={s.tint ? { borderLeft: `3px solid ${s.tint}` } : undefined}
                >
                  <button
                    type="button"
                    className="item-main"
                    style={{ border: 0, background: 'transparent', padding: 0 }}
                    onClick={() => edit({ table: 'schedules', record: s })}
                  >
                    <span className="item-title">
                      {s.reminder ? '🔔 ' : ''}
                      {s.title}
                    </span>
                    <span className="item-meta">
                      <Clock size={12} /> {scheduleTime(s)}
                      {s.end_date ? `（至 ${formatDate(s.end_date)}）` : ''}
                      {s.place && (
                        <>
                          <MapPin size={12} /> {s.place}
                        </>
                      )}
                    </span>
                  </button>
                  {!s.reminder && (
                    <button
                      type="button"
                      className="icon-button"
                      title="开始专注"
                      onClick={() =>
                        launchFocus({
                          scheduleId: s.id,
                          taskId: s.task_id,
                          title: s.title,
                          scheduleDate: s.date,
                          scheduleEndDate: s.end_date,
                          scheduleEndTime: s.end_time,
                        })
                      }
                    >
                      <Play size={14} />
                    </button>
                  )}
                </div>
              ))}
          </div>
        </section>
      ))}
      {!grouped.length && (
        <div className="panel task-group">
          <p className="field-hint">
            {formatDate(startDate)} 至 {formatDate(endDate)} 期间暂无日程安排。
          </p>
        </div>
      )}
    </div>
  );
}
