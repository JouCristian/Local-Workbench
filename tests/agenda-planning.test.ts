import { expect, test } from 'vitest';
import { conflictText, occurrenceDates, expandSeries, onDay } from '../mobile/src/agenda-planning';
import { layoutDay } from '../mobile/src/schedule-layout';
import { splitSpans, joinSpans } from '../supabase/functions/workbench-reminders/spans';
import { reminders } from '../supabase/functions/workbench-reminders/rules';
import { emptyData, workspaceDataSchema, type Schedule } from '../src/domain/model';
import { applyWorkspaceChanges } from '../mobile/src/workspace-edit';
const stamp = '2026-12-14T12:00:00.000Z';
const night: Schedule = {
  id: crypto.randomUUID(),
  title: '跨夜',
  period: 'exact',
  date: '2026-12-14',
  end_date: '2026-12-15',
  start_time: '23:30',
  end_time: '01:15',
  completed_at: null,
  task_id: null,
  notes: '日程备注',
  created_at: stamp,
  updated_at: stamp,
};
test('跨日快照按天保存，多次读写保持 ID、备注与完成状态', () => {
  const raw = splitSpans([night]);
  expect(raw).toHaveLength(2);
  const snapshot = workspaceDataSchema.parse({ ...emptyData, schedules: raw });
  expect(joinSpans(snapshot.schedules)).toEqual([night]);
  expect(splitSpans(joinSpans(raw))).toEqual(raw);
  expect(joinSpans([raw[0], { ...raw[1], notes: '其他设备编辑' }])).toHaveLength(2);
  expect(layoutDay([night], [], night.date)[0]).toMatchObject({ start: 1410, end: 1440 });
  expect(layoutDay([night], [], night.end_date)[0]).toMatchObject({ start: 0, end: 75 });
  expect(
    reminders({ ...emptyData, schedules: [night] }, Date.parse('2026-12-15T00:10Z')),
  ).toHaveLength(0);
  expect(
    reminders({ ...emptyData, schedules: [night] }, Date.parse('2026-12-15T01:15Z'))[0].late,
  ).toBe(true);
  const midnight = { ...night, end_time: '00:00' };
  expect(joinSpans(splitSpans([midnight]))).toEqual([midnight]);
  expect(onDay(midnight, night.end_date!)).toBe(false);
});
test('按月末、工作日与自定义周期生成，不丢失起始日锚点', () => {
  expect(occurrenceDates('2028-01-31', '2028-03-31', 'month', 1)).toEqual([
    '2028-01-31',
    '2028-02-29',
    '2028-03-31',
  ]);
  expect(occurrenceDates('2026-12-11', '2026-12-14', 'weekday', 1)).toEqual([
    '2026-12-11',
    '2026-12-14',
  ]);
  const dates = occurrenceDates(night.date, '2027-01-14', 'week', 2);
  const created = applyWorkspaceChanges(
    emptyData,
    expandSeries({ table: 'schedules', record: night }, dates),
  );
  expect(created.schedules.map((x) => x.end_date)).toEqual([
    '2026-12-15',
    '2026-12-29',
    '2027-01-12',
  ]);
  expect(new Set(created.schedules.map((s) => s.id)).size).toBe(3);
});
test('重叠检测覆盖跨日边界，排除自身、相邻时段及已完成事项', () => {
  const next = {
    ...night,
    id: crypto.randomUUID(),
    date: night.end_date!,
    end_date: undefined,
    start_time: '01:15',
    end_time: '02:30',
  };
  expect(conflictText([next], [night])).toBe('');
  expect(conflictText([{ ...next, start_time: '01:14' }], [night])).toContain('重叠');
  expect(conflictText([night], [night])).toBe('');
  expect(conflictText([night], [{ ...night, id: crypto.randomUUID(), completed_at: stamp }])).toBe(
    '',
  );
});

import { liveSchedule } from '../mobile/src/live-schedule';
test('首页按本地时间进入及退出进行中，同时安排优先显示最先结束的日程', () => {
  const at = (time: string) => new Date('2026-12-15T' + time + ':00');
  const row = { ...night, end_time: '00:30' };
  expect(liveSchedule([row], new Date('2026-12-14T23:30:00')).percent).toBe(0);
  expect(liveSchedule([night, row], at('00:00'))).toEqual({ live: row, percent: 50 });
  expect(liveSchedule([row], at('00:30')).live).toBeUndefined();
  expect(liveSchedule([{ ...row, completed_at: stamp }], at('00:01')).live).toBeUndefined();
});
