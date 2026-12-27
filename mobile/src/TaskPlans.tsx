import { useState, useLayoutEffect, useRef } from 'react';
import { CalendarDays, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { compareSchedules, formatDate, scheduleTime } from '../../src/domain/dates';
import type { Task, Schedule } from '../../src/domain/model';
import { NativeScheduleInput } from './ScheduleEditor';
import type { WorkspaceView } from './cloud-workspace';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import { MotionRows } from './MotionRows';
import { FogSelect } from './EditorControls';
import { FogSwap } from './FogSwap';
import { onDay } from './agenda-planning';
import { scheduleSlot, useReminders } from './Reminders';
import { calendarMotionReduced } from './use-calendar-pager';

export function TaskPlans({
  task,
  schedules,
  active,
  commit,
  setBusy,
  onEdit,
  settled,
  previousIds,
}: {
  task: Task;
  schedules: Schedule[];
  active: boolean;
  commit?: WorkspaceView['commit'];
  setBusy: (busy: boolean) => void;
  onEdit: (item?: Schedule) => void;
  settled: boolean;
  previousIds?: string[];
}) {
  const linked = schedules.filter((s) => s.task_id === task.id).sort(compareSchedules);
  const [before] = useState(() => new Set(previousIds ?? linked.map((s) => s.id)));
  const [fresh, setFresh] = useState<string[]>(() =>
    previousIds ? linked.filter((s) => !before.has(s.id)).map((s) => s.id) : [],
  );
  const [day, filter] = useState(''),
    [candidate, pick] = useState(''),
    [removing, ask] = useState<Schedule>(),
    [pending, setPending] = useState(''),
    [error, report] = useState('');
  const { marks } = useReminders();
  const root = useRef<HTMLDivElement>(null);
  const layout = useRef(new Map<string, number>());
  const lock = useRef(false);
  const independent = schedules.filter((s) => !s.task_id&&!s.reminder).sort(compareSchedules);
  const choices = day ? independent.filter((s) => onDay(s, day)) : independent;
  const locked = !active || !commit || !!pending || !!removing;
  const rank = new Map(fresh.map((id, index) => [id, index]));
  const visible = linked
    .filter((s) => !active || settled || !fresh.includes(s.id))
    .sort((a, b) => (rank.get(a.id) ?? fresh.length) - (rank.get(b.id) ?? fresh.length));
  const order = JSON.stringify(visible.map((s) => s.id));
  useLayoutEffect(() => {
    const stack = root.current?.querySelector<HTMLElement>('.plan-stack');
    if (!stack) return;
    const previous = layout.current;
    const next = new Map<string, number>();
    const elements = Array.from(stack.querySelectorAll<HTMLElement>('.motion-row'));
    const below = stack.nextElementSibling;
    if (below instanceof HTMLElement) elements.push(below);
    const easing =
      getComputedStyle(stack).getPropertyValue('--ease-ios-decel').trim() || 'ease-out';
    const reduced = calendarMotionReduced();
    const moves = elements.map((el) => {
      const id = el.dataset.rowId ?? 'filter';
      const old = previous.get(id);
      const top = el.offsetTop;
      const motion = el.getAnimations().find((a) => a.id === 'plan-shift');
      const ongoing = motion ? new DOMMatrixReadOnly(getComputedStyle(el).transform).m42 : 0;
      return { id, el, top, old, ongoing, motion };
    });
    for (const { id, el, top, old, ongoing, motion } of moves) {
      motion?.cancel();
      if (el.hasAttribute('data-exit')) {
        if (old !== undefined) el.style.top = old + ongoing + 'px';
        continue;
      }
      el.style.removeProperty('top');
      next.set(id, top);
      if (!reduced && old !== undefined && old + ongoing !== top)
        el.animate(
          [
            { transform: 'translate3d(0,' + (old + ongoing - top) + 'px,0)' },
            { transform: 'translate3d(0,0,0)' },
          ],
          { duration: 480, easing, id: 'plan-shift' },
        );
    }
    layout.current = next;
  }, [order]);
  function showFirst() {
    const screen = root.current?.closest('.screen');
    if (screen && screen.scrollTop > 0)
      screen.scrollTo({ top: 0, behavior: calendarMotionReduced() ? 'instant' : 'smooth' });
  }
  useLayoutEffect(() => {
    if (active && settled && fresh.length) showFirst();
  }, [active, settled]);
  async function change(row: Schedule, remove: boolean) {
    if (!commit || lock.current || !active) return;
    lock.current = true;
    setBusy(true);
    setPending(row.id);
    report('');
    if (!remove) setFresh((ids) => [row.id, ...ids.filter((id) => id !== row.id)]);
    const next = remove
      ? linked.filter((s) => s.id !== row.id)
      : [...linked, { ...row, task_id: task.id, updated_at: new Date().toISOString() }];
    try {
      await commit([
        {
          taskId: task.id,
          plans: next,
          expected: linked.map(({ id, updated_at }) => ({ id, updated_at })),
          attaching: remove ? [] : [{ id: row.id, updated_at: row.updated_at }],
        },
      ]);
      if (!remove) {
        pick('');
        showFirst();
      }
    } catch (e) {
      if (!remove) setFresh((ids) => ids.filter((id) => id !== row.id));
      report(e instanceof Error ? e.message : '保存失败，请重试');
    } finally {
      lock.current = false;
      setBusy(false);
      setPending('');
    }
  }
  return (
    <div ref={root} className="schedule-editor-form task-plans">
      <div className="task-plans-heading">
        <h2>{task.title}</h2>
        <p>
          {task.due_date
            ? '截止 ' + formatDate(task.due_date) + (task.due_time ? ' · ' + task.due_time : '')
            : '未设截止日期'}{' '}
          ·{' '}
          <FogSwap inline compact view={String(visible.length)}>
            {visible.length} 条执行安排
          </FogSwap>
        </p>
      </div>
      <button className="workbench-detail-button" disabled={locked} onClick={() => onEdit()}>
        <Plus /> 新增日程
      </button>
      {error && (
        <p className="schedule-editor-error" role="alert">
          {error}
        </p>
      )}
      <div className="plan-stack">
        <MotionRows items={visible} identify={(s) => s.id}>
          {(s, i) => (
            <article className="linked-plan" data-plan-id={s.id}>
              <button
                type="button"
                disabled={locked}
                className="workbench-open wb-tile"
                data-tone={
                  s.completed_at || ['cancel', 'skip'].includes(marks[scheduleSlot(s)])
                    ? 'rest'
                    : 'schedule'
                }
                onClick={() => onEdit(s)}
              >
                <span className="linked-icon">
                  <CalendarDays />
                </span>
                <span className="workbench-row-copy">
                  <strong>{s.title}</strong>
                  <span className="workbench-row-note">
                    {s.reminder?'提醒 · ':''}{formatDate(s.date)} · {scheduleTime(s)}
                  </span>
                  {(s.place || s.notes) && <small>{s.place || s.notes}</small>}
                </span>
                <ChevronRight />
              </button>
              <button
                type="button"
                className="task-plan-remove"
                aria-label={'移除安排 ' + (i + 1)}
                disabled={locked}
                onClick={() => ask(s)}
              >
                <Trash2 />
                <FogSwap inline compact view={String(pending === s.id)}>
                  {pending === s.id ? '正在移除…' : '移除安排'}
                </FogSwap>
              </button>
            </article>
          )}
        </MotionRows>
      </div>
      <fieldset disabled={locked}>
        <legend>关联已有日程</legend>
        <div className="schedule-editor-fields">
          <div className="schedule-field-row">
            <span className="schedule-field-label">筛选日期</span>
            <NativeScheduleInput
              aria-label="筛选日期"
              type="date"
              value={day}
              onChange={(e) => {
                filter(e.target.value);
                pick('');
              }}
            />
          </div>
          {day && (
            <button
              className="plan-clear"
              onClick={() => {
                filter('');
                pick('');
              }}
            >
              显示全部日期
            </button>
          )}
          <div className="schedule-field-row">
            <span className="schedule-field-label">日程</span>
            <FogSelect aria-label="独立日程" value={candidate} onChange={(e) => pick(e.target.value)}>
              <option value="">{choices.length ? '选择独立日程' : '暂无可关联日程'}</option>
              {choices.map((s) => (
                <option key={s.id} value={s.id}>
                  {formatDate(s.date)} · {scheduleTime(s)} · {s.title}
                </option>
              ))}
            </FogSelect>
          </div>
          <button
            className="workbench-detail-button"
            disabled={!choices.some((s) => s.id === candidate)}
            onClick={() => {
              const row = choices.find((s) => s.id === candidate);
              if (row) void change(row, false);
            }}
          >
            <FogSwap inline compact view={String(!!pending && candidate === pending)}>
              {pending && candidate === pending ? '正在关联…' : '添加到任务'}
            </FogSwap>
          </button>
        </div>
      </fieldset>
      {removing && (
        <AssistantDeleteDialog
          kind="agenda"
          headingText="移除这条安排？"
          title={removing.title}
          description="这条日程将被删除，任务本身会保留。可在回收站恢复日程。"
          onSettled={(ok) => {
            ask(undefined);
            if (ok) void change(removing, true);
          }}
        />
      )}
    </div>
  );
}
