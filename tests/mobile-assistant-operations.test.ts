import { describe, expect, it } from 'vitest';
import { emptyData } from '../src/domain/model';
import { operationChanges, prepareOperation } from '../mobile/src/assistant-operations';
import { applyWorkspaceChanges } from '../mobile/src/workspace-edit';

describe('mobile assistant operation previews', () => {
  const plan = prepareOperation(null, '项目与日程', [
    {
      key: 'slot',
      table: 'schedules',
      action: 'create',
      fields: { date: '2026-12-12', task_id: 'task', period: 'morning' },
    },
    {
      key: 'task',
      table: 'tasks',
      action: 'create',
      fields: { title: '准备材料', project_id: 'project', stage_id: 'stage' },
    },
    {
      key: 'stage',
      table: 'stages',
      action: 'create',
      fields: {
        title: '筹备',
        project_id: 'project',
        start_date: '2026-12-11',
        end_date: '2026-12-15',
      },
    },
    { key: 'project', table: 'projects', action: 'create', fields: { title: '项目' } },
  ]);
  const data = applyWorkspaceChanges(emptyData, operationChanges(plan.items));

  it('assigns stable local ids, links draft records, and never rewrites source data', () => {
    expect(emptyData.tasks).toHaveLength(0);
    expect(data.tasks[0].stage_id).toBe(data.stages[0].id);
    expect(data.schedules[0]).toMatchObject({ title: '准备材料', task_id: data.tasks[0].id });
    expect(applyWorkspaceChanges(data, operationChanges(plan.items))).toEqual(data);
  });

  it('previews project cascade and stage detachment with the same changes used on confirmation', () => {
    const projectDelete = prepareOperation({ data, revision: 3 }, '删除项目', [
      { key: 'delete', table: 'projects', action: 'delete', id: data.projects[0].id },
    ]);
    expect(projectDelete.items.filter(({ affected }) => affected)).toHaveLength(3);
    expect(applyWorkspaceChanges(data, operationChanges(projectDelete.items))).toEqual(emptyData);
    const stageDelete = prepareOperation({ data, revision: 3 }, '删除阶段', [
      { key: 'delete', table: 'stages', action: 'delete', id: data.stages[0].id },
    ]);
    const next = applyWorkspaceChanges(data, operationChanges(stageDelete.items));
    expect(next.stages).toHaveLength(0);
    expect(next.tasks[0].stage_id).toBeNull();
    expect(next.schedules).toEqual(data.schedules);
  });

  it('refuses existing-record reads and linkage in independent drafts', () => {
    expect(() =>
      prepareOperation(null, '编辑任务', [
        {
          key: 'edit',
          table: 'tasks',
          action: 'update',
          id: data.tasks[0].id,
          fields: { title: '修改' },
        },
      ]),
    ).toThrow(/修改已有记录前需要查询工作台/);
    expect(() =>
      prepareOperation(null, '关联任务', [
        {
          key: 'new',
          table: 'schedules',
          action: 'create',
          fields: { date: '2026-12-12', task_id: data.tasks[0].id },
        },
      ]),
    ).toThrow(/关联已有记录前需要查询工作台/);
  });
});
