import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metrics } from '../src/day-metrics.ts';
const day = '2026-12-16';
test('clip both midnight boundaries, merge overlaps, ignore untimed duration', () => {
  const exact = { date: day, period: 'exact', start_time: '00:30', end_time: '02:00' };
  const result = metrics(
    day,
    [
      {
        ...exact,
        date: '2026-12-15',
        end_date: day,
        start_time: '23:30',
        end_time: '01:00',
        completed_at: 'x',
      },
      exact,
      { ...exact, start_time: '01:00', completed_at: 'x' },
      { ...exact, start_time: '23:45', end_date: '2026-12-17', end_time: '02:00' },
      { period: 'anytime', completed_at: 'x' },
      { period: 'morning' },
    ],
    [{ status: 'done', due_date: day }, { status: 'todo', due_date: day }, { status: 'doing' }],
  );
  assert.deepEqual(result, {
    events: 6,
    finished: 3,
    tasks: 3,
    checked: 1,
    due: 1,
    planned: 135,
    used: 120,
  });
});
test('empty day has no invented totals', () => {
  assert.deepEqual(metrics(day, [], []), {
    events: 0,
    finished: 0,
    tasks: 0,
    checked: 0,
    due: 0,
    planned: 0,
    used: 0,
  });
});
