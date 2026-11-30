import { addDays } from '../../src/domain/dates';
import type { Data, Project, Schedule, Stage, Task } from '../../src/domain/model';

const timestamp = '2026-01-01T00:00:00.000Z';

function record(id: number, title: string) {
  return {
    id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
    title,
    created_at: timestamp,
    updated_at: timestamp,
  };
}

function task(
  id: number,
  title: string,
  project: Project,
  fields: Partial<Pick<Task, 'notes' | 'status' | 'due_date' | 'due_time' | 'stage_id'>> = {},
): Task {
  return {
    ...record(id, title),
    project_id: project.id,
    stage_id: null,
    notes: '',
    status: 'todo',
    priority: 'medium',
    due_date: null,
    due_time: null,
    ...fields,
  };
}

export function readDemoTaskChanges(date: string): string[] {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(`workbench:mobile-demo-tasks:${date}`) ?? '[]',
    );
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function workbenchDemo(today: string) {
  const activities: Project = { ...record(1, '学生活动'), notes: '策划并记录本学期的校园活动。' };
  const learning: Project = {
    ...record(2, '一生一芯学习计划'),
    notes: '从数字逻辑到处理器实现，按实验进度逐步完善笔记与代码。',
  };
  const stages: Stage[] = [
    {
      ...record(3, '宣讲会'),
      project_id: activities.id,
      start_date: today,
      end_date: addDays(today, 2),
    },
    {
      ...record(4, '现场材料'),
      project_id: activities.id,
      start_date: today,
      end_date: addDays(today, 2),
    },
  ];
  const activityTasks = [
    task(10, '完成宣讲会新闻稿', activities, {
      stage_id: stages[0].id,
      notes: '整理活动亮点、讲者分享和现场照片，完成新闻稿初稿。',
    }),
    task(11, '整理签到记录', activities, {
      stage_id: stages[1].id,
      notes: '核对签到表，整理到场名单和人数。',
    }),
    task(12, '整理活动素材', activities, {
      stage_id: stages[1].id,
      notes: '筛选宣讲会照片，按现场、演讲和交流整理素材。',
    }),
    task(13, '确认宣讲会议程', activities, { stage_id: stages[0].id, status: 'done' }),
    task(14, '收集讲者资料', activities, { stage_id: stages[0].id, status: 'done' }),
  ];
  const upcoming: Schedule = {
    ...record(20, activityTasks[2].title),
    task_id: activityTasks[2].id,
    date: today,
    period: 'exact',
    start_time: '15:00',
    end_time: '16:00',
    notes: '宣讲会后续工作',
  };
  const deadline = task(15, '提交活动总结', activities, {
    stage_id: stages[0].id,
    notes: '汇总到场人数、活动反馈和照片，整理成一份活动总结。',
    due_date: addDays(today, 2),
    due_time: '18:00',
  });
  const learningTasks = [
    '配置实验环境',
    '复习数字逻辑',
    '完成组合逻辑练习',
    '完成时序逻辑练习',
    '搭建仿真流程',
    '完成处理器数据通路',
    '编写指令译码模块',
    '实现访存指令',
    '补充指令测试',
    '运行整机仿真',
    '整理实验记录',
  ].map((title, index) =>
    task(30 + index, title, learning, {
      status: index < 5 ? 'done' : index === 5 ? 'doing' : 'todo',
    }),
  );
  const data: Data = {
    projects: [activities, learning],
    stages,
    tasks: [...activityTasks, deadline, ...learningTasks],
    schedules: [
      upcoming,
      ...activityTasks
        .filter(({ id }) => id !== upcoming.task_id)
        .map(
          (item, index): Schedule => ({
            ...record(21 + index, item.title),
            task_id: item.id,
            date: today,
            period: 'anytime',
            start_time: null,
            end_time: null,
            notes: '',
          }),
        ),
    ],
    events: [],
  };
  return { data, upcoming, deadline, project: learning };
}
