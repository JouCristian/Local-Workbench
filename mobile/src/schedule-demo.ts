import { addDays, calendarDate, localDate } from '../../src/domain/dates';
import type { CalendarEvent, Data, Schedule, Task } from '../../src/domain/model';
import { readDemoTaskChanges, workbenchDemo } from './workbench-demo';

const dateKey = 'workbench:mobile-schedule-demo-date';

export function demoDate(today: string) {
  try {
    const saved = localStorage.getItem(dateKey);
    if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved) && localDate(calendarDate(saved)) === saved) {
      return saved;
    }
    localStorage.setItem(dateKey, today);
  } catch {
    // The sample can still run without persistent browser storage.
  }
  return today;
}

export type ScheduleCompletions = Record<string, string | null>;

export function readScheduleCompletions(key: string): ScheduleCompletions {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(
        ([, timestamp]) =>
          timestamp === null ||
          (typeof timestamp === 'string' && Number.isFinite(Date.parse(timestamp))),
      ),
    );
  } catch {
    return {};
  }
}

export function scheduleDemo(date: string): Data {
  const { data, upcoming, deadline } = workbenchDemo(date);
  const [news, checkIn] = data.tasks;
  const taskChanges = readDemoTaskChanges(date);
  const tasks: Task[] = data.tasks.map((task) =>
    taskChanges.includes(task.id)
      ? { ...task, status: task.status === 'done' ? 'todo' : 'done' }
      : task,
  );
  const createRecord = (number: number, title: string) => ({
    id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
    title,
    created_at: upcoming.created_at,
    updated_at: upcoming.updated_at,
  });
  const morningDone = calendarDate(date);
  morningDone.setHours(10, 30, 0, 0);
  const schedules: Schedule[] = [
    upcoming,
    {
      ...upcoming,
      ...createRecord(101, '整理宣讲会资料'),
      task_id: checkIn.id,
      start_time: '09:00',
      end_time: '10:30',
      completed_at: morningDone.toISOString(),
      notes: '项目 · 一生一芯宣讲会',
    },
    {
      ...upcoming,
      ...createRecord(102, '撰写活动宣传报道'),
      task_id: news.id,
      notes: '预计 1 小时',
    },
    {
      ...upcoming,
      ...createRecord(103, '复习课程知识'),
      task_id: null,
      start_time: '20:00',
      end_time: '21:00',
      notes: '个人学习',
    },
    {
      ...upcoming,
      ...createRecord(104, '核对参会名单'),
      date: addDays(date, 4),
      task_id: checkIn.id,
      start_time: '14:00',
      end_time: '15:00',
      notes: '核对报名和签到记录',
    },
  ];
  const events: CalendarEvent[] = [
    {
      ...createRecord(110, '宣讲会复盘'),
      date: addDays(date, 1),
      kind: 'event',
      notes: '整理现场反馈和下次改进事项。',
    },
    {
      ...createRecord(111, '休息日'),
      date: addDays(date, 5),
      kind: 'rest',
      notes: '保留一天自由时间。',
    },
  ];
  return {
    ...data,
    tasks: [
      ...tasks,
      {
        ...deadline,
        ...createRecord(112, '活动新闻稿'),
        priority:'high',
        due_date: date,
        due_time: '23:59',
        notes: '提交定稿与现场照片。',
      },
    ],
    schedules,
    events,
  };
}
