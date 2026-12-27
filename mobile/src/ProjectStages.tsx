import { useState } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { formatDate } from '../../src/domain/dates';
import { statusLabels, type Task } from '../../src/domain/model';
import { AgendaDetail } from './AgendaDetail';
import { canCommitWorkspace, type WorkspaceView } from './cloud-workspace';
import type { EditorTarget } from './ScheduleEditor';

export function ProjectStages({ projectId, workspace, active, onEdit, onPlan,onPlans }: {
  projectId?: string;
  workspace: WorkspaceView;
  active: boolean;
  onEdit: (target: EditorTarget) => void;
  onPlan?:(prompt:string)=>void;
  onPlans: (id: string) => void;
}) {
  const [selected, setSelected] = useState<Task>();
  const [notice, setNotice] = useState('');
  const { data } = workspace;
  const project = data?.projects.find(({ id }) => id === projectId);
  if (!project || !data) return <p role="status">
    {workspace.phase === 'loading' ? '正在加载项目…' : '当前项目不可用。'}
  </p>;

  const canWrite = canCommitWorkspace(workspace);
  const stages = data.stages.filter((stage) => stage.project_id === project.id)
    .sort((a, b) => a.start_date.localeCompare(b.start_date) || a.created_at.localeCompare(b.created_at));
  const tasksByStage = new Map<string | null, Task[]>();
  for (const task of data.tasks) {
    if (task.project_id !== project.id) continue;
    const group = tasksByStage.get(task.stage_id) ?? [];
    group.push(task);
    tasksByStage.set(task.stage_id, group);
  }

  function taskRows(tasks: Task[]) {
    return <div className="agenda-actions">
      {tasks.length ? tasks.map((task) => (
        <button key={task.id} type="button" className="project-stage-task" onClick={() => setSelected(task)}>
          <span>{task.title}</span><small>{statusLabels[task.status]}</small><ChevronRight aria-hidden="true" />
        </button>
      )) : <p>这个阶段还没有任务</p>}
    </div>;
  }

  return <div className="project-stages-page">
    <h2>{project.title}</h2>
    {onPlan&&<button className="workbench-view-all" onClick={()=>onPlan('请分析当前项目的阶段和待办，先给出建议。项目数据：'+JSON.stringify({id:project.id,title:project.title,stages:stages.map(s=>s.title)}))}>AI 分析项目 <ChevronRight size={15}/></button>}
    {stages.map((stage) => {
      const tasks = tasksByStage.get(stage.id) ?? [];
      return <section className="project-stage" key={stage.id}>
        <div className="project-stage-heading">
          <div><h3>{stage.title}</h3><p>{formatDate(stage.start_date)} 至 {formatDate(stage.end_date)}</p></div>
          <button type="button" className="workbench-view-all" disabled={!canWrite}
            aria-label={`编辑阶段：${stage.title}`} onClick={() => onEdit({ table: 'stages', item: stage, projectId: project.id })}>
            编辑
          </button>
        </div>
        {taskRows(tasks)}
        <button type="button" className="workbench-detail-button" disabled={!canWrite}
          aria-label={`添加任务：${stage.title}`}
          onClick={() => onEdit({ table: 'tasks', projectId: project.id, stageId: stage.id })}>添加任务</button>
      </section>;
    })}
    {tasksByStage.has(null) && <section className="project-stage">
      <h3>未分配阶段</h3>{taskRows(tasksByStage.get(null) ?? [])}
    </section>}
    {stages.length === 0 && <p className="workbench-empty">还没有阶段</p>}
    <div className="project-stage-actions">
      <button type="button" className="workbench-detail-button" disabled={!canWrite}
        onClick={() => onEdit({ table: 'stages', projectId: project.id })}><Plus aria-hidden="true" />新增阶段</button>
      <button type="button" className="workbench-detail-button" disabled={!canWrite}
        onClick={() => onEdit({ table: 'tasks', projectId: project.id })}>添加项目任务</button>
    </div>
    {notice && <p role="status" className="workbench-detail-meta">{notice}</p>}
    {active && selected && <AgendaDetail key={selected.id} open={{ kind: 'deadline', item: selected }} data={data}
      allData={workspace.allData} commit={canWrite ? workspace.commit : undefined} demo={false}
      onDismiss={() => setSelected(undefined)} onEdit={onEdit}
      onPlan={onPlan} onPlans={onPlans} setNotice={setNotice} />}
  </div>;
}
