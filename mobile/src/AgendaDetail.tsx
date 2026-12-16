import {Priority} from './Planning';
import { useReminders, scheduleSlot, executionLabel } from './Reminders';
import { useRef, useState } from 'react';
import { formatDate, progress, scheduleTime } from '../../src/domain/dates';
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

export function AgendaDetail({
  open,
  data,
  allData = data,
  commit,
  demo,
  onDismiss,
  onEdit,
  onStages,
  onPlans,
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
  onDismiss: () => void;
  onEdit: (target: EditorTarget) => void;
  onStages?: (id: string) => void;
  onPlans: (id: string) => void;
  setNotice: (message: string) => void;
  toggleDemoSchedule?: (item: Schedule) => void;
  toggleDemoTask?: (id: string) => void;
  onBack?: () => void;
  backLabel?: string;
}) {
  const [error, setError] = useState('');
  const feedback = useSaveFeedback();
  const archiveFeedback = useSaveFeedback(true);
  const deleteFeedback = useSaveFeedback(true);
  const [deletedDetail, setDeletedDetail] = useState<AgendaEntry['item']>();
  const [archiveAction, setArchiveAction] = useState<'archive' | 'restore'>();
  const deleted = deletedDetail !== undefined;
  const resolution = useSaveFeedback(true);
  const [action, setAction] = useState<'skip' | 'cancel' | 'restore'>();
  const marking = !!action;
  const busy =
    marking ||
    archiveAction !== undefined ||
    feedback.phase !== null ||
    deleteFeedback.phase !== null;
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
  const detail = deletedDetail ?? current ?? open.item;
  const { marks, mark, now: clock } = useReminders();
  const slot = 'period' in detail ? scheduleSlot(detail) : '';
  const state = marks[slot];
  // Keep the current controls in place until the success stroke and label finish.
  const restore = action ? action === 'restore' : !!state;
  const hideComplete = action ? action === 'restore' : state === 'skip' || state === 'cancel';
  const controls = !slot ? 'task' : restore ? (hideComplete ? 'restore' : 'ignored') : 'ready';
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

  const planCount = isTask(detail)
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
      await deleteFeedback.run(async () => {
        await commit([change]);
        setDeletedDetail(receipt);
        setNotice('已同步到云端');
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
    } finally {
      writePending.current = false;
    }
  }

  return (
    <>
      <MobileSheet
        title={detail.title}
        kind="agenda-detail"
        sizeKey={`${deleted}:${error}:${controls}:${'period' in detail && !!detail.completed_at}`}
        subtitle={demo ? '演示数据' : entryNames[open.kind]}
        onDismiss={onDismiss}
        onBack={onBack}
        backLabel={backLabel}
        dismissDisabled={busy}
        swipeToClose
      >
        {(close) => (
          <div className="agenda-detail">
            <dl className="schedule-detail">
              {'period' in detail && (
                <>
                  <div>
                    <dt>时间</dt>
                    <dd>
                      {formatDate(detail.date)} · {scheduleTime(detail)}
                    </dd>
                  </div>
                  <div>
                    <dt>执行状态</dt>
                    <dd>
                      {demo
                        ? detail.completed_at
                          ? '已执行'
                          : '未执行'
                        : executionLabel(detail, clock, state)}
                    </dd>
                  </div>
                </>
              )}
              {isTask(detail) && (
                <>
                  <div>
                    <dt>截止</dt>
                    <dd>
                      {detail.due_date ? formatDate(detail.due_date) : '未设'} {detail.due_time}
                    </dd>
                  </div>
                  <div>
                    <dt>任务状态</dt>
                    <dd>{statusLabels[detail.status]}</dd>
                  </div>
                </>
              )}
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
            {'period' in detail&&<>{(detail.place||detail.address)&&<div><dt>地点</dt><dd><a className="map-link" href={'https://maps.apple.com/?daddr='+encodeURIComponent(detail.address||detail.place||'')} target="_blank" rel="noopener noreferrer">{[detail.place,detail.address].filter(Boolean).join(' · ')} ↗</a></dd></div>}{detail.leave_minutes&&<div><dt>出发提醒</dt><dd>提前 {detail.leave_minutes} 分钟</dd></div>}</>}
            {isTask(detail)&&<div><dt>优先级</dt><dd><Priority task={detail}/></dd></div>}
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
            {!deleted &&
              !archived &&
              ('period' in detail
                ? canWrite || toggleDemoSchedule
                : isTask(detail) && (canWrite || toggleDemoTask)) && (
                <div className="resolution-controls">
                  {canWrite && !deleted && slot && 'period' in detail && !detail.completed_at && (
                    <div className="rem-options">
                      {(restore ? (['restore'] as const) : (['skip', 'cancel'] as const)).map(
                        (choice) => (
                          <button
                            className="workbench-detail-button me-avatar-action"
                            key={choice}
                            data-fog-feedback=""
                            data-feedback={
                              action === choice ? (resolution.phase ?? undefined) : undefined
                            }
                            disabled={busy}
                            onClick={() => {
                              setError('');
                              setAction(choice);
                              void resolution
                                .run(() => mark([slot], choice === 'restore' ? undefined : choice))
                                .catch(() => {
                                  setAction(undefined);
                                  setError('状态更新失败，请重试');
                                });
                            }}
                          >
                            <SaveFeedbackContent
                              feedback={
                                action === choice ? resolution : { ...resolution, phase: null }
                              }
                              fog
                              onFinished={() => setAction(undefined)}
                            >
                              {action === choice && resolution.phase === 'returning'
                                ? choice === 'skip'
                                  ? '已跳过'
                                  : choice === 'cancel'
                                    ? '已取消'
                                    : '已恢复'
                                : choice === 'skip'
                                  ? '跳过此次'
                                  : choice === 'cancel'
                                    ? '取消日程'
                                    : '恢复日程提醒'}
                            </SaveFeedbackContent>
                          </button>
                        ),
                      )}
                    </div>
                  )}
                  {!hideComplete && (
                    <button
                      type="button"
                      className="workbench-detail-button me-avatar-action"
                      disabled={busy}
                      data-feedback={feedback.phase ?? undefined}
                      aria-label={
                        feedback.phase === 'saving'
                          ? '正在保存…'
                          : feedback.phase
                            ? '已保存'
                            : undefined
                      }
                      onClick={() => {
                        setError('');
                        const currentTime = new Date().toISOString();
                        void feedback
                          .run(async () => {
                            if ('period' in detail) {
                              const record = {
                                ...detail,
                                completed_at: detail.completed_at ? null : currentTime,
                                updated_at: currentTime,
                              };
                              if (demo) toggleDemoSchedule?.(record);
                              else
                                await commit!([
                                  { table: 'schedules', expected: detail.updated_at, record },
                                ]);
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
                            if (!demo) setNotice('已同步到云端');
                          })
                          .catch((cause: unknown) =>
                            setError(
                              cause instanceof Error ? cause.message : '操作未完成，请重试。',
                            ),
                          );
                      }}
                    >
                      <SaveFeedbackContent feedback={feedback}>
                        {'period' in detail
                          ? detail.completed_at
                            ? '改为未执行'
                            : '标记日程已执行'
                          : isTask(detail) && detail.status === 'done'
                            ? demo
                              ? '标记为待办'
                              : '重新打开任务'
                            : demo
                              ? '标记为完成'
                              : '完成任务'}
                      </SaveFeedbackContent>
                    </button>
                  )}
                </div>
              )}
            {canWrite && !deleted && !archived && (
              <button
                type="button"
                className="workbench-detail-button"
                disabled={busy}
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
                编辑{entryNames[open.kind]}
              </button>
            )}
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
            {isTask(detail) && !archived && !deleted && canWrite && (
              <button
                type="button"
                className="workbench-detail-button"
                disabled={busy}
                onClick={() => close(() => onPlans(detail.id))}
              >
                关联日程{planCount ? ` · ${planCount} 条` : ''}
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
                    close(() => setNotice(archived ? '已取消归档' : '已归档'));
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
            {error && (
              <p role="alert" className="schedule-editor-error">
                {error}
              </p>
            )}
          </div>
        )}
      </MobileSheet>
      {confirmDelete && (
        <AssistantDeleteDialog
          kind="agenda"
          title={detail.title}
          headingText={`删除这条${entryNames[open.kind]}？`}
          description={isTask(detail) ? '相关日程也会删除。删除后无法恢复。' : '删除后无法恢复。'}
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
