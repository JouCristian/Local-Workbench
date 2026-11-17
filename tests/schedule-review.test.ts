import { describe, expect, it } from 'vitest';
import { endedSchedules, reviewKey, scheduleHasEnded } from '../src/domain/scheduleReview';
import { emptyData, type Schedule } from '../src/domain/model';

const schedule = (changes: Partial<Schedule> = {}): Schedule => ({
  id: 'schedule',
  title: '学习',
  notes: '',
  date: '2026-11-17',
  period: 'exact',
  start_time: '10:00',
  end_time: '12:00',
  task_id: null,
  completed_at: null,
  created_at: '2026-11-16T00:00:00Z',
  updated_at: '2026-11-16T00:00:00Z',
  ...changes,
});
const now = (hour: number, minute = 0) => new Date(2026, 10, 17, hour, minute);
describe('ended schedule review uses local calendar semantics', () => {
  it('waits for an explicit end and includes its minute boundary', () => {
    expect(scheduleHasEnded(schedule(), now(11, 59))).toBe(false);
    expect(scheduleHasEnded(schedule(), now(12))).toBe(true);
    expect(scheduleHasEnded(schedule({ date: '2026-11-18' }), now(23, 59))).toBe(false);
  });
  it('does not infer an end from a start or fuzzy period', () => {
    for (const period of ['anytime', 'morning', 'afternoon', 'evening', 'exact'] as const)
      expect(
        scheduleHasEnded(
          schedule({ period, start_time: period === 'exact' ? '08:00' : null, end_time: null }),
          now(23, 59),
        ),
      ).toBe(false);
  });
  it('reviews a previous local date across midnight without UTC conversion', () => {
    expect(
      scheduleHasEnded(
        schedule({ date: '2026-11-16', period: 'evening', start_time: null, end_time: null }),
        now(0, 1),
      ),
    ).toBe(true);
    expect(scheduleHasEnded(schedule({ completed_at: '2026-11-17T04:00:00Z' }), now(18))).toBe(
      false,
    );
  });
  it('suppresses acknowledged revisions but reviews an edited schedule again', () => {
    const item = schedule();
    const dismissed = new Set([reviewKey(item)]);
    expect(endedSchedules({ ...emptyData, schedules: [item] }, now(14), dismissed)).toEqual([]);
    const revised = schedule({ updated_at: '2026-11-17T04:00:00Z' });
    expect(endedSchedules({ ...emptyData, schedules: [revised] }, now(14), dismissed)).toEqual([
      revised,
    ]);
  });
  it('excludes archived tasks and projects without coupling completed tasks to executions', () => {
    const task = {
      id: 'task',
      title: '任务',
      notes: '',
      status: 'done' as const,
      priority: 'medium' as const,
      project_id: null,
      stage_id: null,
      due_date: null,
      due_time: null,
      created_at: '',
      updated_at: '',
      archived_at: null as string | null,
    };
    const item = schedule({ task_id: 'task' });
    expect(
      endedSchedules({ ...emptyData, tasks: [task], schedules: [item] }, now(14), new Set()),
    ).toEqual([item]);
    expect(
      endedSchedules(
        { ...emptyData, tasks: [{ ...task, archived_at: 'archived' }], schedules: [item] },
        now(14),
        new Set(),
      ),
    ).toEqual([]);
    expect(
      endedSchedules(
        { ...emptyData, tasks: [{ ...task, project_id: 'missing-project' }], schedules: [item] },
        now(14),
        new Set(),
      ),
    ).toEqual([]);
  });
});
