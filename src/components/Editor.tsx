import { formatDate } from '../presentation/view';
import { addDays, localDate, scheduleTime } from '../domain/dates';
import { activeData, duplicateSchedules } from '../domain/records';
import type { Schedule, Task, Table, Tables } from '../domain/model';
import { schemas, periodLabels, statusLabels, priorityLabels } from '../domain/model';
import { AnimatePresence } from 'motion/react';
import { useMemo, useState, type FormEvent } from 'react';
import {
  Trash2,
  Archive,
  ArchiveRestore,
  Play,
  Sparkles,
  CalendarPlus,
  Flame,
  Clock,
  MapPin,
  Bell,
  Repeat,
  SkipForward,
  Ban,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { useStore, errorMessage } from '../state';
import { useV2 } from '../v2-state';
import {
  afterMinutes,
  checkScheduleConflicts,
  expandScheduleSeries,
  formatMinutesLabel,
  generateSeriesDates,
  quickRescheduleTargets,
  scheduleSlotKey,
  smartPostponeSlot,
  type RepeatUnit,
} from '../domain/v2-planning';
import { Modal, Confirm } from './Modal';
import { DatePicker, Select, TimePicker } from './Controls';
import { TaskSchedules } from './TaskSchedules';
import { TintPicker } from './ActionFeedback';

export type EditorSpec = {
  mode?: 'task-schedules';
  table: Table;
  record?: Tables[Table];
  defaults?: Record<string, string>;
};

const names: Record<Table, string> = {
  projects: '项目',
  stages: '阶段',
  tasks: '任务',
  schedules: '日程',
  events: '事件',
};

const deleteMessages: Record<Table, string> = {
  projects:
    '永久删除此项目、全部阶段、任务及任务关联日程？不会转为独立任务。此操作无法撤销；如需保留内容，请选择归档项目。',
  stages: '删除此阶段？其中的任务会保留在原项目下。此操作无法撤销。',
  tasks: '永久删除此任务及其全部关联日程？此操作无法撤销。',
  schedules: '删除此条日程？关联任务会保留。此操作无法撤销。',
  events: '删除此事件或休息日？此操作无法撤销。',
};

const alertOptions = [
  { value: '0', label: '准时' },
  { value: '5', label: '提前 5 分' },
  { value: '15', label: '提前 15 分' },
  { value: '30', label: '提前 30 分' },
  { value: '60', label: '提前 1 小时' },
  { value: '1440', label: '提前 1 天' },
  { value: '-1', label: '出发前' },
];

export function Editor({ spec, close }: { spec: EditorSpec; close: () => void }) {
  if (spec.mode === 'task-schedules' && spec.defaults?.task_id)
    return <TaskSchedules taskId={spec.defaults.task_id} close={close} />;
  return <RecordEditor spec={spec} close={close} />;
}

function RecordEditor({ spec, close }: { spec: EditorSpec; close: () => void }) {
  const { data, save, remove, busy, archive, toggleSchedule, notify } = useStore();
  const {
    reminders,
    setReminderMark,
    growth,
    focusRecords,
    launchFocus,
    openAiWithContext,
  } = useV2();
  const { table, record } = spec;
  const available = activeData(data);

  const ownedTasks = new Set(
    table === 'projects' && record
      ? data.tasks.filter((task) => task.project_id === record.id).map((task) => task.id)
      : [],
  );
  const deleteMessage =
    table === 'projects' && record
      ? `永久删除项目「${record.title}」、${data.stages.filter((stage) => stage.project_id === record.id).length} 个阶段、${ownedTasks.size} 项任务及 ${data.schedules.filter((schedule) => schedule.task_id && ownedTasks.has(schedule.task_id)).length} 条关联日程？不会转为独立任务。此操作无法撤销；如需保留内容，请归档项目。`
      : table === 'tasks' && record
        ? `永久删除任务「${record.title}」及其 ${data.schedules.filter((schedule) => schedule.task_id === record.id).length} 条关联日程？此操作无法撤销。`
        : deleteMessages[table];

  const isArchived = !!(record && 'archived_at' in record && record.archived_at);
  const [archiving, setArchiving] = useState(false);
  const [duplicateToDelete, setDuplicateToDelete] = useState<Schedule | null>(null);
  const [managingLinked, setManagingLinked] = useState(false);
  const [conflictWarning, setConflictWarning] = useState<{
    message: string;
    pendingSchedules: Schedule[];
  } | null>(null);

  const duplicates =
    table === 'schedules' && record ? duplicateSchedules(data.schedules, record as Schedule) : [];

  const existingSchedule = table === 'schedules' && record ? (record as Schedule) : null;
  const existingTask = table === 'tasks' && record ? (record as Task) : null;
  const seriesSiblings = useMemo(
    () =>
      existingSchedule?.series_id
        ? data.schedules.filter((s) => s.series_id === existingSchedule.series_id)
        : [],
    [data.schedules, existingSchedule],
  );

  const [v, set] = useState<Record<string, string>>(() => ({
    title: '',
    notes: '',
    status: 'todo',
    priority: 'medium',
    urgency: '',
    estimated_minutes: '',
    tint: '',
    project_id: '',
    stage_id: '',
    task_id: '',
    due_date: '',
    due_time: '',
    date: localDate(),
    start_date: localDate(),
    end_date: table === 'stages' ? localDate() : '',
    period: 'anytime',
    start_time: '',
    end_time: '',
    reminder: '',
    repeat_stop: '',
    place: '',
    address: '',
    leave_minutes: '',
    alerts: '',
    kind: 'event',
    ...spec.defaults,
    ...Object.fromEntries(
      Object.entries(record ?? {}).map(([k, value]) => [k, value == null ? '' : String(value)]),
    ),
  }));

  const isReminderMode = table === 'schedules' && Boolean(v.reminder);
  const [crossDay, setCrossDay] = useState(() =>
    table === 'schedules' ? Boolean(v.end_date && v.end_date > v.date) : false,
  );
  const [repeatEnabled, setRepeatEnabled] = useState(false);
  const [repeatUnit, setRepeatUnit] = useState<RepeatUnit>('week');
  const [repeatStep, setRepeatStep] = useState(1);
  const [repeatCount, setRepeatCount] = useState(4);
  const [seriesScope, setSeriesScope] = useState<'single' | 'following' | 'all'>('single');
  const [useDefaultAlerts, setUseDefaultAlerts] = useState(() =>
    table === 'schedules' ? !existingSchedule || existingSchedule.alerts == null : true,
  );
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);

  const taskFocusMinutes = useMemo(() => {
    if (!existingTask) return 0;
    const schedIds = new Set(
      data.schedules.filter((s) => s.task_id === existingTask.id).map((s) => s.id),
    );
    return Math.round(
      focusRecords
        .filter((f) => f.taskId === existingTask.id || schedIds.has(f.scheduleId))
        .reduce((sum, f) => sum + f.duration, 0) / 60000,
    );
  }, [existingTask, data.schedules, focusRecords]);

  const scheduleFocusMinutes = useMemo(() => {
    if (!existingSchedule) return 0;
    return Math.round(
      focusRecords
        .filter((f) => f.scheduleId === existingSchedule.id)
        .reduce((sum, f) => sum + f.duration, 0) / 60000,
    );
  }, [existingSchedule, focusRecords]);

  if (managingLinked && existingTask) {
    return <TaskSchedules taskId={existingTask.id} close={() => setManagingLinked(false)} />;
  }

  function change(name: string, value: string) {
    setError('');
    setConflictWarning(null);
    set((old) => {
      const next = { ...old, [name]: value };
      if (name === 'project_id') next.stage_id = '';
      if (name === 'due_date' && !value) next.due_time = '';
      if (name === 'period' && value !== 'exact') {
        next.start_time = '';
        next.end_time = '';
        next.end_date = '';
        setCrossDay(false);
      }
      if (name === 'task_id' && value && !old.title)
        next.title = data.tasks.find((t) => t.id === value)?.title ?? '';
      return next;
    });
  }

  function switchScheduleKind(reminderKind: boolean) {
    setError('');
    setConflictWarning(null);
    set((old) => {
      if (reminderKind) {
        setCrossDay(false);
        return {
          ...old,
          reminder: old.reminder || 'once',
          period: 'exact',
          start_time: old.start_time || afterMinutes(30).time,
          end_time: '',
          end_date: '',
          leave_minutes: '',
          task_id: '',
        };
      }
      return {
        ...old,
        reminder: '',
        repeat_stop: '',
      };
    });
  }

  function toggleAlertOffset(val: string) {
    setUseDefaultAlerts(false);
    const current = v.alerts
      ? v.alerts
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean)
      : [];
    const next = current.includes(val) ? current.filter((x) => x !== val) : [...current, val];
    change('alerts', next.join(','));
  }

  const input = (name: string, label: string, type = 'text', required = false) => (
    <label className="field" key={name}>
      <span>
        {label}
        {required && (
          <span aria-hidden="true" className="required">
            {' '}
            *
          </span>
        )}
      </span>
      {type === 'date' ? (
        <DatePicker
          name={name}
          label={label}
          value={v[name]}
          onChange={(value) => change(name, value)}
          required={required}
        />
      ) : type === 'time' ? (
        <TimePicker
          name={name}
          label={label}
          value={v[name]}
          onChange={(value) => change(name, value)}
          required={required}
        />
      ) : (
        <input
          name={name}
          aria-label={label}
          type={type}
          value={v[name]}
          onChange={(e) => change(name, e.target.value)}
          required={required}
          maxLength={type === 'text' ? 300 : undefined}
          min={type === 'date' ? '1900-01-01' : undefined}
          max={type === 'date' ? '9999-12-31' : undefined}
        />
      )}
    </label>
  );

  const select = (name: string, label: string, options: [string, string][], required = false) => (
    <label className="field" key={name}>
      <span>{label}</span>
      <Select
        name={name}
        label={label}
        value={v[name]}
        onChange={(value) => change(name, value)}
        required={required}
        options={options.map(([value, label]) => ({ value, label }))}
      />
    </label>
  );

  function buildScheduleCandidate(overrides?: Partial<Schedule>): Schedule {
    const stamp = new Date().toISOString();
    const nullable = (key: string) => v[key] || null;
    const isRem = Boolean(v.reminder);
    const endDateVal =
      !isRem && crossDay && v.period === 'exact' && v.end_date && v.end_date > v.date
        ? v.end_date
        : undefined;
    return schemas.schedules.parse({
      id: existingSchedule?.id ?? crypto.randomUUID(),
      title: v.title.trim(),
      notes: v.notes,
      task_id: isRem ? null : nullable('task_id'),
      date: v.date,
      ...(endDateVal ? { end_date: endDateVal } : {}),
      period: isRem ? 'exact' : v.period,
      start_time: nullable('start_time'),
      end_time: isRem ? null : nullable('end_time'),
      completed_at: existingSchedule?.completed_at ?? null,
      reminder: isRem ? v.reminder : null,
      repeat_stop: isRem ? nullable('repeat_stop') : null,
      snoozed: existingSchedule?.snoozed ?? null,
      tint: nullable('tint'),
      series_id: existingSchedule?.series_id ?? null,
      place: isRem ? '' : v.place.trim(),
      address: isRem ? '' : v.address.trim(),
      leave_minutes: isRem ? null : nullable('leave_minutes'),
      alerts: isRem || useDefaultAlerts ? null : v.alerts,
      created_at: existingSchedule?.created_at ?? stamp,
      updated_at: stamp,
      ...overrides,
    });
  }

  async function saveSchedulesBatch(batch: Schedule[]) {
    for (const row of batch) {
      await save('schedules', row);
    }
    close();
  }

  async function handleQuickReschedule(
    patch: Partial<Schedule>,
    label: string,
  ) {
    if (!existingSchedule) return;
    setError('');
    try {
      const next = buildScheduleCandidate({ ...patch, completed_at: null, snoozed: null });
      // Strictly check conflicts BEFORE saving!
      const conflict = checkScheduleConflicts(
        [next],
        data.schedules,
        reminders.bufferMinutes,
        reminders.marks,
      );
      if (conflict) {
        setConflictWarning({
          message: `${label}存在时间冲突：${conflict}。请确认是否仍要保存，或手动调整时间。`,
          pendingSchedules: [next],
        });
        return;
      }
      await save('schedules', next);
      notify(`已${label}：${next.date}${next.start_time ? ` ${next.start_time}` : ''}`);
      close();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setConflictWarning(null);
    const stamp = new Date().toISOString();
    const base = {
      id: record?.id ?? crypto.randomUUID(),
      title: v.title.trim(),
      created_at: record?.created_at ?? stamp,
      updated_at: stamp,
      ...(table === 'projects' || table === 'tasks'
        ? { archived_at: record && 'archived_at' in record ? (record.archived_at ?? null) : null }
        : {}),
    };
    const nullable = (key: string) => v[key] || null;

    try {
      if (table === 'projects') {
        await save('projects', schemas.projects.parse({ ...base, notes: v.notes }));
        close();
        return;
      }
      if (table === 'stages') {
        await save(
          'stages',
          schemas.stages.parse({
            ...base,
            project_id: v.project_id,
            start_date: v.start_date,
            end_date: v.end_date,
          }),
        );
        close();
        return;
      }
      if (table === 'events') {
        await save(
          'events',
          schemas.events.parse({ ...base, notes: v.notes, date: v.date, kind: v.kind }),
        );
        close();
        return;
      }
      if (table === 'tasks') {
        const parsedTask = schemas.tasks.parse({
          ...base,
          notes: v.notes,
          status: v.status,
          priority: v.urgency === 'urgent' ? 'high' : v.priority,
          urgency: v.urgency === 'urgent' ? 'urgent' : null,
          estimated_minutes: nullable('estimated_minutes'),
          tint: nullable('tint'),
          due_date: nullable('due_date'),
          due_time: nullable('due_time'),
          project_id: nullable('project_id'),
          stage_id: nullable('stage_id'),
        });
        await save('tasks', parsedTask);
        close();
        return;
      }

      // Schedules & Point Reminders
      const candidate = buildScheduleCandidate();
      let batch: Schedule[] = [candidate];

      if (!existingSchedule && repeatEnabled && repeatCount > 1) {
        const dates = generateSeriesDates(candidate.date, repeatUnit, repeatStep, repeatCount);
        batch = expandScheduleSeries(candidate, dates);
      } else if (existingSchedule?.series_id && seriesSiblings.length > 1 && seriesScope !== 'single') {
        const targets = seriesSiblings.filter((s) =>
          seriesScope === 'all' ? true : s.date >= existingSchedule.date,
        );
        batch = targets.map((s) =>
          s.id === candidate.id
            ? candidate
            : schemas.schedules.parse({
                ...s,
                title: candidate.title,
                notes: candidate.notes,
                period: candidate.period,
                start_time: candidate.start_time,
                end_time: candidate.end_time,
                tint: candidate.tint,
                place: candidate.place,
                address: candidate.address,
                leave_minutes: candidate.leave_minutes,
                alerts: candidate.alerts,
                reminder: candidate.reminder,
                repeat_stop: candidate.repeat_stop,
                updated_at: stamp,
              }),
        );
      }

      if (!isReminderMode) {
        const conflict = checkScheduleConflicts(
          batch,
          data.schedules,
          reminders.bufferMinutes,
          reminders.marks,
        );
        if (conflict) {
          setConflictWarning({
            message: `检测到时间冲突：${conflict}。可调整时间，或点击「忽略冲突仍保存」。`,
            pendingSchedules: batch,
          });
          return;
        }
      }

      await saveSchedulesBatch(batch);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const today = localDate();
  const quickTargets = existingSchedule ? quickRescheduleTargets(existingSchedule.date, today) : [];
  const currentMark = existingSchedule ? reminders.marks[scheduleSlotKey(existingSchedule)] : undefined;
  const activeAlertList = v.alerts
    ? v.alerts
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
    : [];

  return (
    <Modal
      title={`${record ? '编辑' : '新建'}${isReminderMode ? '提醒事项' : names[table]}`}
      close={close}
      busy={busy}
    >
      <form className="modal-form" noValidate onSubmit={(e) => void submit(e)}>
        <div className="editor-body modal-scroll">
          {table === 'schedules' && !existingSchedule && (
            <div className="segmented" role="group" aria-label="条目类型">
              <button
                type="button"
                className={!isReminderMode ? 'selected' : ''}
                onClick={() => switchScheduleKind(false)}
              >
                普通日程
              </button>
              <button
                type="button"
                className={isReminderMode ? 'selected' : ''}
                onClick={() => switchScheduleKind(true)}
              >
                <Bell size={14} /> 独立提醒事项
              </button>
            </div>
          )}

          {/* Contextual action bar for existing items */}
          {record && (table === 'tasks' || table === 'schedules' || table === 'projects') && (
            <div className="button-group" style={{ marginBottom: 4 }}>
              {table === 'tasks' && existingTask && (
                <>
                  <button type="button" onClick={() => setManagingLinked(true)}>
                    <CalendarPlus size={14} /> 关联日程 (
                    {data.schedules.filter((s) => s.task_id === existingTask.id).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      launchFocus({
                        taskId: existingTask.id,
                        projectId: existingTask.project_id,
                        title: existingTask.title,
                      });
                    }}
                  >
                    <Play size={14} /> 开始专注
                  </button>
                </>
              )}
              {table === 'schedules' && existingSchedule && !existingSchedule.reminder && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      launchFocus({
                        scheduleId: existingSchedule.id,
                        taskId: existingSchedule.task_id,
                        title: existingSchedule.title,
                        scheduleDate: existingSchedule.date,
                        scheduleEndDate: existingSchedule.end_date,
                        scheduleEndTime: existingSchedule.end_time,
                      });
                    }}
                  >
                    <Play size={14} /> 开始专注
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleSchedule(existingSchedule).then(close)}
                  >
                    <CheckCircle2 size={14} />{' '}
                    {existingSchedule.completed_at ? '恢复未执行' : '标记已执行'}
                  </button>
                  {currentMark === 'skip' || currentMark === 'cancel' ? (
                    <button
                      type="button"
                      onClick={() =>
                        void setReminderMark(scheduleSlotKey(existingSchedule), null).then(() =>
                          notify('已恢复日程状态'),
                        )
                      }
                    >
                      <RotateCcw size={14} /> 恢复正常
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          void setReminderMark(scheduleSlotKey(existingSchedule), 'skip').then(
                            () => {
                              notify('已跳过本次日程');
                              close();
                            },
                          )
                        }
                      >
                        <SkipForward size={14} /> 跳过此次
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void setReminderMark(scheduleSlotKey(existingSchedule), 'cancel').then(
                            () => {
                              notify('已取消本次日程');
                              close();
                            },
                          )
                        }
                      >
                        <Ban size={14} /> 取消日程
                      </button>
                    </>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  close();
                  openAiWithContext({
                    kind:
                      table === 'projects'
                        ? 'project'
                        : table === 'tasks'
                          ? 'task'
                          : isReminderMode
                            ? 'reminder'
                            : 'schedule',
                    id: record.id,
                    title: record.title,
                    summary:
                      table === 'schedules' && existingSchedule
                        ? `${isReminderMode ? '提醒事项' : '日程'}「${existingSchedule.title}」(${existingSchedule.date} ${scheduleTime(existingSchedule)})`
                        : `${names[table]}「${record.title}」`,
                  });
                }}
              >
                <Sparkles size={14} /> 问 AI
              </button>
            </div>
          )}

          {table === 'schedules' && !isReminderMode &&
            select('task_id', '关联任务', [
              ['', '独立日程'],
              ...data.tasks
                .filter(
                  (t) => available.tasks.some((active) => active.id === t.id) || t.id === v.task_id,
                )
                .map(
                  (t) => [t.id, `${t.status === 'done' ? '✓ ' : ''}${t.title}`] as [string, string],
                ),
            ])}

          {duplicates.length > 0 && (
            <section className="duplicate-notice">
              <h3>发现 {duplicates.length} 条同时间的旧重复安排</h3>
              <p>时间线已合并显示。下面仅移除重复记录，当前日程会保留。</p>
              {duplicates.map((duplicate) => (
                <div key={duplicate.id}>
                  <span>
                    {duplicate.title}
                    <small>
                      {formatDate(duplicate.date)} {scheduleTime(duplicate)}
                    </small>
                  </span>
                  <button type="button" onClick={() => setDuplicateToDelete(duplicate)}>
                    移除重复项
                  </button>
                </div>
              ))}
            </section>
          )}

          {input('title', `${isReminderMode ? '提醒' : names[table]}标题`, 'text', true)}

          {table === 'tasks' && (
            <>
              <div className="form-grid">
                {select('status', '状态', Object.entries(statusLabels))}
                {select('priority', '优先级', Object.entries(priorityLabels))}
              </div>
              <div className="form-grid">
                <label className="field">
                  <span>紧急标记</span>
                  <button
                    type="button"
                    className={v.urgency === 'urgent' ? 'selected primary' : ''}
                    onClick={() => {
                      const next = v.urgency === 'urgent' ? '' : 'urgent';
                      change('urgency', next);
                      if (next === 'urgent') change('priority', 'high');
                    }}
                  >
                    <Flame size={15} />
                    {v.urgency === 'urgent' ? '已标记紧急' : '设为紧急优先'}
                  </button>
                </label>
                <label className="field">
                  <span>预计耗时（分钟）</span>
                  <input
                    aria-label="预计耗时（分钟）"
                    type="number"
                    min={1}
                    max={10080}
                    placeholder="如 45"
                    value={v.estimated_minutes}
                    onChange={(e) => change('estimated_minutes', e.target.value)}
                  />
                </label>
              </div>
              <div className="button-group">
                {[15, 30, 45, 60, 90, 120].map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`text-button ${v.estimated_minutes === String(m) ? 'selected' : ''}`}
                    onClick={() => change('estimated_minutes', String(m))}
                  >
                    <Clock size={12} /> {m >= 60 ? `${m / 60}h` : `${m}m`}
                  </button>
                ))}
                {v.estimated_minutes && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => change('estimated_minutes', '')}
                  >
                    清除
                  </button>
                )}
              </div>
              <div className="form-grid">
                {input('due_date', '截止日期', 'date')}
                {input('due_time', '截止时间（可选）', 'time')}
              </div>
              {select('project_id', '所属项目', [
                ['', '独立任务'],
                ...data.projects
                  .filter((p) => !p.archived_at || p.id === v.project_id)
                  .map((p) => [p.id, p.title] as [string, string]),
              ])}
              {v.project_id &&
                select('stage_id', '所属阶段', [
                  ['', '暂不分配阶段'],
                  ...data.stages
                    .filter((s) => s.project_id === v.project_id)
                    .map((s) => [s.id, s.title] as [string, string]),
                ])}
              <TintPicker value={v.tint} onChange={(hex) => change('tint', hex)} label="任务标记颜色" />
              {existingTask && (
                <p className="field-hint">
                  {growth.completions[existingTask.id]
                    ? `完成日期：${formatDate(growth.completions[existingTask.id])} · `
                    : ''}
                  累计专注投入：{formatMinutesLabel(taskFocusMinutes)}
                </p>
              )}
            </>
          )}

          {table === 'stages' && (
            <>
              {select(
                'project_id',
                '所属项目',
                [
                  ['', '请选择项目'],
                  ...data.projects
                    .filter((p) => !p.archived_at || p.id === v.project_id)
                    .map((p) => [p.id, p.title] as [string, string]),
                ],
                true,
              )}
              <div className="form-grid">
                {input('start_date', '开始日期', 'date', true)}
                {input('end_date', '结束日期', 'date', true)}
              </div>
              <p className="field-hint">阶段可以重叠。已有任务的阶段不能直接移动到其他项目。</p>
            </>
          )}

          {table === 'schedules' && isReminderMode && (
            <>
              <div className="form-grid">
                {input('date', '提醒日期', 'date', true)}
                {input('start_time', '提醒时刻', 'time', true)}
              </div>
              <div className="form-grid">
                {select('reminder', '提醒方式', [
                  ['once', '单次提醒'],
                  ['5', '每 5 分钟持续提醒'],
                  ['10', '每 10 分钟持续提醒'],
                  ['15', '每 15 分钟持续提醒'],
                  ['30', '每 30 分钟持续提醒'],
                  ['60', '每 60 分钟持续提醒'],
                ])}
                {v.reminder !== 'once' &&
                  select('repeat_stop', '结束规则', [
                    ['', '默认持续'],
                    ['3', '最多提醒 3 次'],
                    ['5', '最多提醒 5 次'],
                    ['done', '直到标记完成'],
                  ])}
              </div>
              {existingSchedule && (
                <div className="field">
                  <span>稍后提醒</span>
                  <div className="button-group">
                    {[5, 15, 30, 60].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          const next = afterMinutes(m);
                          void save(
                            'schedules',
                            buildScheduleCandidate({
                              date: next.date,
                              start_time: next.time,
                              snoozed: 'yes',
                              completed_at: null,
                            }),
                          ).then(() => {
                            notify(`已推迟 ${m} 分钟，将在 ${next.time} 提醒`);
                            close();
                          });
                        }}
                      >
                        +{m} 分钟
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <TintPicker value={v.tint} onChange={(hex) => change('tint', hex)} label="提醒颜色" />
            </>
          )}

          {table === 'schedules' && !isReminderMode && (
            <>
              <div className="form-grid">
                {input('date', '执行日期', 'date', true)}
                {select('period', '时间安排', Object.entries(periodLabels))}
              </div>
              {v.period === 'exact' && (
                <>
                  <div className="form-grid">
                    {input('start_time', '开始时间', 'time', true)}
                    {input('end_time', '结束时间（可选）', 'time')}
                  </div>
                  <div className="form-grid">
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={crossDay}
                        onChange={(e) => {
                          const on = e.target.checked;
                          setCrossDay(on);
                          if (on && (!v.end_date || v.end_date <= v.date)) {
                            change('end_date', addDays(v.date, 1));
                            if (!v.end_time) change('end_time', '01:00');
                          } else if (!on) {
                            change('end_date', '');
                          }
                        }}
                      />
                      跨日日程（如 22:30 至次日 00:30）
                    </label>
                    {crossDay && input('end_date', '结束日期', 'date', true)}
                  </div>
                </>
              )}

              {/* Quick Reschedule Bar (conflict-checked BEFORE saving!) */}
              {existingSchedule && (
                <div className="field">
                  <span>快捷改期（保存前自动校验冲突）</span>
                  <div className="button-group">
                    {quickTargets.map((target) => (
                      <button
                        key={target.key}
                        type="button"
                        onClick={() => void handleQuickReschedule({ date: target.date }, target.label)}
                      >
                        {target.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        const slot = smartPostponeSlot(
                          existingSchedule,
                          data,
                          new Date(),
                          reminders.bufferMinutes,
                          reminders.marks,
                        );
                        if (!slot) {
                          setError('未来 7 天内未找到合适的空闲顺延时段');
                          return;
                        }
                        void handleQuickReschedule(
                          {
                            date: slot.date,
                            period: 'exact',
                            start_time: slot.start_time,
                            end_time: slot.end_time,
                          },
                          `AI 智能顺延至 ${slot.date} ${slot.start_time}`,
                        );
                      }}
                    >
                      <Sparkles size={13} /> AI 智能顺延
                    </button>
                  </div>
                </div>
              )}

              {/* Location & Departure */}
              <div className="form-grid">
                <label className="field">
                  <span>
                    <MapPin size={13} /> 地点（可选）
                  </span>
                  <input
                    aria-label="地点"
                    maxLength={150}
                    placeholder="如 图书馆 / 会议室"
                    value={v.place}
                    onChange={(e) => change('place', e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>提前出发（分钟）</span>
                  <input
                    aria-label="提前出发"
                    type="number"
                    min={1}
                    max={1440}
                    placeholder="如 15"
                    value={v.leave_minutes}
                    onChange={(e) => change('leave_minutes', e.target.value)}
                  />
                </label>
              </div>
              {v.place && (
                <label className="field">
                  <span>详细地址（可选）</span>
                  <input
                    aria-label="详细地址"
                    maxLength={400}
                    placeholder="楼层、房间号或详细路线"
                    value={v.address}
                    onChange={(e) => change('address', e.target.value)}
                  />
                </label>
              )}

              {/* Alerts */}
              {v.period === 'exact' && (
                <div className="field">
                  <span>
                    <Bell size={13} /> 提醒时间点
                  </span>
                  <div className="button-group">
                    <button
                      type="button"
                      className={useDefaultAlerts ? 'selected primary' : ''}
                      onClick={() => {
                        setUseDefaultAlerts(true);
                        change('alerts', '');
                      }}
                    >
                      默认 ({reminders.alerts || '关闭'})
                    </button>
                    {alertOptions.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={!useDefaultAlerts && activeAlertList.includes(opt.value) ? 'selected primary' : ''}
                        onClick={() => toggleAlertOffset(opt.value)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Repeat Series */}
              {!existingSchedule && (
                <div className="field">
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={repeatEnabled}
                      onChange={(e) => setRepeatEnabled(e.target.checked)}
                    />
                    <Repeat size={14} /> 设为重复日程
                  </label>
                  {repeatEnabled && (
                    <div className="form-grid" style={{ marginTop: 6 }}>
                      <Select
                        label="重复频率"
                        value={repeatUnit}
                        onChange={(val) => setRepeatUnit(val as RepeatUnit)}
                        options={[
                          { value: 'day', label: '每天' },
                          { value: 'weekday', label: '每个工作日' },
                          { value: 'week', label: '每周' },
                          { value: 'month', label: '每月' },
                        ]}
                      />
                      <div className="button-group">
                        <input
                          aria-label="间隔"
                          type="number"
                          min={1}
                          max={30}
                          style={{ width: 64 }}
                          value={repeatStep}
                          onChange={(e) => setRepeatStep(Math.max(1, Number(e.target.value) || 1))}
                        />
                        <span>次共</span>
                        <input
                          aria-label="重复次数"
                          type="number"
                          min={2}
                          max={90}
                          style={{ width: 68 }}
                          value={repeatCount}
                          onChange={(e) => setRepeatCount(Math.max(2, Number(e.target.value) || 2))}
                        />
                        <span>次</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {existingSchedule?.series_id && seriesSiblings.length > 1 && (
                <div className="field">
                  <span>重复日程修改范围（同系列共 {seriesSiblings.length} 条）</span>
                  <div className="segmented">
                    {(
                      [
                        ['single', '仅此条'],
                        ['following', '此条及之后'],
                        ['all', '全部同系列'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={seriesScope === id ? 'selected' : ''}
                        onClick={() => setSeriesScope(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <TintPicker value={v.tint} onChange={(hex) => change('tint', hex)} label="日程标记颜色" />
              {existingSchedule && scheduleFocusMinutes > 0 && (
                <p className="field-hint">
                  本条日程已记录专注投入：{formatMinutesLabel(scheduleFocusMinutes)}
                </p>
              )}
            </>
          )}

          {table === 'events' && (
            <div className="form-grid">
              {input('date', '事件日期', 'date', true)}
              {select('kind', '事件类型', [
                ['event', '重要事件'],
                ['rest', '休息日'],
              ])}
            </div>
          )}

          {table !== 'stages' && (
            <label className="field">
              <span>备注</span>
              <textarea
                aria-label="备注"
                name="notes"
                value={v.notes}
                maxLength={20000}
                onChange={(e) => change('notes', e.target.value)}
                rows={3}
              />
            </label>
          )}

          {conflictWarning && (
            <div className="sync-conflict-box" role="alert">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <AlertTriangle size={16} />
                <strong>改期/保存前检测到冲突</strong>
              </div>
              <p>{conflictWarning.message}</p>
              <div className="button-group">
                <button type="button" onClick={() => setConflictWarning(null)}>
                  返回调整时间
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => void saveSchedulesBatch(conflictWarning.pendingSchedules)}
                >
                  忽略冲突仍保存
                </button>
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
        </div>

        <footer className="modal-footer">
          {record && (
            <button
              type="button"
              className="text-danger delete-control"
              onClick={() => setDeleting(true)}
              disabled={busy}
            >
              <Trash2 size={15} />
              删除{isReminderMode ? '提醒' : names[table]}
            </button>
          )}
          {record && (table === 'tasks' || table === 'projects') && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                isArchived
                  ? void archive(table, record.id, false)
                      .then(close)
                      .catch(() => {})
                  : setArchiving(true)
              }
            >
              {isArchived ? <ArchiveRestore size={15} /> : <Archive size={15} />}{' '}
              {isArchived ? '恢复' : '归档'}
              {names[table]}
            </button>
          )}
          <button type="button" onClick={close} disabled={busy}>
            取消
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? '保存中…' : `保存${isReminderMode ? '提醒' : names[table]}`}
          </button>
        </footer>
      </form>

      <AnimatePresence>
        {archiving && record && (table === 'tasks' || table === 'projects') && (
          <Confirm
            key="archive"
            title={`归档${names[table]}`}
            message={
              table === 'projects'
                ? '归档项目后，其任务和关联日程将一起从日常视图移出，历史统计与专注记录保留，可在归档中恢复。'
                : '归档后从日常列表移出，保留任务内容、日程、历史统计及专注记录，可在归档中恢复。'
            }
            label={`归档${names[table]}`}
            danger={false}
            close={() => setArchiving(false)}
            action={async () => {
              await archive(table, record.id, true);
              close();
            }}
          />
        )}
        {duplicateToDelete && (
          <Confirm
            key="duplicate"
            title="移除重复日程"
            message={`仅删除重复的「${duplicateToDelete.title}」。当前编辑的日程和任务均保留，此操作无法撤销。`}
            label="移除重复项"
            close={() => setDuplicateToDelete(null)}
            action={async () => {
              await remove('schedules', duplicateToDelete.id);
            }}
          />
        )}
        {deleting && record && (
          <Confirm
            title={`删除${isReminderMode ? '提醒' : names[table]}`}
            message={deleteMessage}
            label={`删除${isReminderMode ? '提醒' : names[table]}`}
            close={() => setDeleting(false)}
            action={async () => {
              await remove(table, record.id);
              close();
            }}
          />
        )}
      </AnimatePresence>
    </Modal>
  );
}
