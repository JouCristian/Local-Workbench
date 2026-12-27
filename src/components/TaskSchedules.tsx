import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Plus,
  Trash2,
  Unlink,
  Link2,
  Clock,
  CheckCircle2,
  Play,
  MapPin,
} from 'lucide-react';
import { useStore, errorMessage } from '../state';
import { useV2 } from '../v2-state';
import { compareSchedules, localDate, scheduleTime } from '../domain/dates';
import { periodLabels, type Schedule } from '../domain/model';
import { formatDate, formatDateTime } from '../presentation/view';
import { formatMinutesLabel, isPointReminder } from '../domain/v2-planning';
import { DatePicker, TimePicker, Select } from './Controls';
import { Modal, Confirm } from './Modal';
import { appleEase, useMotionPreference } from './motion';

export function TaskSchedules({ taskId, close }: { taskId: string; close: () => void }) {
  const { data, busy, save, remove, notify } = useStore();
  const { focusRecords, launchFocus } = useV2();
  const task = data.tasks.find((item) => item.id === taskId);
  const reduced = useMotionPreference();

  const linked = useMemo(
    () =>
      data.schedules
        .filter((s) => s.task_id === taskId && !isPointReminder(s))
        .sort(compareSchedules),
    [data.schedules, taskId],
  );

  const [addingNew, setAddingNew] = useState(false);
  const [pickingExisting, setPickingExisting] = useState(false);
  const [filterDate, setFilterDate] = useState('');
  const [newPlan, setNewPlan] = useState({
    date: localDate(),
    period: 'exact' as Schedule['period'],
    start_time: '09:00',
    end_time: '10:00',
    title: task?.title ?? '',
    notes: '',
  });
  const [confirmDelete, setConfirmDelete] = useState<Schedule | null>(null);
  const [error, setError] = useState('');

  const availableExisting = useMemo(
    () =>
      data.schedules
        .filter(
          (s) =>
            !s.task_id &&
            !isPointReminder(s) &&
            (!filterDate || s.date === filterDate),
        )
        .sort(compareSchedules),
    [data.schedules, filterDate],
  );

  const focusBySchedule = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of focusRecords) {
      if (f.scheduleId) map.set(f.scheduleId, (map.get(f.scheduleId) ?? 0) + f.duration);
    }
    return map;
  }, [focusRecords]);

  const totalFocusMinutes = useMemo(() => {
    const schedIds = new Set(linked.map((s) => s.id));
    return Math.round(
      focusRecords
        .filter((f) => f.taskId === taskId || schedIds.has(f.scheduleId))
        .reduce((sum, f) => sum + f.duration, 0) / 60000,
    );
  }, [focusRecords, linked, taskId]);

  async function createLinked() {
    if (!task) return;
    setError('');
    const stamp = new Date().toISOString();
    try {
      await save('schedules', {
        id: crypto.randomUUID(),
        task_id: taskId,
        title: newPlan.title.trim() || task.title,
        date: newPlan.date,
        period: newPlan.period,
        start_time: newPlan.period === 'exact' ? newPlan.start_time || null : null,
        end_time: newPlan.period === 'exact' ? newPlan.end_time || null : null,
        notes: newPlan.notes,
        place: '',
        address: '',
        completed_at: null,
        created_at: stamp,
        updated_at: stamp,
      });
      setAddingNew(false);
      notify('已新建并关联日程');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function attachExisting(schedule: Schedule) {
    setError('');
    try {
      await save('schedules', {
        ...schedule,
        task_id: taskId,
        updated_at: new Date().toISOString(),
      });
      notify(`已关联日程「${schedule.title}」`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function detachSchedule(schedule: Schedule) {
    setError('');
    try {
      await save('schedules', {
        ...schedule,
        task_id: null,
        updated_at: new Date().toISOString(),
      });
      notify(`已解除关联「${schedule.title}」，日程已保留为独立日程`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Modal title="任务关联日程" close={close} busy={busy}>
      <div className="editor-body modal-scroll">
        <div className="task-plan-heading">
          <strong>{task?.title ?? '任务已不存在'}</strong>
          <p>
            {task?.due_date
              ? `截止 ${formatDateTime(task.due_date, task.due_time)}`
              : '未设置截止日期'}{' '}
            · {linked.length} 条关联日程 · 累计专注 {formatMinutesLabel(totalFocusMinutes)}
          </p>
          <span className="field-hint">
            「解除关联」仅断开任务连接并保留原日程；「删除日程」会永久移除该条安排。
          </span>
        </div>

        <div className="button-group" style={{ marginBottom: 12 }}>
          <button
            type="button"
            className={addingNew ? 'selected primary' : ''}
            onClick={() => {
              setAddingNew(!addingNew);
              setPickingExisting(false);
            }}
          >
            <Plus size={15} /> 新建关联日程
          </button>
          <button
            type="button"
            className={pickingExisting ? 'selected primary' : ''}
            onClick={() => {
              setPickingExisting(!pickingExisting);
              setAddingNew(false);
            }}
          >
            <Link2 size={15} /> 关联已有日程 ({availableExisting.length})
          </button>
        </div>

        <AnimatePresence initial={false}>
          {addingNew && (
            <motion.section
              className="task-plan-editor"
              initial={{ opacity: 0, height: reduced ? 'auto' : 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: reduced ? 'auto' : 0 }}
              transition={{ duration: reduced ? 0 : 0.2, ease: appleEase }}
            >
              <div className="form-grid">
                <label className="field">
                  <span>执行日期</span>
                  <DatePicker
                    label="新日程日期"
                    value={newPlan.date}
                    clearable={false}
                    onChange={(date) => setNewPlan((p) => ({ ...p, date }))}
                  />
                </label>
                <label className="field">
                  <span>时间安排</span>
                  <Select
                    label="新日程时段"
                    value={newPlan.period}
                    onChange={(period) =>
                      setNewPlan((p) => ({
                        ...p,
                        period: period as Schedule['period'],
                      }))
                    }
                    options={Object.entries(periodLabels).map(([value, label]) => ({
                      value,
                      label,
                    }))}
                  />
                </label>
              </div>
              {newPlan.period === 'exact' && (
                <div className="form-grid">
                  <label className="field">
                    <span>开始时间</span>
                    <TimePicker
                      label="新日程开始"
                      value={newPlan.start_time}
                      onChange={(start_time) => setNewPlan((p) => ({ ...p, start_time }))}
                    />
                  </label>
                  <label className="field">
                    <span>结束时间</span>
                    <TimePicker
                      label="新日程结束"
                      value={newPlan.end_time}
                      onChange={(end_time) => setNewPlan((p) => ({ ...p, end_time }))}
                    />
                  </label>
                </div>
              )}
              <div className="button-group" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
                <button type="button" onClick={() => setAddingNew(false)}>
                  取消
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => void createLinked()}
                >
                  创建并关联
                </button>
              </div>
            </motion.section>
          )}

          {pickingExisting && (
            <motion.section
              className="task-plan-editor"
              initial={{ opacity: 0, height: reduced ? 'auto' : 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: reduced ? 'auto' : 0 }}
              transition={{ duration: reduced ? 0 : 0.2, ease: appleEase }}
            >
              <div className="form-grid" style={{ alignItems: 'end', marginBottom: 8 }}>
                <label className="field">
                  <span>按日期筛选未关联日程</span>
                  <DatePicker
                    label="筛选日期"
                    value={filterDate}
                    onChange={setFilterDate}
                  />
                </label>
                {filterDate && (
                  <button type="button" onClick={() => setFilterDate('')}>
                    显示全部日期
                  </button>
                )}
              </div>
              <div className="dash-mini-list">
                {availableExisting.slice(0, 15).map((s) => (
                  <div key={s.id} className="dash-mini-item">
                    <div>
                      <strong>{s.title}</strong>
                      <div className="item-meta">
                        {formatDate(s.date)} {scheduleTime(s)}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={() => void attachExisting(s)}
                    >
                      关联
                    </button>
                  </div>
                ))}
                {!availableExisting.length && (
                  <p className="field-hint">当前筛选条件下没有可关联的独立日程。</p>
                )}
              </div>
            </motion.section>
          )}
        </AnimatePresence>

        {/* Linked Schedule Cards */}
        <div className="task-plan-list">
          {linked.map((plan) => {
            const focusedMin = Math.round((focusBySchedule.get(plan.id) ?? 0) / 60000);
            return (
              <div
                key={plan.id}
                className="task-plan-editor"
                style={
                  plan.tint ? { borderLeft: `3px solid ${plan.tint}` } : undefined
                }
              >
                <div className="task-plan-row-head">
                  <div>
                    <strong>{plan.title}</strong>
                    <div className="item-meta">
                      <span>
                        {formatDate(plan.date)} {scheduleTime(plan)}
                      </span>
                      {plan.place && (
                        <span>
                          <MapPin size={12} /> {plan.place}
                        </span>
                      )}
                      {plan.completed_at && (
                        <span style={{ color: 'var(--done)' }}>
                          <CheckCircle2 size={12} /> 已执行
                        </span>
                      )}
                      {focusedMin > 0 && (
                        <span>
                          <Clock size={12} /> 专注 {formatMinutesLabel(focusedMin)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="button-group">
                    <button
                      type="button"
                      className="icon-button"
                      title="开始专注"
                      onClick={() => {
                        close();
                        launchFocus({
                          scheduleId: plan.id,
                          taskId: plan.task_id,
                          title: plan.title,
                          scheduleDate: plan.date,
                          scheduleEndDate: plan.end_date,
                          scheduleEndTime: plan.end_time,
                        });
                      }}
                    >
                      <Play size={14} />
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      title="解除关联（保留日程）"
                      disabled={busy}
                      onClick={() => void detachSchedule(plan)}
                    >
                      <Unlink size={14} /> 解除关联
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      title="永久删除此日程"
                      disabled={busy}
                      onClick={() => setConfirmDelete(plan)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          {!linked.length && (
            <p className="field-hint">还没有关联日程，可点击上方按钮新建或关联已有日程。</p>
          )}
        </div>

        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
      </div>

      <footer className="modal-footer">
        <button type="button" className="primary" onClick={close}>
          完成
        </button>
      </footer>

      <AnimatePresence>
        {confirmDelete && (
          <Confirm
            title="永久删除日程"
            label="删除日程"
            message={`永久删除日程「${confirmDelete.title}」(${formatDate(confirmDelete.date)} ${scheduleTime(confirmDelete)})？任务本身会被保留。如只想断开连接，请点击「解除关联」。`}
            close={() => setConfirmDelete(null)}
            action={async () => {
              await remove('schedules', confirmDelete.id);
              notify('已删除日程');
            }}
          />
        )}
      </AnimatePresence>
    </Modal>
  );
}
