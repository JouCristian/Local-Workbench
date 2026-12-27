import { dragRange } from '../mobile/src/timeline-drag';
import { memoryKey, memoryConflict, profile } from '../mobile/src/assistant-profile';
import { shifted, rangeText } from '../mobile/src/assistant-plan';
import { describe, it, expect } from 'vitest';
import { scheduleSchema } from '../src/domain/model';
import { uniqueSchedules } from '../src/domain/records';
import { metrics } from '../mobile/src/day-metrics';
import { conflictText, expandSeries, occurrenceDates } from '../mobile/src/agenda-planning';
import { nextFreeSlot } from '../mobile/src/live-schedule';
import { prepareOperation } from '../mobile/src/assistant-operations';
import { parsePoint, habit, pointState } from '../mobile/src/point-reminders';
import { reminders, scheduleSlot } from '../supabase/functions/workbench-reminders/rules';
const date = '2026-12-24',
  stamp = '2026-12-23T00:00:00.000Z';
const point = scheduleSchema.parse({
  id: crypto.randomUUID(),
  title: '取快递',
  notes: '',
  period: 'exact',
  start_time: '09:00',
  end_time: null,
  reminder: '10',
  date,
  task_id: null,
  alerts: '15,0',
  created_at: stamp,
  updated_at: stamp,
});
const ordinary = { ...point, id: crypto.randomUUID(), reminder: null, end_time: '10:00' };
const workspace = { schedules: [point], tasks: [], projects: [], stages: [], events: [] };
const minute = (n: number) => Date.parse(date + 'T09:00Z') + n * 60000;
describe('point reminders', () => {
  it('is separate from a block and never blocks a slot', () => {
    expect(uniqueSchedules([ordinary, point])).toHaveLength(2);
    expect(conflictText([point], [ordinary], 10)).toBeFalsy();
    const now = new Date(date + 'T08:00');
    expect(nextFreeSlot([point], date, now)).toEqual(nextFreeSlot([], date, now));
    expect(metrics(date, [ordinary, point], [])).toMatchObject({ events: 1, planned: 60 });
    expect(scheduleSchema.safeParse({ ...point, end_time: '10:00' }).success).toBe(false);
    expect(scheduleSlot(point)).not.toBe(scheduleSlot(ordinary));
  });
  it('handles advance, due and three distinct followups without an endless loop', () => {
    const r = (n: number) => reminders(workspace, minute(n))[0];
    expect(r(-16)).toBeUndefined();
    expect(r(-15).late).toBe(false);
    expect(r(0).late).toBe(true);
    expect(new Set([0, 10, 20, 30, 40].map((n) => r(n).sendKey)).size).toBe(4);
    expect(r(45).trigger).toBe(minute(30));
    expect(
      reminders({ ...workspace, schedules: [{ ...point, completed_at: stamp }] }, minute(0)),
    ).toHaveLength(0);
    expect(pointState(point, new Date(date + 'T09:00'))).toBe('待处理');
  });
  it('parses absolute and relative points including midnight', () => {
    const now = new Date(date + 'T23:45');
    expect(parsePoint('明天上午九点半取快递', date, now)).toEqual({
      date: '2026-12-25',
      time: '09:30',
      title: '取快递',
    });
    expect(parsePoint('半小时后提醒我提交', date, now)?.time).toBe('00:15');
    expect(parsePoint('25:30取件', date, now)).toBeUndefined();
  });
  it('generates independent weekdays, only suggests frequent completed times', () => {
    const changes = expandSeries(
      { table: 'schedules', record: point },
      occurrenceDates(date, '2026-12-28', 'weekday', 1),
    );
    expect(changes).toHaveLength(3);
    const rows = changes.flatMap((c) =>
      'record' in c && c.table === 'schedules' ? [c.record] : [],
    );
    expect(new Set(rows.map((s) => s.id)).size).toBe(3);
    expect(habit(rows, '2026-12-29')).toBeUndefined();
    expect(
      habit(
        rows.map((s) => ({ ...s, completed_at: stamp })),
        '2026-12-29',
      ),
    ).toBe('09:00');
  });
  it('AI preview preserves point intentions', () => {
    expect(shifted(point, 15)).toMatchObject({ start_time: '09:15', end_time: null });
    expect(rangeText({ reminder: 'once', start_time: '09:00' })).toBe('09:00');
    const action = {
      key: 'r',
      table: 'schedules' as const,
      action: 'create' as const,
      fields: { date, title: '签到', reminder: 'once', start_time: '09:00' },
    };
    const preview = prepareOperation(null, '签到', [action]);
    expect(preview.items[0].after).toMatchObject({ reminder: 'once', end_time: null, alerts: '0' });
    expect(() =>
      prepareOperation(null, '签到', [
        { ...action, fields: { ...action.fields, end_time: '09:30' } },
      ]),
    ).toThrow();
  });
});

describe('schedule upgrades', () => {
  it('snaps and clamps without inventing duration', () => {
    expect(dragRange(540, 600, 13, 'move')).toEqual([555, 615]);
    expect(dragRange(540, 600, 75, 'top')).toEqual([599, 600]);
    expect(dragRange(540, 600, -25, 'bottom')).toEqual([540, 575]);
    expect(dragRange(10, null, -45, 'move')).toEqual([0, null]);
  });
  it('handles leap years, fifth weekdays and counts', () => {
    expect(occurrenceDates('2028-01-30', '2028-03-31', 'last', 1)).toEqual([
      '2028-01-31',
      '2028-02-29',
      '2028-03-31',
    ]);
    expect(occurrenceDates('2026-01-30', '2026-12-31', 'nth', 1, 2)).toEqual([
      '2026-01-30',
      '2026-05-29',
    ]);
    expect(occurrenceDates('2026-01-01', '2026-12-31', 'week', 2, 3)).toEqual([
      '2026-01-01',
      '2026-01-15',
      '2026-01-29',
    ]);
  });
  it('caps reminders at count or local wall time', () => {
    const at = (repeat_stop: string) =>
      reminders({ ...workspace, schedules: [{ ...point, repeat_stop }] }, minute(80))[0].trigger;
    expect(at('1')).toBe(minute(10));
    expect(at('5')).toBe(minute(50));
    expect(at('09:25')).toBe(minute(20));
    expect(at('done')).toBe(minute(80));
  });
  it('recognizes normalized duplicates and contradictory preferences', () => {
    expect(memoryKey('请记住，我喜欢 学习。')).toBe(memoryKey('我喜欢学习'));
    expect(memoryConflict(['我喜欢阅读'], '我不喜欢阅读')).toBe('我喜欢阅读');
    expect(memoryConflict(['我的称呼是阿东'], '我的称呼是小林')).toBeTruthy();
    expect(
      profile.safeParse({
        auto: true,
        items: ['读书'],
        meta: [
          {
            text: '读书',
            expires: '2028-02-29',
            locked: false,
            source: '手动',
            category: '个人信息',
          },
        ],
      }).success,
    ).toBe(true);
  });
});
