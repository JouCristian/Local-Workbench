import { useState, type FormEvent } from 'react';
import { Trash2, RotateCcw, Scissors, PlusCircle } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import type { FocusRecord } from '../data/v2';
import { localDate } from '../domain/dates';
import {
  computeFocusVersion,
  createManualFocusRecord,
  focusOverlaps,
  formatHHmm,
  parseLocalDateTime,
  resizeFocusRecord,
  restoreAllPauses,
  truncateFocusRecord,
} from '../domain/v2-focus';
import { formatMinutesLabel } from '../domain/v2-planning';
import { useStore, errorMessage } from '../state';
import { useV2 } from '../v2-state';
import { Modal, Confirm } from './Modal';
import { DatePicker, Select, TimePicker } from './Controls';

export function FocusEditorModal({
  record,
  plannedEndMs,
  isSettlement = false,
  defaultDay,
  close,
}: {
  record: FocusRecord | null; // null = manual new entry
  plannedEndMs?: number | null;
  isSettlement?: boolean;
  defaultDay?: string;
  close: () => void;
}) {
  const { data, notify } = useStore();
  const { focusRecords, saveFocus, deleteFocus } = useV2();

  const initial: FocusRecord =
    record ??
    (() => {
      const day = defaultDay ?? localDate();
      const now = new Date();
      const endHH =
        day === localDate(now)
          ? `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
          : '20:00';
      const endMs = parseLocalDateTime(day, endHH);
      const startMs = Math.max(parseLocalDateTime(day, '00:00'), endMs - 30 * 60000);
      return createManualFocusRecord(day, formatHHmm(startMs), endHH, day);
    })();

  const [working, setWorking] = useState<FocusRecord>(initial);
  const [startDay, setStartDay] = useState(() => localDate(new Date(initial.started)));
  const [endDay, setEndDay] = useState(() => localDate(new Date(initial.ended)));
  const [startTime, setStartTime] = useState(() => formatHHmm(initial.started));
  const [endTime, setEndTime] = useState(() => formatHHmm(initial.ended));
  const [title, setTitle] = useState(initial.title || initial.scheduleTitle || '自由专注');
  const [scheduleId, setScheduleId] = useState(initial.scheduleId || '');
  const [taskId, setTaskId] = useState(initial.taskId || '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const spanMinutes = Math.max(0, Math.round((working.ended - working.started) / 60000));
  const effectiveMinutes = Math.max(0, Math.round(working.duration / 60000));
  const pausedMinutes = Math.max(0, Math.round((working.pausedMs ?? Math.max(0, working.ended - working.started - working.duration)) / 60000));

  function applyTimeEdit(nextStartDay: string, nextStart: string, nextEndDay: string, nextEnd: string) {
    setError('');
    setStartDay(nextStartDay);
    setStartTime(nextStart);
    setEndDay(nextEndDay);
    setEndTime(nextEnd);
    try {
      const s = parseLocalDateTime(nextStartDay, nextStart);
      const e = parseLocalDateTime(nextEndDay, nextEnd);
      // Preserves internal pause segments! (e.g., 114m span with 61m pause remains 53m effective!)
      const resized = resizeFocusRecord(working, s, e);
      setWorking(resized);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function handleRestoreAllPauses() {
    setError('');
    try {
      const next = restoreAllPauses(working);
      setWorking(next);
      notify('已将全部暂停时长补回为有效专注');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function handleTruncatePlanned() {
    if (!plannedEndMs) return;
    setError('');
    try {
      const next = truncateFocusRecord(working, plannedEndMs);
      setWorking(next);
      setEndDay(localDate(new Date(next.ended)));
      setEndTime(formatHHmm(next.ended));
      notify('已按计划结束时间截断');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const s = parseLocalDateTime(startDay, startTime);
      const en = parseLocalDateTime(endDay, endTime);
      let finalRec =
        s === working.started && en === working.ended
          ? working
          : resizeFocusRecord(working, s, en);

      const linkedSched = data.schedules.find((x) => x.id === scheduleId);
      const resolvedTaskId = taskId || linkedSched?.task_id || null;
      const linkedTask = data.tasks.find((x) => x.id === resolvedTaskId);

      finalRec = {
        ...finalRec,
        title: title.trim() || linkedSched?.title || linkedTask?.title || '自由专注',
        scheduleId,
        scheduleTitle: linkedSched?.title ?? finalRec.scheduleTitle,
        taskId: resolvedTaskId,
        projectId: linkedTask?.project_id ?? finalRec.projectId ?? null,
      };

      const conflict = focusRecords.find((other) => focusOverlaps(finalRec, other));
      if (conflict) {
        throw new Error(
          `与已有专注「${conflict.title || conflict.scheduleTitle || '自由专注'}」时间重叠，请调整起止时间`,
        );
      }

      const prevVersion = record?.version ?? null;
      finalRec.version = await computeFocusVersion(finalRec);
      await saveFocus(finalRec, prevVersion);
      notify(isSettlement ? '本次专注已结算保存' : record ? '专注记录已更新' : '已补录专注记录');
      close();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={isSettlement ? '结算本次专注' : record ? '编辑专注记录' : '手动补录专注'}
      close={close}
      busy={saving}
    >
      <form className="modal-form" noValidate onSubmit={(e) => void submit(e)}>
        <div className="editor-body modal-scroll">
          {/* Accurate duration breakdown banner — preserves pause exclusions! */}
          <div className="dash-v2-card" style={{ marginBottom: 12, background: 'var(--canvas)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <span className="item-meta">有效专注时长</span>
              <strong className="tabular-nums" style={{ fontSize: '1.35rem', color: 'var(--primary)' }}>
                {formatMinutesLabel(effectiveMinutes)}
              </strong>
            </div>
            <div className="item-meta tabular-nums">
              <span>起止跨度 {formatMinutesLabel(spanMinutes)}</span>
              {pausedMinutes > 0 && <span>· 中途暂停 {formatMinutesLabel(pausedMinutes)}（已自动排除）</span>}
              {working.segments && working.segments.length > 1 && (
                <span>· {working.segments.length} 段有效专注</span>
              )}
            </div>
            {pausedMinutes > 0 && (
              <div className="button-group" style={{ marginTop: 4 }}>
                <button type="button" onClick={handleRestoreAllPauses}>
                  <PlusCircle size={14} /> 补回全部暂停（转为 {formatMinutesLabel(spanMinutes)}）
                </button>
              </div>
            )}
            {plannedEndMs && working.ended > plannedEndMs && (
              <div className="button-group" style={{ marginTop: 4 }}>
                <button type="button" onClick={handleTruncatePlanned}>
                  <Scissors size={14} /> 按计划结束时间截断（{formatHHmm(plannedEndMs)}）
                </button>
              </div>
            )}
          </div>

          <label className="field">
            <span>专注标题</span>
            <input
              aria-label="专注标题"
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>

          <div className="form-grid">
            <label className="field">
              <span>开始日期</span>
              <DatePicker
                label="开始日期"
                value={startDay}
                clearable={false}
                onChange={(d) => applyTimeEdit(d, startTime, endDay, endTime)}
              />
            </label>
            <label className="field">
              <span>开始时间</span>
              <TimePicker
                label="开始时间"
                value={startTime}
                required
                onChange={(t) => applyTimeEdit(startDay, t, endDay, endTime)}
              />
            </label>
          </div>

          <div className="form-grid">
            <label className="field">
              <span>结束日期（支持跨日）</span>
              <DatePicker
                label="结束日期"
                value={endDay}
                clearable={false}
                onChange={(d) => applyTimeEdit(startDay, startTime, d, endTime)}
              />
            </label>
            <label className="field">
              <span>结束时间</span>
              <TimePicker
                label="结束时间"
                value={endTime}
                required
                onChange={(t) => applyTimeEdit(startDay, startTime, endDay, t)}
              />
            </label>
          </div>

          <div className="form-grid">
            <label className="field">
              <span>关联日程（可选）</span>
              <Select
                label="关联日程"
                value={scheduleId}
                onChange={(val) => {
                  setScheduleId(val);
                  const found = data.schedules.find((s) => s.id === val);
                  if (found && (!title || title === '自由专注')) setTitle(found.title);
                  if (found?.task_id) setTaskId(found.task_id);
                }}
                options={[
                  { value: '', label: '不关联日程（自由专注）' },
                  ...data.schedules
                    .filter((s) => !s.reminder)
                    .slice(0, 60)
                    .map((s) => ({ value: s.id, label: `${s.date} · ${s.title}` })),
                ]}
              />
            </label>
            <label className="field">
              <span>关联任务（可选）</span>
              <Select
                label="关联任务"
                value={taskId}
                onChange={setTaskId}
                options={[
                  { value: '', label: '不关联任务' },
                  ...data.tasks
                    .filter((t) => !t.archived_at)
                    .slice(0, 60)
                    .map((t) => ({ value: t.id, label: t.title })),
                ]}
              />
            </label>
          </div>

          {record?.original && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                const restored = { ...working, ...record.original };
                setWorking(restored);
                setStartDay(localDate(new Date(restored.started)));
                setEndDay(localDate(new Date(restored.ended)));
                setStartTime(formatHHmm(restored.started));
                setEndTime(formatHHmm(restored.ended));
              }}
            >
              <RotateCcw size={13} /> 恢复原始计时分段
            </button>
          )}

          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
        </div>

        <footer className="modal-footer">
          {record && !isSettlement && (
            <button
              type="button"
              className="text-danger delete-control"
              disabled={saving}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={15} /> 删除记录
            </button>
          )}
          <button type="button" disabled={saving} onClick={close}>
            {isSettlement ? '暂不保存' : '取消'}
          </button>
          <button type="submit" className="primary" disabled={saving}>
            {saving ? '保存中…' : isSettlement ? '确认结算并保存' : '保存记录'}
          </button>
        </footer>
      </form>

      <AnimatePresence>
        {confirmDelete && record && (
          <Confirm
            title="删除专注记录"
            label="删除记录"
            message={`永久删除「${record.title || record.scheduleTitle || '自由专注'}」(${formatMinutesLabel(Math.round(record.duration / 60000))})？统计数据将同步更新。`}
            close={() => setConfirmDelete(false)}
            action={async () => {
              await deleteFocus(record, record.version ?? null);
              notify('已删除专注记录');
              close();
            }}
          />
        )}
      </AnimatePresence>
    </Modal>
  );
}
