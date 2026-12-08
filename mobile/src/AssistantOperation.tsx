import { useState } from 'react';
import { ArrowRight, ChevronRight, ClipboardList } from 'lucide-react';
import { actionNames, changedFields, fieldNames, tableNames } from '../../src/domain/agent';
import { periodLabels, priorityLabels, statusLabels, type Data } from '../../src/domain/model';
import { MobileSheet } from './MobileSheet';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';
import { businessFields, type MobileOperation, type OperationAction } from './assistant-operations';

const labels: Record<MobileOperation['state'], string> = {
  pending: '待确认',
  paused: '已暂停',
  applied: '已保存',
  cancelled: '已取消',
  submitting: '待核对',
  uncertain: '待核对',
  conflict: '需要重新核对',
};
const valueLabels: Record<string, string> = {
  ...periodLabels,
  ...priorityLabels,
  ...statusLabels,
  event: '重要事件',
  rest: '休息日',
};

export function AssistantOperationCard({
  operation,
  onOpen,
}: {
  operation: MobileOperation;
  onOpen: () => void;
}) {
  return (
    <button type="button" className="assistant-operation-card" onClick={onOpen}>
      <ClipboardList aria-hidden="true" />
      <span>
        <strong>{operation.title}</strong>
        <small>
          {labels[operation.state]} · {operation.items.length} 项记录
        </small>
      </span>
      <ChevronRight aria-hidden="true" />
    </button>
  );
}

export function AssistantOperationDetails({
  operation,
  data,
  onClose,
  onConfirm,
  onVerify,
  onChange,
  onCancel,
}: {
  operation: MobileOperation;
  data?: Data;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  onVerify: () => Promise<void>;
  onChange: (actions: OperationAction[]) => Promise<void>;
  onCancel: () => void;
}) {
  const [edits, setEdits] = useState<OperationAction[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const feedback = useSaveFeedback();
  const destructive = operation.items.some(({ action }) => action === 'delete');
  const primary = destructive ? '确认删除' : '确认并保存';
  const locked = busy || Boolean(feedback.phase);
  const titles = new Map<string, string>();
  if (data)
    for (const rows of Object.values(data)) for (const row of rows) titles.set(row.id, row.title);
  for (const row of operation.items) titles.set(row.id, (row.after ?? row.before)?.title ?? '');
  function value(field: string, text: string | null | undefined) {
    if (!text) return '未设置';
    if (field === 'archived_at') return '已归档';
    if (field === 'completed_at') return '已执行';
    if (field === 'project_id' || field === 'stage_id' || field === 'task_id')
      return titles.get(text) || '已关联';
    return ['period', 'priority', 'status', 'kind'].includes(field)
      ? (valueLabels[text] ?? text)
      : text;
  }
  async function perform(action: () => Promise<void>) {
    if (locked) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '暂时无法完成操作。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <MobileSheet
      title={operation.title}
      subtitle={labels[operation.state]}
      swipeToClose
      onDismiss={onClose}
      dismissDisabled={locked}
    >
      {edits ? (
        <div className="assistant-operation-items">
          {edits.map((action, index) => {
            if (action.action !== 'create' && action.action !== 'update') return null;
            const row = operation.items.find((item) => item.key === action.key && !item.affected);
            const editable = businessFields[action.table].filter(
              (field) => !field.endsWith('_id') && field !== 'completed_at',
            );
            return (
              <fieldset key={action.key} disabled={locked}>
                <legend>{row?.after?.title ?? tableNames[action.table]}</legend>
                {editable.map((field) => {
                  const content = Object.hasOwn(action.fields ?? {}, field)
                    ? action.fields?.[field]
                    : row?.after?.[field];
                  const set = (text: string) =>
                    setEdits(
                      (current) =>
                        current?.map((entry, i) =>
                          i === index
                            ? {
                                ...entry,
                                fields: {
                                  ...entry.fields,
                                  [field]:
                                    text || (field === 'notes' || field === 'title' ? '' : null),
                                },
                                ...(field === 'due_date' ? { shift_due_days: undefined } : {}),
                              }
                            : entry,
                        ) ?? null,
                    );
                  const options =
                    field === 'status'
                      ? statusLabels
                      : field === 'priority'
                        ? priorityLabels
                        : field === 'period'
                          ? periodLabels
                          : field === 'kind'
                            ? { event: '重要事件', rest: '休息日' }
                            : null;
                  return (
                    <label key={field}>
                      {fieldNames[field]}
                      {options ? (
                        <select value={content ?? ''} onChange={(event) => set(event.target.value)}>
                          {Object.entries(options).map(([id, label]) => (
                            <option key={id} value={id}>
                              {label}
                            </option>
                          ))}
                        </select>
                      ) : field === 'notes' ? (
                        <textarea
                          value={content ?? ''}
                          maxLength={20000}
                          onChange={(event) => set(event.target.value)}
                        />
                      ) : (
                        <input
                          type={
                            field.endsWith('date')
                              ? 'date'
                              : field.endsWith('time')
                                ? 'time'
                                : 'text'
                          }
                          value={content ?? ''}
                          onChange={(event) => set(event.target.value)}
                        />
                      )}
                    </label>
                  );
                })}
              </fieldset>
            );
          })}
        </div>
      ) : (
        <ul className="assistant-operation-items">
          {operation.items.map((item) => (
            <li key={`${item.table}:${item.id}`}>
              <strong>
                {item.affected ? '关联影响 · ' : ''}
                {actionNames[item.action]}
                {tableNames[item.table]} · {(item.after ?? item.before)?.title}
              </strong>
              <dl>
                {changedFields(item).map((field) => (
                  <div key={field}>
                    <dt>{fieldNames[field]}</dt>
                    <dd>
                      {item.before && <span>{value(field, item.before[field])}</span>}
                      {item.before && item.after && <ArrowRight aria-label="改为" />}
                      {item.after && <span>{value(field, item.after[field])}</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
      {(operation.note || error) && (
        <p className="assistant-sheet-note" role="status">
          {error || operation.note}
        </p>
      )}
      <div className="assistant-operation-controls">
        {edits ? (
          <>
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                setEdits(null);
                setError('');
              }}
            >
              返回预览
            </button>
            <button
              type="button"
              disabled={locked}
              onClick={() =>
                void perform(async () => {
                  await onChange(edits);
                  setEdits(null);
                })
              }
            >
              更新预览
            </button>
          </>
        ) : (
          <>
            {(operation.state === 'pending' ||
              (feedback.phase &&
                (operation.state === 'submitting' || operation.state === 'applied'))) && (
              <button
                type="button"
                className="me-avatar-action"
                data-feedback={feedback.phase ?? undefined}
                data-destructive={destructive || undefined}
                disabled={locked}
                onClick={() => void perform(() => feedback.run(onConfirm))}
              >
                <SaveFeedbackContent feedback={feedback}>
                  {operation.state === 'applied' ? '已保存' : primary}
                </SaveFeedbackContent>
              </button>
            )}
            {(operation.state === 'submitting' || operation.state === 'uncertain') && !busy && (
              <button type="button" onClick={() => void perform(onVerify)}>
                核对保存状态
              </button>
            )}
            {['pending', 'paused', 'conflict'].includes(operation.state) && !locked && (
              <>
                {operation.actions.some(
                  ({ action }) => action === 'create' || action === 'update',
                ) && (
                  <button type="button" onClick={() => setEdits(operation.actions)}>
                    编辑草稿
                  </button>
                )}
                {operation.state === 'conflict' && (
                  <button
                    type="button"
                    onClick={() => void perform(() => onChange(operation.actions))}
                  >
                    重新生成预览
                  </button>
                )}
                <button type="button" onClick={onCancel}>
                  取消操作
                </button>
              </>
            )}
          </>
        )}
      </div>
    </MobileSheet>
  );
}
