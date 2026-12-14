import { useReminders, scheduleSlot } from './Reminders';
import { conflictText } from './agenda-planning';
import { useRef, useState, type FormEvent } from 'react';
import { Plus, Trash2, Undo2 } from 'lucide-react';
import { compareSchedules, formatDate, scheduleTime } from '../../src/domain/dates';
import { periodLabels, type Schedule, type Task } from '../../src/domain/model';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import { NativeScheduleInput } from './ScheduleEditor';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';
import type { WorkspaceView } from './cloud-workspace';

export function TaskPlans({
  task,
  date,
  schedules,
  commit,
  setBusy,
  onSaved,
  active,
}: {
  task: Task;
  date: string;
  schedules: Schedule[];
  commit?: WorkspaceView['commit'];
  setBusy: (busy: boolean) => void;
  onSaved: () => void;
  active: boolean;
}) {
  const { marks } = useReminders();
  const [warning, setWarning] = useState('');
  const [original] = useState(() =>
    schedules.filter(({ task_id }) => task_id === task.id).sort(compareSchedules),
  );
  const [plans, setPlans] = useState<Schedule[]>(original);
  const [attachments, setAttachments] = useState<Schedule[]>([]);
  const [candidate, setCandidate] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const feedback = useSaveFeedback(true);
  const inFlight = useRef(false);
  const locked = confirming || feedback.phase !== null;
  const removed = original.filter(({ id }) => !plans.some((plan) => plan.id === id));
  const independent = schedules
    .filter(({ id, task_id }) => !task_id && !plans.some((plan) => plan.id === id))
    .sort(compareSchedules);

  function add() {
    const stamp = new Date().toISOString();
    setPlans((rows) => [
      ...rows,
      {
        id: crypto.randomUUID(),
        title: task.title,
        task_id: task.id,
        date,
        period: 'anytime',
        notes: '',
        start_time: null,
        end_time: null,
        created_at: stamp,
        updated_at: stamp,
      },
    ]);
    setError('');
  }

  function attach() {
    const row = independent.find(({ id }) => id === candidate);
    if (!row) return;
    setPlans((rows) => [...rows, { ...row, task_id: task.id }]);
    setAttachments((rows) => [...rows.filter(({ id }) => id !== row.id), row]);
    setCandidate('');
    setError('');
  }

  function update(id: string, changes: Partial<Schedule>) {
    setPlans((rows) => rows.map((item) => (item.id === id ? { ...item, ...changes } : item)));
    setError('');
  }

  async function save() {
    if (!active || !commit || inFlight.current) return;
    const activePlan = (s: Schedule) => !['skip', 'cancel'].includes(marks[scheduleSlot(s)]);
    const conflict = conflictText(
      plans.filter(activePlan),
      schedules.filter((s) => s.task_id !== task.id && activePlan(s)),
    );
    if (conflict && conflict !== warning) {
      setWarning(conflict);
      return;
    }
    setWarning('');
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const updated_at = new Date().toISOString();
      await feedback.run(() =>
        commit([
          {
            taskId: task.id,
            plans: plans.map((plan) => ({ ...plan, updated_at })),
            expected: original.map(({ id, updated_at }) => ({ id, updated_at })),
            attaching: attachments.map(({ id, updated_at }) => ({ id, updated_at })),
          },
        ]),
      );
    } catch (cause) {
      const failure = cause as { issues?: { message: string }[]; message?: string };
      setError(failure.issues?.[0]?.message ?? failure.message ?? '无法保存关联日程，请重试。');
      setBusy(false);
    } finally {
      inFlight.current = false;
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || !commit) return;
    if (removed.length) setConfirming(true);
    else void save();
  }

  return (
    <form
      className="schedule-editor-form task-plans"
      onSubmit={submit}
      onChange={() => setWarning('')}
    >
      <div className="task-plans-heading">
        <h2>{task.title}</h2>
        <p>
          {task.due_date
            ? `截止 ${formatDate(task.due_date)}${task.due_time ? ` · ${task.due_time}` : ''}`
            : '未设截止日期'}{' '}
          · {plans.length} 条执行安排
        </p>
      </div>
      {plans.map((plan, index) => (
        <fieldset
          key={plan.id}
          disabled={locked || !commit}
          className="task-plan"
          data-plan-id={plan.id}
        >
          <legend>安排 {index + 1}</legend>
          <div className="schedule-editor-fields">
            <label>
              名称
              <input
                required
                maxLength={300}
                value={plan.title}
                onChange={(event) => update(plan.id, { title: event.target.value })}
              />
            </label>
            <label>
              日期
              <NativeScheduleInput
                type="date"
                required
                min="1900-01-01"
                max="9999-12-31"
                value={plan.date}
                onChange={(event) => update(plan.id, { date: event.target.value })}
              />
            </label>
            <label>
              时段
              <select
                aria-label="时段"
                value={plan.period}
                onChange={(event) => {
                  const period = event.target.value as Schedule['period'];
                  update(
                    plan.id,
                    period === 'exact'
                      ? { period }
                      : { period, start_time: null, end_time: null, end_date: undefined },
                  );
                }}
              >
                {Object.entries(periodLabels).map(([key, label]) => (
                  <option value={key} key={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {plan.period === 'exact' && (
              <>
                <label>
                  开始时间
                  <NativeScheduleInput
                    type="time"
                    required
                    value={plan.start_time ?? ''}
                    onChange={(event) =>
                      update(plan.id, { start_time: event.target.value || null })
                    }
                  />
                </label>
                <label>
                  结束时间
                  <NativeScheduleInput
                    type="time"
                    value={plan.end_time ?? ''}
                    onChange={(event) => update(plan.id, { end_time: event.target.value || null })}
                  />
                </label>
                <label>
                  结束日期
                  <NativeScheduleInput
                    type="date"
                    min={plan.date}
                    max="9999-12-31"
                    value={plan.end_date ?? ''}
                    onChange={(e) =>
                      update(plan.id, {
                        end_date:
                          e.target.value && e.target.value !== plan.date
                            ? e.target.value
                            : undefined,
                      })
                    }
                  />
                </label>
              </>
            )}
            <label>
              备注
              <textarea
                maxLength={20000}
                rows={2}
                value={plan.notes}
                onChange={(event) => update(plan.id, { notes: event.target.value })}
              />
            </label>
            <button
              type="button"
              className="workbench-detail-button task-plan-remove"
              aria-label={`移除安排 ${index + 1}`}
              onClick={() => {
                setPlans((rows) => rows.filter(({ id }) => id !== plan.id));
                setError('');
              }}
            >
              <Trash2 aria-hidden="true" /> 移除安排
            </button>
          </div>
        </fieldset>
      ))}
      {!plans.length && <p className="workbench-empty">还没有关联日程</p>}
      {removed.length > 0 && (
        <div className="agenda-actions">
          {removed.map((plan) => (
            <button
              key={plan.id}
              type="button"
              disabled={locked || !commit}
              onClick={() => setPlans((rows) => [...rows, plan].sort(compareSchedules))}
            >
              <Undo2 aria-hidden="true" />
              <span>撤销移除「{plan.title}」</span>
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="workbench-detail-button"
        disabled={locked || !commit}
        onClick={add}
      >
        <Plus aria-hidden="true" /> 新增日程
      </button>
      {independent.length > 0 && (
        <fieldset disabled={locked || !commit}>
          <legend>关联已有日程</legend>
          <div className="schedule-editor-fields">
            <label>
              日程
              <select
                aria-label="独立日程"
                value={candidate}
                onChange={(event) => setCandidate(event.target.value)}
              >
                <option value="">选择独立日程</option>
                {independent.map((item) => (
                  <option key={item.id} value={item.id}>
                    {formatDate(item.date)} · {scheduleTime(item)} · {item.title}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="workbench-detail-button"
              type="button"
              disabled={!candidate}
              onClick={attach}
            >
              添加到任务
            </button>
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
        data-fog-feedback=""
        data-feedback={feedback.phase ?? undefined}
        disabled={locked || !commit}
        aria-label={
          feedback.phase === 'saving'
            ? '正在保存…'
            : feedback.phase
              ? '已保存'
              : warning
                ? '仍然保存'
                : '保存关联日程'
        }
      >
        <SaveFeedbackContent
          feedback={feedback}
          fog
          onFinished={() => {
            setBusy(false);
            onSaved();
          }}
        >
          {feedback.phase ? '已保存' : warning ? '仍然保存' : '保存关联日程'}
        </SaveFeedbackContent>
      </button>
      {active && confirming && (
        <AssistantDeleteDialog
          kind="agenda"
          title={task.title}
          headingText={`删除 ${removed.length} 条关联日程？`}
          description="其余改动也会一起保存。任务及截止时间会保留。"
          onSettled={(confirmed) => {
            setConfirming(false);
            if (confirmed) void save();
          }}
        />
      )}
    </form>
  );
}
