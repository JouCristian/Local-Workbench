import { briefContext, resolveBrief } from '../mobile/src/brief-context';
import { quickRescheduleTargets } from '../mobile/src/reschedule-targets';
import { names } from '../mobile/src/assistant-names';
import { calendarWorkspace } from '../mobile/src/calendar-workspace';
import { expect, test, vi, afterEach } from 'vitest';
import { emptyData, type Task, type Schedule } from '../src/domain/model';
import { applyWorkspaceChanges } from '../mobile/src/workspace-edit';
import { analyze, logTime, recordDeferrals, ledger } from '../mobile/src/growth-data';
import { scheduleSlot, reminders } from '../supabase/functions/workbench-reminders/rules';
import { localDate } from '../src/domain/dates';
const stamp = '2026-11-01T10:00:00.000Z',
  date = '2026-11-01';
const t: Task = {
  id: crypto.randomUUID(),
  title: '校园跑',
  status: 'done',
  notes: '',
  due_date: date,
  due_time: null,
  created_at: stamp,
  updated_at: stamp,
  priority: 'medium',
  project_id: null,
  stage_id: null,
};
const s: Schedule = {
  id: crypto.randomUUID(),
  title: '跑步',
  date,
  period: 'exact',
  start_time: '23:30',
  end_date: '2026-11-02',
  end_time: '00:15',
  completed_at: stamp,
  task_id: t.id,
  created_at: stamp,
  updated_at: stamp,
  notes: '',
};
const data = { ...emptyData, tasks: [t], schedules: [s] };
const stats = (d: typeof data) => analyze(d, {}, 'test', date, 2, '2026-11-02');
afterEach(() => vi.unstubAllGlobals());
test('归档、取消归档保留完成状态和跨日计划，删除移除关联计划', () => {
  const a = applyWorkspaceChanges(data, [
    { table: 'tasks', record: { ...t, archived_at: stamp }, expected: stamp },
  ]);
  expect(calendarWorkspace(a).tasks).toHaveLength(0);
  expect(calendarWorkspace(a).schedules).toEqual([s]);
  expect(stats(a).summary).toMatchObject({
    events: 1,
    finished: 1,
    tasks: 1,
    checked: 1,
    planned: 45,
    used: 45,
  });
  // One real completion, even though this schedule crosses midnight.
  expect(stats(a).best).toBe(1);
  expect(
    stats(a)
      .range.slice(0, 2)
      .map((r) => r.count),
  ).toEqual([1, 0]);
  const restored = applyWorkspaceChanges(a, [{ table: 'tasks', record: t, expected: stamp }]);
  expect(calendarWorkspace(restored).tasks).toEqual([t]);
  expect(stats(restored).summary).toEqual(stats(data).summary);
  expect(restored.schedules).toEqual([s]);
  expect(
    applyWorkspaceChanges(a, [{ table: 'tasks', id: t.id, expected: stamp }]).schedules,
  ).toEqual([]);
  expect(
    analyze(data, { [scheduleSlot(s)]: 'cancel' }, 'test', date, 2, date).summary.planned,
  ).toBe(0);
  expect(
    reminders(
      { ...a, schedules: [{ ...s, completed_at: null }] },
      Date.parse(date + 'T23:16Z'),
    ).some((x) => x.id === s.id),
  ).toBe(true);
});
test('延期只计后移；本机账号隔离，准确度只对有记录的日期计算', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k),
    setItem: (k: string, v: string) => storage.set(k, v),
  });
  recordDeferrals('test', [t], [{ ...t, due_date: '2026-11-02' }]);
  recordDeferrals('test', [t], [{ ...t, archived_at: stamp }]);
  expect(ledger('test')[localDate()].delays).toBe(1);
  expect(ledger('other')).toEqual({});
  logTime('test', date, 24);
  expect(stats(data)).toMatchObject({ paired: 30, actual: 24, accuracy: 80 });
});

test('自选七天跨月跨年只汇总命中区间，年度热力图仅在年度视图生成', () => {
  const week = analyze(data, {}, 'test', date, 1, date, '2026-10-26');
  expect(week.range).toHaveLength(7);
  expect(week.summary.planned).toBe(30);
  expect(week.year).toHaveLength(0);
  const span = analyze(data, {}, 'test', date, 1, date, '2025-12-30');
  expect(span.range.at(-1)?.date).toBe('2026-01-05');
  expect(analyze(data, {}, 'test', date, 3, date).year).toHaveLength(365);
});

test('完成日期和截止日期分离，关联多天也只计算一次', () => {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) =>
      k === 'wb:completed:test' ? JSON.stringify({ [t.id]: '2026-11-02' }) : null,
  });
  const r = stats(data);
  expect(r.range.slice(0, 2).map((r) => [r.checked, r.count])).toEqual([
    [0, 1],
    [1, 1],
  ]);
  expect(r.best).toBe(2);
});
test('不同类别的重叠区间与计划总量一致', () => {
  const a = { ...s, start_time: '09:00', end_time: '10:00', end_date: undefined };
  const b = {
    ...a,
    id: crypto.randomUUID(),
    title: '另一项',
    task_id: null,
    start_time: '09:30',
    end_time: '10:30',
  };
  const report = stats({ ...data, schedules: [a, b] });
  expect(report.summary.planned).toBe(90);
  expect(report.categories.reduce((n, [, v]) => n + v, 0)).toBe(90);
  expect(report.logged).toBe(0);
});

test('快捷改期周日按下周六计算，远期不用相对日期误导', () => {
  const later = (base: string) => quickRescheduleTargets(base, '2026-12-20')[1];
  expect(later('2026-12-20')).toMatchObject({ date: '2026-12-26', label: '推到下周六' });
  expect(later('2027-01-04').label).toContain('2027');
  expect(later('2027-01-08').label).toContain('2027');
});
test('名称变体不再任意组合汉字', () => {
  const variants = names('计算机网络复习');
  expect(variants).toContain('计网复习');
  expect(variants).toContain('计算机网的复习');
  expect(variants).not.toContain('计机复习');
  expect(names('项目设计会议')).not.toContain('项计会议');
});

test('简报只发送匿名编号，在本机还原，完成项不能继续推荐', () => {
  const { context, titles } = briefContext(date, new Date(stamp), [{ ...t, status: 'todo' }], [s]);
  expect(context).not.toContain(t.title);
  expect(context).not.toContain(s.title);
  expect(context).not.toContain(t.id);
  expect(resolveBrief('优先处理[T0]', titles)).toBe('优先处理「校园跑」');
  expect(resolveBrief('继续[S0]', titles)).toBe('');
});
