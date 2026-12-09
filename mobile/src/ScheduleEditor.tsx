import { useRef, useState, type ComponentProps, type FormEvent } from 'react';
import type { Data, Table, Tables } from '../../src/domain/model';
import { periodLabels, priorityLabels, statusLabels } from '../../src/domain/model';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';
import type { WorkspaceChange } from './workspace-edit';

export type EditorTable = Extract<Table, 'schedules' | 'tasks' | 'projects' | 'events' | 'stages'>;
export type EditorTarget = {
  [K in EditorTable]: { table: K; item?: Tables[K]; projectId?: string; stageId?: string; time?: string };
}[EditorTable];

const nouns: Record<EditorTable, string> = {
  schedules: '日程',
  tasks: '任务',
  projects: '项目',
  events: '特殊日期',
  stages: '阶段',
};

export function scheduleEditorTitle(target: EditorTarget) {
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
    const changes: WorkspaceChange[] = [];
    switch (table) {
      case 'schedules':
        changes.push({
          table,
          expected,
          record: {
            ...base,
            notes,
            period,
            date: value('date'),
            task_id: value('task_id') || null,
            start_time: period === 'exact' ? value('start_time') || null : null,
            end_time: period === 'exact' ? value('end_time') || null : null,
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
            priority: value('priority') as Tables['tasks']['priority'],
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
    <form className="schedule-editor-form" onSubmit={submit}>
      <fieldset disabled={busy || saved}>
        <legend>基本信息</legend>
        <div className="schedule-editor-fields">
          <label>
            名称
            <input name="title" required maxLength={300} defaultValue={item?.title} />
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
                        defaultValue={schedule?.end_time ?? ''}
                      />
                    </label>
                    <p>可只填开始时间。跨午夜的安排请按日期分别创建。</p>
                  </>
                )}
                <label>
                  关联任务
                  <select
                    name="task_id"
                    aria-label="关联任务"
                    defaultValue={schedule?.task_id ?? ''}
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
                  defaultValue={task?.priority ?? 'medium'}
                >
                  {Object.entries(priorityLabels).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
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
                    defaultValue={projectId === (task?.project_id ?? target.projectId)
                      ? (task?.stage_id ?? target.stageId ?? '') : ''}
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
        aria-label={feedback.phase === 'saving' ? '正在保存…' : feedback.phase ? '已保存' : '保存'}
      >
        <SaveFeedbackContent
          feedback={feedback}
          onFinished={() => {
            setBusy(false);
            onSaved(savedDate.current);
          }}
        >
          保存
        </SaveFeedbackContent>
      </button>
    </form>
  );
}
