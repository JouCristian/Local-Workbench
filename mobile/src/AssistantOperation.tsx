import {PointOption,pointHelp} from './PointOptions'
import { useReminders } from './Reminders';
import {rangeText} from './assistant-plan';
import {AlertChoices,RuleReveal} from './Planning';
import { useMemo, useState } from 'react';
import { ArrowRight, ChevronRight, ClipboardList } from 'lucide-react';
import { actionNames, changedFields, fieldNames, tableNames } from '../../src/domain/agent';
import { periodLabels, priorityLabels, statusLabels, type Data } from '../../src/domain/model';
import { MobileSheet } from './MobileSheet';
import { FogSelect } from './EditorControls';
import { NativeScheduleInput } from './ScheduleEditor';
import { FogSwap } from './FogSwap';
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
        {(operation.items.length>1||operation.items[0]?.after?.end_date)&&operation.items.slice(0,5).map(i=>{
          const row=i.after
          if(!row)return null
          const when=i.table==='schedules'?rangeText(row):i.table==='tasks'&&row.due_time?'截止 '+row.due_time:''
          return when?<span key={i.id} className="ai-plan-row"><span>{row.reminder?'提醒 · ':''}{row.title}</span><time>{(i.table==='schedules'?row.date:row.due_date)?.slice(5)} {when}</time></span>:null
        })}
        <small>
          <FogSwap view={operation.state} inline compact>
            {labels[operation.state]} · {operation.items.length} 项记录
          </FogSwap>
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
  onCancel: () => Promise<void>;
}) {
  const { defaults } = useReminders();
  const [edits, setEdits] = useState<OperationAction[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cancelArmed, armCancel] = useState(false);
  const [cancelReady, setCancelReady] = useState(false);
  const feedback = useSaveFeedback(true);
  const cancelFeedback = useSaveFeedback(true);
  const destructive = operation.items.some(({ action }) => action === 'delete');
  const primary = destructive ? '确认删除' : '确认并保存';
  const locked = busy || Boolean(feedback.phase) || Boolean(cancelFeedback.phase);
  const activeDraft = ['pending', 'paused', 'conflict'].includes(operation.state);
  const editingAllowed = operation.actions.some(
    ({ action }) => action === 'create' || action === 'update',
  );
  const hasSave =
    operation.state === 'pending' || operation.state === 'applied' || Boolean(feedback.phase);
  const hasEdit = editingAllowed || operation.state === 'conflict';
  const cancelShown = cancelArmed || operation.state === 'cancelled';
  const layout = cancelShown
    ? 'cancel'
    : feedback.phase || operation.state === 'applied'
      ? 'save'
      : 'rest';
  const titles = useMemo(() => {
    const result = new Map<string, string>();
    if (data)
      for (const rows of Object.values(data)) for (const row of rows) result.set(row.id, row.title);
    for (const row of operation.items) result.set(row.id, (row.after ?? row.before)?.title ?? '');
    return result;
  }, [data, operation.items]);
  const showCancelSave = cancelArmed && activeDraft && !cancelFeedback.phase;
  function value(field: string, text: string | null | undefined) {
    if(field==='urgency'&&text==='urgent')return '紧急';
    if(field==='repeat_stop')return !text?'默认':text==='done'?'直到完成':text.includes(':')?'至 '+text:'追加 '+text+' 次'
    if(field==='reminder')return !text?'普通日程':text==='once'?'准时提醒':'每 '+text+' 分钟'
    if(field==='alerts')return text==null?'跟随默认':text?text.split(',').map(x=>x==='-1'?'结束未完成':x==='0'?'开始时':'提前 '+x+' 分钟').join('、'):'不提醒';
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
  const previewNote = (!edits && error) || operation.note;
  return (
    <>
      <MobileSheet
        title={operation.title}
        subtitle={labels[operation.state]}
        kind="assistant-operation"
        swipeToClose
        onDismiss={onClose}
        dismissDisabled={locked}
      >
        <ul className="assistant-operation-items">
          {operation.items.map((item) => (
            <li key={`${item.table}:${item.id}`}>
              <strong>
                {item.affected ? '关联影响 · ' : ''}
                {actionNames[item.action]}
                {(item.after??item.before)?.reminder?'提醒事项':tableNames[item.table]} · {(item.after ?? item.before)?.title}
              </strong>
              <dl>
                {(item.table==='schedules'&&item.before?.end_date&&item.after&&!item.after.end_date?[...changedFields(item),'end_date']:changedFields(item)).map((field) => (
                  <div key={field}>
                    <dt>{fieldNames[field]}</dt>
                    <dd>
                      {item.before && <span>{value(field, item.before[field])}</span>}
                      {item.before && item.after && <ArrowRight aria-label="改为" />}
                      {item.after && <span>{field==='end_date'&&!item.after[field]?'当天':value(field, item.after[field])}</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
        <div className="assistant-operation-footer">
          <RuleReveal open={Boolean(previewNote)}>
            <p className="assistant-sheet-note" role="status">{previewNote}</p>
          </RuleReveal>
          <div className="assistant-operation-controls">
            {(operation.state === 'uncertain' || operation.state === 'submitting') &&
              !feedback.phase ? (
              <button type="button" disabled={busy} onClick={() => void perform(onVerify)}>
                核对保存状态
              </button>
            ) : (
              <div
                className="assistant-operation-action-row"
                data-layout={layout}
                data-has-save={hasSave}
                data-has-edit={hasEdit}
              >
                <div className="assistant-operation-slot" inert={layout === 'cancel' || !hasSave}>
                  <button
                    type="button"
                    className="me-avatar-action"
                    data-fog-feedback=""
                    data-feedback={feedback.phase ?? undefined}
                    data-destructive={destructive || undefined}
                    disabled={locked || operation.state !== 'pending'}
                    aria-label={operation.state === 'applied' && !feedback.phase ? '已完成' : undefined}
                    onClick={() => void perform(() => feedback.run(onConfirm))}
                  >
                    <SaveFeedbackContent feedback={feedback} fog>
                      {operation.state === 'applied' ? '已完成' : primary}
                    </SaveFeedbackContent>
                  </button>
                </div>
                <div
                  className="assistant-operation-slot"
                  inert={layout !== 'rest' || !activeDraft || !hasEdit}
                >
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      if (operation.state === 'conflict') void perform(() => onChange(operation.actions));
                      else {
                        setError('');
                        setEdits(operation.actions);
                      }
                    }}
                  >
                    {operation.state === 'conflict' ? '重新生成预览' : '编辑草稿'}
                  </button>
                </div>
                <div
                  className="assistant-operation-slot"
                  inert={layout === 'save' || (!activeDraft && operation.state !== 'cancelled')}
                >
                  <button
                    type="button"
                    className="me-avatar-action"
                    data-cancel-action=""
                    data-fog-feedback=""
                    data-destructive={cancelShown || undefined}
                    data-feedback={cancelFeedback.phase ?? undefined}
                    disabled={
                      locked || operation.state === 'cancelled' || (cancelArmed && !cancelReady)
                    }
                    onClick={() => {
                      if (cancelArmed) void perform(() => cancelFeedback.run(onCancel));
                      else {
                        setCancelReady(false);
                        armCancel(true);
                      }
                    }}
                  >
                    <SaveFeedbackContent feedback={cancelFeedback} fog progressLabel="正在取消…">
                      {operation.state === 'cancelled' ? (
                        '已取消'
                      ) : (
                        <FogSwap
                          view={String(cancelArmed)}
                          inline
                          compact
                          onSettled={() => setCancelReady(true)}
                        >
                          {cancelArmed ? '确认删除' : '取消操作'}
                        </FogSwap>
                      )}
                    </SaveFeedbackContent>
                  </button>
                </div>
              </div>
            )}
          </div>
          <RuleReveal open={showCancelSave}>
            <div className="assistant-operation-controls">
              <button type="button" disabled={locked} onClick={() => armCancel(false)}>取消保存</button>
            </div>
          </RuleReveal>
        </div>
      </MobileSheet>
      {edits && (
        <MobileSheet
          title="编辑草稿"
          subtitle={operation.title}
          kind="assistant-operation-editor"
          onDismiss={() => {
            setEdits(null);
            setError('');
          }}
          dismissDisabled={locked}
          swipeToClose
        >
          {(close) => (
            <>
              <div className="assistant-operation-items">
                {edits.map((action, index) => {
                  if (action.action !== 'create' && action.action !== 'update') return null;
                  const row = operation.items.find((item) => item.key === action.key && !item.affected);
                  const point=action.table==='schedules'&&!!(action.fields?.reminder??row?.after?.reminder)
                  const editable = point?['title','date','start_time','task_id','alerts','reminder','repeat_stop','notes']:businessFields[action.table].filter(
                    (field) => !field.endsWith('_id') && field !== 'completed_at' && field!=='reminder'&&field!=='repeat_stop',
                  );
                  return (
                    <fieldset key={action.key} disabled={locked}>
                      <legend>{row?.after?.title ?? tableNames[action.table]}</legend>
                      {editable.map((field) => {
                        const content = Object.hasOwn(action.fields ?? {}, field)
                          ? action.fields?.[field]
                          : row?.after?.[field];
                        const set = (text: string|null) =>
                          setEdits(
                            (current) =>
                              current?.map((entry, i) =>
                                i === index
                                  ? {
                                      ...entry,
                                      fields: {
                                        ...entry.fields,
                                        ...(field==='urgency'&&text==='urgent'?{priority:'high'}:field==='priority'&&text!=='high'?{urgency:null}:{}),
                                        [field]:
                                          field==='alerts'?text:text || (['notes','title','address','place'].includes(field) ? '' : null),
                                      },
                                      ...(field === 'due_date' ? { shift_due_days: undefined } : {}),
                                    }
                                  : entry,
                              ) ?? null,
                          );
                        if(field==='repeat_stop'){
                          if((action.fields?.reminder??row?.after?.reminder)==='once')return null
                          const timed=content?.includes(':')
                          return <div key={field} className="assistant-op-field"><span className="assistant-op-label">停止条件</span>
                            <FogSelect aria-label="停止条件" value={timed?'time':content??'3'} onChange={e=>set(e.target.value==='time'?'23:59':e.target.value)}>
                            {['1','3','5'].map(n=><option value={n} key={n}>追加 {n} 次</option>)}<option value="time">指定时间</option><option value="done">直到完成</option></FogSelect>
                            {timed&&<NativeScheduleInput aria-label="当天停止" type="time" value={content??''} onChange={e=>set(e.target.value)}/>}</div>
                        }
                        if(point&&(field==='alerts'||field==='reminder')) {
                          const lead=field==='alerts'
                          return <div key={field} className="assistant-op-field"><span className="assistant-op-label">{lead?'提前提醒':'持续提醒'}</span>
                            <PointOption kind={field} value={lead?(content?.split(',').find(n=>Number(n)>0)??'0'):(content||'once')} onChange={v=>set(lead&&v!=='0'?v+',0':v)}/>
                          </div>
                        }
                        if(point&&field==='task_id')return <div key={field} className="assistant-op-field"><span className="assistant-op-label">关联任务</span>
                          <FogSelect aria-label="关联任务" value={content??''} onChange={e=>set(e.target.value||null)}>
                          <option value="">无</option>
                          {content&&!data?.tasks.some(t=>t.id===content)&&<option value={content}>{titles.get(row?.after?.task_id??'')??'保留原关联'}</option>}
                          {data?.tasks.map(t=><option value={t.id} key={t.id}>{t.title}</option>)}
                          </FogSelect></div>
                        if (field === 'alerts')
                          return (
                            <div key={field}>
                              <div className="assistant-op-toggle">
                                <span>自定义提醒</span>
                                <button
                                  type="button"
                                  role="checkbox"
                                  aria-label="自定义提醒"
                                  aria-checked={content != null}
                                  className="rule-check"
                                  onClick={() => set(content == null ? defaults : null)}
                                >
                                  ✓
                                </button>
                              </div>
                              <RuleReveal open={content != null}>
                                <AlertChoices
                                  value={content ?? ''}
                                  set={set}
                                  exact={(action.fields?.period ?? row?.after?.period) === 'exact'}
                                />
                              </RuleReveal>
                            </div>
                          );
                        const options =

                          field === 'urgency'
                            ? { '': '常规', urgent: '紧急' }
                            : field === 'status'
                              ? statusLabels
                              : field === 'priority'
                                ? priorityLabels
                                : field === 'period'
                                  ? periodLabels
                                  : field === 'kind'
                                    ? { event: '重要事件', rest: '休息日' }
                                    : null;
                        const label=point&&field==="start_time"?"提醒时间":fieldNames[field];
                        const nativeType = field.endsWith('date') ? 'date' : field.endsWith('time') ? 'time' : null;
                        return (
                          <div className="assistant-op-field" key={field}>
                            <span className="assistant-op-label">{label}</span>
                            {options ? (
                              <FogSelect
                                aria-label={label}
                                value={content ?? ''}
                                onChange={(event) => set(event.target.value)}
                              >
                                {Object.entries(options).map(([id, label]) => (
                                  <option key={id} value={id}>
                                    {label}
                                  </option>
                                ))}
                              </FogSelect>
                            ) : field === 'notes' ? (
                              <textarea
                                aria-label={label}
                                value={content ?? ''}
                                maxLength={20000}
                                onChange={(event) => set(event.target.value)}
                              />
                            ) : nativeType ? (
                              <NativeScheduleInput
                                aria-label={label}
                                type={nativeType}
                                value={content ?? ''}
                                onChange={(event) =>
                                  set(field === 'end_date' && !event.target.value ? null : event.target.value)
                                }
                              />
                            ) : (
                              <input
                                aria-label={label}
                                value={content ?? ''}
                                onChange={(event) => set(event.target.value)}
                              />
                            )}
                          </div>
                        );
                      })}
                    {point&&<small>{pointHelp}</small>}</fieldset>
                  );
                })}
              </div>
              {error && <p className="assistant-sheet-note" role="status">{error}</p>}
              <div className="assistant-operation-controls">
                <button type="button" disabled={locked} onClick={() => close()}>返回预览</button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() =>
                    void perform(async () => {
                      await onChange(edits);
                      close();
                    })
                  }
                >
                  更新预览
                </button>
              </div>
            </>
          )}
        </MobileSheet>
      )}
    </>
  );
}
