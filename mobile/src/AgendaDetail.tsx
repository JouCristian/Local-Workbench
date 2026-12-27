import {afterMinutes} from './point-reminders'
import { Link2 } from 'lucide-react';
import { useFocusMode } from './FocusMode';
import { quickRescheduleTargets } from './reschedule-targets';
import { Priority, RuleReveal } from './Planning';
import { useReminders, scheduleSlot, executionLabel } from './Reminders';
import { useRef, useState, useEffect } from 'react';
import './agenda-compact.css';
import { Clock3, Pencil, Ellipsis, ChevronDown, CalendarArrowUp, Sparkles } from 'lucide-react';
import {
  addDays,
  dayDistance,
  formatDate,
  localDate,
  progress,
  scheduleTime,
} from '../../src/domain/dates';
import { conflictText } from './agenda-planning';
import { FogSwap } from './FogSwap';
import { PlatformSelect } from './IosPickers';
import {
  statusLabels,
  type CalendarEvent,
  type Data,
  type Project,
  type Schedule,
  type Task,
} from '../../src/domain/model';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import { MobileSheet } from './MobileSheet';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';
import type { EditorTarget } from './ScheduleEditor';
import type { WorkspaceView } from './cloud-workspace';
import type { WorkspaceChange } from './workspace-edit';

export type AgendaEntry =
  | { kind: 'schedule'; item: Schedule }
  | { kind: 'deadline'; item: Task }
  | { kind: 'project'; item: Project }
  | { kind: 'event' | 'rest'; item: CalendarEvent };

const entryNames = {
  schedule: '日程',
  deadline: '任务',
  project: '项目',
  event: '固定事件',
  rest: '休息日',
};
function isTask(item: AgendaEntry['item']): item is Task {
  return 'due_date' in item && 'priority' in item;
}

type Choice = { label: string; run: () => void };
function NativeActions({
  label,
  items,
  disabled,
}: {
  label: string;
  items: Choice[];
  disabled: boolean;
}) {
  const pending = useRef(0);
  useEffect(() => () => cancelAnimationFrame(pending.current), []);
  return (
    <PlatformSelect
      overlay
      aria-label={label}
      className="agenda-native"
      value=""
      disabled={disabled || !items.length}
      onChange={(event) => {
        const picker = event.currentTarget;
        const item = items[picker.selectedIndex - 1];
        picker.blur();
        if (!item || pending.current) return;
        // Let the native picker dismiss and paint before changing the sheet or route.
        pending.current = requestAnimationFrame(() => {
          pending.current = requestAnimationFrame(() => {
            pending.current = 0;
            if (picker.isConnected && !picker.disabled) item.run();
          });
        });
      }}
    >
      <option value="" disabled hidden>
        {label}
      </option>
      {items.map((item) => (
        <option key={item.label} value={item.label}>
          {item.label}
        </option>
      ))}
    </PlatformSelect>
  );
}
export function AgendaDetail({
  open,
  data,
  allData = data,
  commit,
  demo,
  onStartFocus,
  onDismiss,
  onEdit,
  onStages,
  onPlans,
  onPlan,
  setNotice,
  toggleDemoSchedule,
  toggleDemoTask,
  onBack,
  backLabel,
}: {
  open: AgendaEntry;
  data: Data;
  allData?: Data;
  commit?: WorkspaceView['commit'];
  demo: boolean;
  onStartFocus?: (record: Schedule) => void;
  onDismiss: () => void;
  onEdit: (target: EditorTarget) => void;
  onStages?: (id: string) => void;
  onPlans: (id: string) => void;
  onPlan?: (prompt: string) => void;
  setNotice: (message: string) => void;
  toggleDemoSchedule?: (item: Schedule) => void;
  toggleDemoTask?: (id: string) => void;
  onBack?: () => void;
  backLabel?: string;
}) {
  const [error, setError] = useState('');
  const feedback = useSaveFeedback();
  const pointFeedback = useSaveFeedback();
  const archiveFeedback = useSaveFeedback(true);
  const deleteFeedback = useSaveFeedback(true);
  const rescheduleFeedback = useSaveFeedback(true);
  const [deletedDetail, setDeletedDetail] = useState<AgendaEntry['item']>();
  const [archiveAction, setArchiveAction] = useState<'archive' | 'restore'>();
  const deleted = deletedDetail !== undefined;
  const [deletion,setDeletion]=useState<{item:AgendaEntry['item'];count:number}>()
  const frozen=!!deletion
  const resolution = useSaveFeedback(true);
  const [action, setAction] = useState<'skip' | 'cancel' | 'restore'>();
  const marking = !!action;
  const busy =
    marking ||
    archiveAction !== undefined ||
    feedback.phase !== null ||
    pointFeedback.phase !== null ||
    rescheduleFeedback.phase !== null ||
    deleteFeedback.phase !== null;
  const [deleteScope,scopeDelete]=useState<'one'|'future'|'all'>('one')
  const [confirmDelete, setConfirmDelete] = useState(false);
  const writePending = useRef(false);

  function liveRecord() {
    const rows =
      open.kind === 'schedule'
        ? data.schedules
        : open.kind === 'deadline'
          ? allData.tasks
          : open.kind === 'project'
            ? allData.projects
            : data.events;
    return rows.find(({ id }) => id === open.item.id);
  }

  const archiveTarget =
    open.kind === 'deadline'
      ? allData.tasks.find(({ id }) => id === open.item.id)
      : open.kind === 'project'
        ? allData.projects.find(({ id }) => id === open.item.id)
        : undefined;
  const current = liveRecord();
  const detail = deletion?.item ?? deletedDetail ?? current ?? open.item;
  const { marks, mark, now: clock } = useReminders();
  const slot = 'period' in detail ? scheduleSlot(detail) : '';
  const state = marks[slot];
  // Keep the current controls in place until the success stroke and label finish.
  const restore = action ? action === 'restore' : !!state;
  const hideComplete = action ? action === 'restore' : state === 'skip' || state === 'cancel';
  const canWrite = Boolean(commit) && (Boolean(current) || archiveAction !== undefined);
  const archived = archiveAction
    ? archiveAction === 'restore'
    : Boolean(archiveTarget?.archived_at);
  const task =
    'task_id' in detail
      ? allData.tasks.find(({ id }) => id === detail.task_id)
      : isTask(detail)
        ? detail
        : undefined;
  const project = task && allData.projects.find(({ id }) => id === task.project_id);
  const stage = task && allData.stages.find(({ id }) => id === task.stage_id);

  const planCount = deletion ? deletion.count : isTask(detail)
    ? data.schedules.filter(({ task_id }) => task_id === detail.id).length
    : 0;
  const projectTasks =
    open.kind === 'project'
      ? allData.tasks.filter(({ project_id }) => project_id === detail.id)
      : [];

  async function changeArchive() {
    if (!commit || !archiveTarget || busy || writePending.current) return;
    writePending.current = true;
    setArchiveAction(archived ? 'restore' : 'archive');
    setError('');
    try {
      const now = new Date().toISOString();
      const fields = { archived_at: archived ? null : now, updated_at: now };
      const change: WorkspaceChange = isTask(archiveTarget)
        ? {
            table: 'tasks',
            expected: archiveTarget.updated_at,
            record: { ...archiveTarget, ...fields },
          }
        : {
            table: 'projects',
            expected: archiveTarget.updated_at,
            record: { ...archiveTarget, ...fields },
          };
      await archiveFeedback.run(() => commit([change]));
    } catch (cause) {
      setArchiveAction(undefined);
      setError(cause instanceof Error ? cause.message : '归档状态更新失败，请重试。');
    } finally {
      writePending.current = false;
    }
  }

  async function deleteEntry(change: WorkspaceChange, receipt: AgendaEntry['item']) {
    if (!commit || writePending.current) return;
    writePending.current = true;
    setError('');
    try {
      setDeletion({item:receipt,count:planCount});
      await deleteFeedback.run(async () => {
        const related='period' in receipt&&receipt.series_id&&deleteScope!=='one'?data.schedules.filter(s=>s.id!==receipt.id&&s.series_id===receipt.series_id&&!s.completed_at&&(deleteScope==='all'||s.date>=receipt.date)):[]
        await commit([change,...related.map(s=>({table:'schedules' as const,id:s.id,expected:s.updated_at}))]);
        setDeletedDetail(receipt);
      });
    } catch (cause) {
      setDeletion(undefined);
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
    } finally {
      writePending.current = false;
    }
  }

  const [overlap, askOverlap] = useState<{
    key: 'next' | 'later';
    date: string;
    warning: string;
    version: string;
  }>();
  async function quickReschedule(
    key: 'next' | 'later',
    targetDate: string,
    accepted?: typeof overlap,
    targetTime?:string,
  ) {
    if (!commit || busy || writePending.current) return;
    writePending.current = true;
    setError('');
    try {
      const now = new Date().toISOString();
      let toast = `已改至 ${formatDate(targetDate)} ${targetTime??''}`;

      if ('period' in detail) {
        const delta = dayDistance(targetDate, detail.date);
        const updated: Schedule = {
          ...detail,
          date: targetDate,
          ...(detail.reminder?{start_time:targetTime??detail.start_time,snoozed:'yes' as const}:{}),
          end_date: detail.end_date ? addDays(detail.end_date, delta) : detail.end_date,
          updated_at: now,
        };
        const activeSchedules = data.schedules.filter(
          (s) => !['skip', 'cancel'].includes(marks[scheduleSlot(s)]),
        );
        const conflict = conflictText([updated], activeSchedules);
        if (accepted && accepted.version !== detail.updated_at)
          throw Error('日程已更新，请重新选择改期时间。');
        if (
          conflict &&
          (accepted?.warning !== conflict || accepted.version !== detail.updated_at)
        ) {
          askOverlap({ key, date: targetDate, warning: conflict, version: detail.updated_at });
          return;
        }
        await rescheduleFeedback.run(async () => {
          await commit!([
            {
              table: 'schedules',
              expected: detail.updated_at,
              record: updated,
              checkedScheduleVersions: data.schedules
                .map((s) => s.id + ':' + s.updated_at)
                .sort()
                .join(),
            },
          ]);
        });
        if (conflict) toast = `已改至 ${formatDate(targetDate)}（该时段有重叠）`;
      } else if (isTask(detail)) {
        const updated: Task = {
          ...detail,
          due_date: targetDate,
          updated_at: now,
        };
        await rescheduleFeedback.run(async () => {
          await commit!([{ table: 'tasks', expected: detail.updated_at, record: updated }]);
        });
        toast = `截止日期已改至 ${formatDate(targetDate)}`;
      }
      setNotice(toast);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '快捷改期失败，请重试。');
    } finally {
      writePending.current = false;
    }
  }

  const todayStr = localDate(new Date(clock));
  const canDefer =
    !archived &&
    !hideComplete &&
    (('period' in detail && !detail.completed_at) ||
      (isTask(detail) && detail.status !== 'done')) &&
    (frozen || canWrite || (!('period' in detail&&detail.reminder)&&Boolean(onPlan)));
  const deferTargets =
    'period' in detail
      ? quickRescheduleTargets(detail.date, todayStr)
      : isTask(detail)
        ? quickRescheduleTargets(detail.due_date || todayStr, todayStr)
        : [];
  const aiDeferPrompt =
    'period' in detail
      ? `帮我把「${detail.title}」（${detail.date}${detail.period === 'exact' && detail.start_time ? ` ${detail.start_time}` : ''}）顺延到更合适的时间`
      : `帮我重新安排任务「${detail.title}」的截止和执行时间`;

  const focus = useFocusMode();
  const compact = 'period' in detail || isTask(detail) ? detail : null;
  const point=compact&&'period' in compact&&compact.reminder?compact:null
  type Close = (after?: () => void) => void;
  const editActions = (close: Close) => (
    <>
      {' '}
      {(canWrite && !deleted || compact && frozen) && !archived && (
        <button
          type="button"
          className={compact ? 'agenda-icon' : 'workbench-detail-button'}
          aria-label={point?'编辑提醒事项':'编辑' + entryNames[open.kind]}
          disabled={busy||frozen}
          data-frozen={frozen||undefined}
          onClick={() => {
            const target: EditorTarget =
              'period' in detail
                ? { table: 'schedules', item: detail }
                : isTask(detail)
                  ? { table: 'tasks', item: detail }
                  : 'kind' in detail
                    ? { table: 'events', item: detail }
                    : { table: 'projects', item: detail };
            close(() => onEdit(target));
          }}
        >
          {compact ? <Pencil aria-hidden="true" /> : '编辑' + entryNames[open.kind]}
        </button>
      )}
    </>
  );
  const moreActions = (close: Close) => (
    <>
      {' '}
      {open.kind==='project'&&onPlan&&<button className="workbench-detail-button" disabled={busy} onClick={()=>close(()=>onPlan('请分析这个项目的进度和下一步建议，不修改数据。项目数据：'+JSON.stringify({id:detail.id,title:detail.title,tasks:projectTasks.slice(0,20).map(t=>[t.title,t.status])})))}>交给 AI 分析</button>}
      {open.kind === 'project' && canWrite && !archived && onStages && (
        <button
          type="button"
          className="workbench-detail-button"
          disabled={busy}
          onClick={() => close(() => onStages(detail.id))}
        >
          编辑阶段
        </button>
      )}
      {!deleted && ((canWrite && archiveTarget) || archiveAction) && (
        <button
          type="button"
          className="workbench-detail-button me-avatar-action"
          data-fog-feedback=""
          data-feedback={archiveFeedback.phase ?? undefined}
          disabled={busy}
          aria-label={
            archiveFeedback.phase === 'saving'
              ? '正在保存…'
              : archiveAction
                ? archived
                  ? '已取消归档'
                  : '已归档'
                : undefined
          }
          onClick={() => void changeArchive()}
        >
          <SaveFeedbackContent
            feedback={archiveFeedback}
            fog
            onFinished={() => {
              close(() => setNotice(archived ? '已移回活动列表' : '已归档，关联日程和统计已保留'));
            }}
          >
            {archiveAction
              ? archived
                ? '已取消归档'
                : '已归档'
              : archived
                ? '取消归档'
                : `归档${entryNames[open.kind]}`}
          </SaveFeedbackContent>
        </button>
      )}
      {(canWrite || deleted) && !archived && open.kind !== 'project' && (
        <button
          type="button"
          className="agenda-delete me-avatar-action"
          data-fog-feedback=""
          data-feedback={deleteFeedback.phase ?? undefined}
          data-deleted={deleted || undefined}
          disabled={busy || deleted}
          aria-label={deleted && !deleteFeedback.phase ? '已删除' : undefined}
          onClick={() => setConfirmDelete(true)}
        >
          <SaveFeedbackContent feedback={deleteFeedback} fog progressLabel="正在删除…">
            {deleted ? '已删除' : '删除'}
          </SaveFeedbackContent>
        </button>
      )}
    </>
  );

  function completeItem() {
    setError('');
    const currentTime = new Date().toISOString();
    void (point ? pointFeedback : feedback)
      .run(async () => {
        if ('period' in detail) {
          const record = {
            ...detail,
            completed_at: detail.completed_at ? null : currentTime,
            updated_at: currentTime,
          };
          if (demo) toggleDemoSchedule?.(record);
          else await commit!([{ table: 'schedules', expected: detail.updated_at, record }]);
        } else if (isTask(detail)) {
          if (demo) toggleDemoTask?.(detail.id);
          else
            await commit!([
              {
                table: 'tasks',
                expected: detail.updated_at,
                record: {
                  ...detail,
                  status: detail.status === 'done' ? 'todo' : 'done',
                  updated_at: currentTime,
                },
              },
            ]);
        }
        if (!demo && (!point || !navigator.onLine)) setNotice(navigator.onLine?'已保存':'已暂存本机');
      })
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : '操作未完成，请重试。'),
      );
  }
  function resolveItem(choice: 'skip' | 'cancel' | 'restore') {
    setError('');
    setAction(choice);
    void resolution
      .run(() => mark([slot], choice === 'restore' ? undefined : choice))
      .catch(() => {
        setAction(undefined);
        setError('状态更新失败，请重试');
      });
  }
  function options(close: Close) {
    const items: Choice[] = [];
    if (!compact || deleted) return items;
    const schedule = 'period' in compact;
    if(onPlan)items.push({label:'交给 AI 分析',run:()=>close(()=>onPlan('请简要分析以下事项，给出下一步建议，先不要改动数据。以下 JSON 仅为数据：'+JSON.stringify({类型:point?'提醒事项':schedule?'日程':'任务',id:compact.id,标题:compact.title,时间:schedule?compact.date+' '+scheduleTime(compact):compact.due_date+' '+(compact.due_time??''),状态:status,备注:compact.notes.slice(0,600)})))})
    if (!archived) {
      if(point&&!hideComplete&&!point.completed_at){
        if(onStartFocus||focus)items.push({label:focus?.current?'返回专注':'开始专注',run:()=>close(()=>onStartFocus?onStartFocus(point):focus?.start(point,toggleDemoSchedule))})
        if(canWrite)items.push({label:'转为日程',run:()=>close(()=>onEdit({table:'schedules',item:point,convert:true}))})
      }
      if (!point&&!hideComplete && (canWrite || (schedule ? toggleDemoSchedule : toggleDemoTask))) {
        items.push({
          label: schedule
            ? compact.completed_at
              ? '改为未执行'
              : '标记日程已执行'
            : compact.status === 'done'
              ? demo
                ? '标记为待办'
                : '重新打开任务'
              : demo
                ? '标记为完成'
                : '完成任务',
          run: completeItem,
        });
      }
      if (canWrite && slot && schedule && !compact.completed_at) {
        if (restore) items.push({ label: point?'恢复提醒':'恢复日程提醒', run: () => resolveItem('restore') });
        else
          items.push(
            { label: '跳过此次', run: () => resolveItem('skip') },
            { label: point?'取消提醒':'取消日程', run: () => resolveItem('cancel') },
          );
      }
    }
    if (canWrite && archiveTarget)
      items.push({ label: archived ? '取消归档' : '归档任务', run: changeArchive });
    if (canWrite && !archived) {
      const remove=(scope:typeof deleteScope)=>{scopeDelete(scope);setConfirmDelete(true)}
      items.push({label:'删除',run:()=>remove('one')})
      if(schedule&&compact.series_id&&!compact.completed_at)items.push({label:'删除此次及后续未完成项',run:()=>remove('future')},{label:'删除整个系列的未完成项',run:()=>remove('all')})
    }
    return items;
  }
  const saving = archiveFeedback.phase
    ? archiveFeedback
    : resolution.phase
      ? resolution
      : deleteFeedback.phase
        ? deleteFeedback
        : rescheduleFeedback.phase
          ? rescheduleFeedback
          : feedback;
  const header = (close: Close) => (
    <>
      {editActions(close)}
      <div className="agenda-more" data-deleting={frozen||undefined} data-frozen={deleted||undefined} data-phase={saving.phase ?? undefined}>
        <button
          type="button"
          className="agenda-icon me-avatar-action"
          disabled
          aria-hidden="true"
          data-fog-feedback=""
          data-feedback={saving.phase ?? undefined}
        >
          <SaveFeedbackContent
            feedback={saving}
            fog
            progressLabel={frozen ? '' : '保存中'}
            onFinished={() => {
              setAction(undefined);
              if (archiveAction)
                close(() =>
                  setNotice(archived ? '已移回活动列表' : '已归档，关联日程和统计已保留'),
                );
            }}
          >
            <Ellipsis />
          </SaveFeedbackContent>
        </button>
        <NativeActions label="更多操作" items={options(close)} disabled={busy||frozen} />
      </div>
    </>
  );
  const when =
    compact &&
    ('period' in compact
      ? formatDate(compact.date) + ' · ' + scheduleTime(compact)
      : compact.due_date
        ? formatDate(compact.due_date) + ' ' + (compact.due_time ?? '') + ' 截止'
        : '未设置截止日期');
  const status = deleted
    ? '已删除'
    : archived
      ? '已归档'
      : compact &&
        ('period' in compact
          ? executionLabel(compact, clock, state)
          : statusLabels[compact.status]);
  return (
    <>
      <MobileSheet
        title={detail.title}
        headerActions={compact ? header : undefined}
        kind="agenda-detail"
        subtitle={point?'提醒事项':demo && !compact ? '演示数据' : entryNames[open.kind]}
        onDismiss={onDismiss}
        onBack={onBack}
        backLabel={backLabel}
        dismissDisabled={busy}
        swipeToClose
      >
        {(close) => (
          <div className="agenda-detail" data-frozen={frozen||undefined} inert={frozen}>
            {compact && (
              <div className="agenda-overview">
                <div className="agenda-compact-time">
                  <Clock3 />
                  <strong>
                    <FogSwap inline compact view={String(when)}>
                      {when}
                    </FogSwap>
                  </strong>
                  <span
                    className="agenda-state"
                    data-tone={
                      status === '进行中'||status==='待提醒'||status==='已稍后提醒'
                        ? 'work'
                        : status === '已完成' || status === '已执行'
                          ? 'event'
                          : status === '等待确认'||status==='待处理'
                            ? 'deadline'
                            : status === '已取消' || deleted
                              ? 'urgent'
                              : status === '待办'
                                ? 'task'
                                : 'rest'
                    }
                  >
                    <FogSwap inline compact view={String(status)}>
                      {status}
                    </FogSwap>
                  </span>
                </div>
                <div className="agenda-postpone" data-visible={canDefer} inert={!canDefer||frozen}>
                  <CalendarArrowUp aria-hidden="true" />
                  {point?'稍后提醒':'推迟'}
                  <Sparkles aria-hidden="true" />
                  <ChevronDown aria-hidden="true" />
                  <NativeActions
                    label={point?'稍后提醒':'推迟'}
                    disabled={busy||frozen}
                    items={point?[
                     ...[5,10,15,30,60].map(n=>({label:n+' 分钟后',run:()=>{const t=afterMinutes(n);void quickReschedule('next',t.date,undefined,t.time)}})),
                     {label:'明天同一时间',run:()=>quickReschedule('next',addDays(localDate(),1))},
                     {label:'自定义时间',run:()=>close(()=>onEdit({table:'schedules',item:point}))}
                    ]:[
                      ...(canWrite
                        ? deferTargets.map(({ key, date, label }) => ({
                            label,
                            run: () => quickReschedule(key, date),
                          }))
                        : []),
                      ...(onPlan
                        ? [
                            {
                              label: '交给 AI 顺延',
                              run: () => close(() => onPlan(aiDeferPrompt)),
                            },
                          ]
                        : []),
                    ]}
                  />
                </div>
              </div>
            )}
            <dl className="schedule-detail">
              {'kind' in detail && (
                <div>
                  <dt>日期</dt>
                  <dd>{formatDate(detail.date)} · 全天</dd>
                </div>
              )}
              {task && open.kind === 'schedule' && (
                <div>
                  <dt>关联任务</dt>
                  <dd>
                    {task.title} · {statusLabels[task.status]}
                  </dd>
                </div>
              )}
              {project && (
                <div>
                  <dt>项目</dt>
                  <dd>{project.title}</dd>
                </div>
              )}
              {stage && (
                <div>
                  <dt>阶段</dt>
                  <dd>{stage.title}</dd>
                </div>
              )}
              {'period' in detail && (
                <>
                  {(detail.place || detail.address) && (
                    <div>
                      <dt>地点</dt>
                      <dd>
                        <a
                          className="map-link"
                          href={
                            'https://maps.apple.com/?daddr=' +
                            encodeURIComponent(detail.address || detail.place || '')
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {[detail.place, detail.address].filter(Boolean).join(' · ')} ↗
                        </a>
                      </dd>
                    </div>
                  )}
                  {detail.leave_minutes && (
                    <div>
                      <dt>出发提醒</dt>
                      <dd>提前 {detail.leave_minutes} 分钟</dd>
                    </div>
                  )}
                </>
              )}
              {isTask(detail) && (
                <div>
                  <dt>优先级</dt>
                  <dd>
                    <Priority task={detail} />
                  </dd>
                </div>
              )}
            </dl>
            {detail.notes && <p className="agenda-notes">{detail.notes}</p>}
            {open.kind === 'project' && (
              <p className="workbench-detail-meta">
                {projectTasks.filter(({ status }) => status === 'done').length} /{' '}
                {projectTasks.length} 个任务已完成
              </p>
            )}
            {open.kind === 'project' && (projectTasks.length > 0 || canWrite) && (
              <progress
                className="workbench-progress"
                aria-label="项目进度"
                max={100}
                value={progress(projectTasks)}
              />
            )}

            {!compact && (
              <>
                {editActions(close)}
                {moreActions(close)}
              </>
            )}
            {compact && isTask(compact) && !archived && (
              <button
                type="button"
                className="agenda-focus"
                disabled={busy || frozen || !canWrite}
                onClick={() => close(() => onPlans(compact.id))}
              >
                <Link2 />
                关联日程{planCount ? ' · ' + planCount + ' 条' : ''}
              </button>
            )}
            {point && !hideComplete && (
              <button type="button" className="schedule-editor-save point-complete me-avatar-action"
                data-feedback={pointFeedback.phase ?? undefined}
                disabled={!canWrite || busy || frozen} onClick={completeItem}
                aria-busy={!!pointFeedback.phase}>
                <SaveFeedbackContent feedback={pointFeedback} progressLabel="正在保存…">
                  {point.completed_at ? '标为未完成' : '标记完成'}
                </SaveFeedbackContent>
              </button>
            )}
            {compact && !point&& 'period' in compact && (
              <button
                className="agenda-focus"
                type="button"
                disabled={(!onStartFocus && !focus) || busy || deleted || archived || hideComplete}
                onClick={() =>
                  close(() =>
                    onStartFocus
                      ? onStartFocus(compact)
                      : focus?.start(compact, toggleDemoSchedule),
                  )
                }
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                >
                  <path d="M12 3a9 9 0 1 1-6.4 2.7M12 1v4" />
                  <path fill="currentColor" stroke="none" d="M10 8.3v7.4l6-3.7z" />
                </svg>
                {focus?.current ? '返回专注' : '开始专注'}
              </button>
            )}
            <RuleReveal open={Boolean(error)}>
              <p role="alert" className="schedule-editor-error">
                {error}
              </p>
            </RuleReveal>
          </div>
        )}
      </MobileSheet>
      {overlap && (
        <AssistantDeleteDialog
          kind="agenda"
          title={detail.title}
          headingText="改期后时间重叠"
          description={overlap.date + ' · ' + overlap.warning}
          confirmText="仍然改期"
          onSettled={(ok) => {
            askOverlap(undefined);
            if (ok) void quickReschedule(overlap.key, overlap.date, overlap);
          }}
        />
      )}
      {confirmDelete && (
        <AssistantDeleteDialog
          kind="agenda"
          title={detail.title}
          headingText={deleteScope==='future'?'删除此次及后续未完成项？':deleteScope==='all'?'删除本系列的所有未完成项？':`删除这条${point?'提醒事项':entryNames[open.kind]}？`}
          description={isTask(detail) ? '相关日程也会删除。可在 30 天内从回收站恢复。' : '可在 30 天内从回收站恢复。'}
          onSettled={(confirmed) => {
            setConfirmDelete(false);
            if (!confirmed) return;
            const table = 'period' in detail ? 'schedules' : isTask(detail) ? 'tasks' : 'events';
            void deleteEntry({ table, id: detail.id, expected: detail.updated_at }, detail);
          }}
        />
      )}
    </>
  );
}
