import {AlertChoices} from './Planning';
import { conflictText, expandSeries, occurrenceDates } from './agenda-planning';
import { useReminders, scheduleSlot } from './Reminders';
import { addDays } from '../../src/domain/dates';
import { useRef, useState, type ComponentProps, type FormEvent } from 'react';
import type { Data, Table, Tables } from '../../src/domain/model';
import { periodLabels, priorityLabels, statusLabels } from '../../src/domain/model';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';
import type { WorkspaceChange } from './workspace-edit';

export type EditorTable = Extract<Table, 'schedules' | 'tasks' | 'projects' | 'events' | 'stages'>;
export type EditorTarget = {
  [K in EditorTable]: {
    table: K;
    item?: Tables[K];
    projectId?: string;
    stageId?: string; taskId?:string;
    time?: string;
    endTime?: string;
  };
}[EditorTable];

const nouns: Record<EditorTable, string> = {
  schedules: '日程',
  tasks: '任务',
  projects: '项目',
  events: '特殊日期',
  stages: '阶段',
};

export function scheduleEditorTitle(target: EditorTarget) {
  if (target.endTime) return '安排日程';
  return `${target.item ? '编辑' : '新建'}${nouns[target.table]}`;
}

export function NativeScheduleInput(props: ComponentProps<'input'>) {
  return (
    <span className="schedule-native-field">
      <input {...props} />
    </span>
  );
}

export function ScheduleEditor({
  target,
  data,
  date,
  commit,
  onSaved,
  busy,
  setBusy,
}: {
  target: EditorTarget;
  data: Data;
  date: string;
  commit: (changes: WorkspaceChange[]) => Promise<void>;
  onSaved: (day: string) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const { table, item } = target;
  const task = table === 'tasks' ? target.item : undefined;
  const schedule = table === 'schedules' ? target.item : undefined;
  const stage = table === 'stages' ? target.item : undefined;
  const special = table === 'events' ? target.item : undefined;
  const [projectId, setProjectId] = useState(task?.project_id ?? target.projectId ?? '');
  const [dueDate, setDueDate] = useState(task ? (task.due_date ?? '') : date);
  const [period, setPeriod] = useState(schedule?.period ?? (target.time ? 'exact' : 'anytime'));
  const [custom,customize]=useState(schedule?.alerts!=null);
  const [alerts,setAlerts]=useState(schedule?.alerts??'15,-1');
  const [repeat, setRepeat] = useState('');
  const [unit, setUnit] = useState('day');
  const [step, setStep] = useState(1);
  const [start, setStart] = useState(schedule?.date ?? date);
  const [until, setUntil] = useState('');
  const [warning, setWarning] = useState('');
  const { marks } = useReminders();
  const anchor = table === 'tasks' ? dueDate : start;
  let dates: string[] = [];
  let repeatError = '';
  if (repeat) {
    try {
      dates = occurrenceDates(
        anchor,
        until,
        repeat === 'custom' ? unit : repeat,
        repeat === 'custom' ? step : 1,
      );
    } catch (e) {
      repeatError = (e as Error).message;
    }
  }
  const [firstStage, setFirstStage] = useState(false);
  const [error, setError] = useState('');
  const feedback = useSaveFeedback();
  const saved = feedback.phase !== null;
  const [id] = useState(() => item?.id ?? crypto.randomUUID());
  const [firstStageId] = useState(() => crypto.randomUUID());
  const inFlight = useRef(false);
  const savedDate = useRef(date);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || saved) return;
    const fields = new FormData(event.currentTarget);
    const value = (key: string) => String(fields.get(key) ?? '');
    const now = new Date().toISOString();
    const base = {
      id,
      title: value('title'),
      created_at: item?.created_at ?? now,
      updated_at: now,
    };
    const expected = item?.updated_at;
    const notes = value('notes');
    let changes: WorkspaceChange[] = [];
    switch (table) {
      case 'schedules':
        changes.push({
          table,
          expected,
          record: {
            ...base,
            notes,place:value('place').trim(),address:value('address').trim(),leave_minutes:period==='exact'?value('leave_minutes')||null:null,alerts:custom?alerts:null,
            period,
            date: value('date'),
            task_id: value('task_id') || null,
            start_time: period === 'exact' ? value('start_time') || null : null,
            end_time: period === 'exact' ? value('end_time') || null : null,
            ...(period === 'exact' && value('span_end') && value('span_end') !== start
              ? { end_date: value('span_end') }
              : {}),
            completed_at: schedule?.completed_at ?? null,
          },
        });
        break;
      case 'tasks':
        changes.push({
          table,
          expected,
          record: {
            ...base,
            notes,
            status: value('status') as Tables['tasks']['status'],
            urgency:value('priority')==='urgent'?'urgent':null,estimated_minutes:value('estimated_minutes')||null,priority: (value('priority')==='urgent'?'high':value('priority')) as Tables['tasks']['priority'],
            due_date: dueDate || null,
            due_time: dueDate ? value('due_time') || null : null,
            project_id: projectId || null,
            stage_id: value('stage_id') || null,
            archived_at: task?.archived_at ?? null,
          },
        });
        break;
      case 'events':
        changes.push({
          table,
          expected,
          record: {
            ...base,
            notes,
            date: value('date'),
            kind: value('kind') as Tables['events']['kind'],
          },
        });
        break;
      case 'projects':
        changes.push({
          table,
          expected,
          record: { ...base, notes, archived_at: target.item?.archived_at ?? null },
        });
        if (firstStage)
          changes.push({
            table: 'stages',
            record: {
              ...base,
              id: firstStageId,
              title: value('stage_title'),
              project_id: id,
              start_date: value('start_date'),
              end_date: value('end_date'),
            },
          });
        break;
      case 'stages':
        changes.push({
          table,
          expected,
          record: {
            ...base,
            project_id: projectId,
            start_date: value('start_date'),
            end_date: value('end_date'),
          },
        });
        break;
    }
    if (repeatError) {
      setError(repeatError);
      return;
    }
    if (repeat) {
      try {
        changes = expandSeries(changes[0], dates);
      } catch (e) {
        setError((e as Error).message);
        return;
      }
    }
    if (table === 'schedules') {
      const conflict = conflictText(
        changes.flatMap((c) => ('record' in c && c.table === 'schedules' ? [c.record] : [])),
        data.schedules.filter((s) => !['skip', 'cancel'].includes(marks[scheduleSlot(s)])),
      );
      if (conflict && conflict !== warning) {
        setError('');
        setWarning(conflict);
        return;
      }
    }
    setWarning('');
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await feedback.run(async () => {
        await commit(changes);
        if (table === 'tasks' && dueDate) savedDate.current = dueDate;
        else if (table === 'schedules' || table === 'events') savedDate.current = value('date');
      });
    } catch (cause) {
      const failure = cause as { issues?: { message: string }[]; message?: string };
      setBusy(false);
      setError(failure.issues?.[0]?.message ?? failure.message ?? '暂时无法保存，请重试。');
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <form
      className="schedule-editor-form"
      onSubmit={submit}
      onChange={() => {
        setWarning('');
        setError('');
      }}
    >
      <fieldset disabled={busy || saved}>
        <legend>基本信息</legend>
        <div className="schedule-editor-fields">
          <label>
            名称
            <input name="title" required maxLength={300} defaultValue={item?.title??data.tasks.find(t=>t.id===target.taskId)?.title} />
          </label>
          {table !== 'stages' && (
            <label>
              备注
              <textarea
                name="notes"
                rows={3}
                maxLength={20000}
                defaultValue={item && 'notes' in item ? item.notes : ''}
              />
            </label>
          )}
        </div>
      </fieldset>
      {(table === 'schedules' || table === 'events') && (
        <fieldset disabled={busy || saved}>
          <legend>日期与时间</legend>
          <div className="schedule-editor-fields">
            <label>
              日期
              <NativeScheduleInput
                type="date"
                name="date"
                min="1900-01-01"
                max="9999-12-31"
                required
                defaultValue={schedule?.date ?? special?.date ?? date}
                onChange={(e) => setStart(e.target.value)}
              />
            </label>
            {table === 'events' ? (
              <label>
                类型
                <select name="kind" aria-label="类型" defaultValue={special?.kind ?? 'event'}>
                  <option value="event">固定事件</option>
                  <option value="rest">休息日</option>
                </select>
              </label>
            ) : (
              <>
                <label>
                  时段
                  <select
                    aria-label="时段"
                    value={period}
                    onChange={(event) => setPeriod(event.target.value as typeof period)}
                  >
                    {Object.entries(periodLabels).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {period === 'exact' && (
                  <>
                    <label>
                      开始时间
                      <NativeScheduleInput
                        type="time"
                        name="start_time"
                        required
                        defaultValue={schedule?.start_time ?? target.time}
                      />
                    </label>
                    <label>
                      结束时间
                      <NativeScheduleInput
                        type="time"
                        name="end_time"
                        defaultValue={schedule?.end_time ?? target.endTime ?? ''}
                      />
                    </label>
                    <label>
                      结束日期
                      <NativeScheduleInput
                        type="date"
                        name="span_end"
                        min={start}
                        max="9999-12-31"
                        defaultValue={schedule?.end_date ?? ''}
                      />
                    </label>
                    <p>留空表示当天结束。跨天请选择结束日期和时间。</p>
                  </>
                )}
                <label>
                  关联任务
                  <select
                    name="task_id"
                    aria-label="关联任务"
                    defaultValue={schedule?.task_id ?? target.taskId??''}
                  >
                    <option value="">独立日程</option>
                    {data.tasks.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.title}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
          </div>
        </fieldset>
      )}
      {table==='schedules'&&<fieldset disabled={busy||saved}><legend>地点与提醒</legend><div className="schedule-editor-fields">
      <label>地点<input name="place" maxLength={150} defaultValue={schedule?.place} placeholder="可选"/></label>
      <label>详细地址<input name="address" maxLength={400} defaultValue={schedule?.address} placeholder="用于地图导航"/></label>
      {period==='exact'&&<label>提前出发<input aria-label="提前出发（分钟）" name="leave_minutes" type="number" inputMode="numeric" min="1" max="1440" defaultValue={schedule?.leave_minutes??''} placeholder="分钟，含路程和预留时间"/></label>}
      <label>提醒规则<select value={custom?'own':'default'} onChange={e=>customize(e.target.value==='own')}><option value="default">全局默认</option><option value="own">单独设置</option></select></label>
      {custom&&<AlertChoices value={alerts} set={setAlerts} exact={period==='exact'}/>}
      </div></fieldset>}
      {table === 'tasks' && (
        <>
          <fieldset disabled={busy || saved}>
            <legend>任务设置</legend>
            <div className="schedule-editor-fields">
              <label>
                状态
                <select name="status" aria-label="状态" defaultValue={task?.status ?? 'todo'}>
                  {Object.entries(statusLabels).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                优先级
                <select
                  name="priority"
                  aria-label="优先级"
                  defaultValue={task?.urgency??task?.priority ?? 'medium'}
                >
                  <option value="urgent">紧急</option>{Object.entries(priorityLabels).reverse().map(([key, label]) => (
                    <option key={key} value={key}>
                      {key==='medium'?'普通':label}
                    </option>
                  ))}
                </select>
              </label>
              <label>预计耗时<input aria-label="预计耗时（分钟）" name="estimated_minutes" type="number" inputMode="numeric" min="1" max="10080" placeholder="分钟，可选" defaultValue={task?.estimated_minutes??''}/></label>
              <label>
                截止日期
                <NativeScheduleInput
                  type="date"
                  min="1900-01-01"
                  max="9999-12-31"
                  value={dueDate}
                  onChange={(event) => setDueDate(event.target.value)}
                />
              </label>
              {dueDate && (
                <label>
                  截止时间
                  <NativeScheduleInput
                    type="time"
                    name="due_time"
                    defaultValue={task?.due_time ?? ''}
                  />
                </label>
              )}
            </div>
          </fieldset>
          <fieldset disabled={busy || saved}>
            <legend>归属</legend>
            <div className="schedule-editor-fields">
              <label>
                项目
                <select
                  aria-label="项目"
                  value={projectId}
                  onChange={(event) => setProjectId(event.target.value)}
                >
                  <option value="">独立任务</option>
                  {data.projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.title}
                    </option>
                  ))}
                </select>
              </label>
              {projectId && (
                <label>
                  阶段
                  <select
                    key={projectId}
                    aria-label="阶段"
                    name="stage_id"
                    defaultValue={
                      projectId === (task?.project_id ?? target.projectId)
                        ? (task?.stage_id ?? target.stageId ?? '')
                        : ''
                    }
                  >
                    <option value="">未指定</option>
                    {data.stages
                      .filter((row) => row.project_id === projectId)
                      .map((row) => (
                        <option value={row.id} key={row.id}>
                          {row.title}
                        </option>
                      ))}
                  </select>
                </label>
              )}
            </div>
          </fieldset>
        </>
      )}
      {table === 'projects' && !item && (
        <button
          type="button"
          className="workbench-detail-button"
          aria-expanded={firstStage}
          disabled={busy || saved}
          onClick={() => setFirstStage(!firstStage)}
        >
          {firstStage ? '移除首个阶段' : '添加首个阶段'}
        </button>
      )}
      {(firstStage || table === 'stages') && (
        <fieldset disabled={busy || saved}>
          <legend>阶段安排</legend>
          <div className="schedule-editor-fields">
            {firstStage && (
              <label>
                阶段名称
                <input name="stage_title" required maxLength={300} />
              </label>
            )}
            <label>
              开始日期
              <NativeScheduleInput
                type="date"
                name="start_date"
                min="1900-01-01"
                max="9999-12-31"
                required
                defaultValue={stage?.start_date ?? date}
              />
            </label>
            <label>
              结束日期
              <NativeScheduleInput
                type="date"
                name="end_date"
                min="1900-01-01"
                max="9999-12-31"
                required
                defaultValue={stage?.end_date ?? date}
              />
            </label>
          </div>
        </fieldset>
      )}
      {!item && (table === 'tasks' || table === 'schedules') && (
        <fieldset disabled={busy || saved}>
          <legend>重复安排</legend>
          <div className="schedule-editor-fields">
            <label>
              重复
              <select
                aria-label="重复"
                value={repeat}
                onChange={(e) => {
                  setRepeat(e.target.value);
                  if (!until && anchor) setUntil(addDays(anchor, 27));
                }}
              >
                <option value="">不重复</option>
                <option value="day">每天</option>
                <option value="weekday">工作日（周一至周五）</option>
                <option value="week">每周</option>
                <option value="month">每月</option>
                <option value="custom">自定义</option>
              </select>
            </label>
            {repeat === 'custom' && (
              <>
                <label>
                  每隔
                  <input
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max="365"
                    required
                    value={step || ''}
                    onChange={(e) => setStep(Number(e.target.value))}
                  />
                </label>
                <label>
                  单位
                  <select value={unit} onChange={(e) => setUnit(e.target.value)}>
                    <option value="day">天</option>
                    <option value="week">周</option>
                    <option value="month">月</option>
                  </select>
                </label>
              </>
            )}
            {repeat && (
              <>
                <label>
                  重复至
                  <NativeScheduleInput
                    type="date"
                    min={anchor}
                    max="9999-12-31"
                    required
                    value={until}
                    onChange={(e) => setUntil(e.target.value)}
                  />
                </label>
                <p role="status">
                  {!anchor
                    ? '请先选择日期'
                    : repeatError ||
                      '共 ' +
                        dates.length +
                        ' 次，每次可单独编辑、完成或删除。' +
                        (table === 'tasks' ? '任务名会附上截止日期。' : '')}
                </p>
              </>
            )}
          </div>
        </fieldset>
      )}
      {warning && (
        <p role="alert" className="schedule-editor-error">
          {warning}
        </p>
      )}
      {error && (
        <p role="alert" className="schedule-editor-error">
          {error}
        </p>
      )}
      <button
        type="submit"
        className="schedule-editor-save me-avatar-action"
        disabled={busy || saved}
        data-feedback={feedback.phase ?? undefined}
        aria-label={
          feedback.phase === 'saving'
            ? '正在保存…'
            : feedback.phase
              ? '已保存'
              : warning
                ? '仍然保存'
                : '保存'
        }
      >
        <SaveFeedbackContent
          feedback={feedback}
          onFinished={() => {
            setBusy(false);
            onSaved(savedDate.current);
          }}
        >
          {warning ? '仍然保存' : '保存'}
        </SaveFeedbackContent>
      </button>
    </form>
  );
}
