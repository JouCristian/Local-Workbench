import test from 'node:test';
import assert from 'node:assert/strict';
import {
  reminders,
  wall,
  scheduleSlot,
} from '../../supabase/functions/workbench-reminders/rules.ts';
const date = '2026-12-14';
const s = { id: 's', period: 'exact', date, start_time: '09:00', end_time: '10:00' };
const data = { schedules: [s], projects: [], stages: [], tasks: [] };
const at = (time, d = data) => reminders(d, Date.parse(date + 'T' + time + ':00Z'));
test('Shanghai wall clock, advance window, live and past', () => {
  assert.equal(
    wall(new Date('2026-12-14T00:45:00Z'), 'Asia/Shanghai'),
    Date.parse(date + 'T08:45Z'),
  );
  assert.equal(at('08:44').length, 0);
  assert.equal(at('08:45')[0].late, false);
  assert.equal(at('09:00').length, 0);
  assert.equal(at('10:00')[0].late, true);
  assert.notEqual(scheduleSlot(s), scheduleSlot({ ...s, date: '2026-12-15' }));
});
test('fuzzy, all day and completed', () => {
  const d = {
    ...data,
    schedules: ['morning', 'afternoon', 'evening', 'anytime']
      .map((period) => ({ id: period, date, period }))
      .concat({ ...s, completed_at: 'done' }),
  };
  assert.equal(at('12:00', d).length, 1);
  assert.equal(at('18:00', d).length, 2);
  assert.equal(at('24:00', d).length, 4);
});
test('independent task and schedule, last stage and archive', () => {
  const d = {
    projects: [{ id: 'p' }],
    stages: [{ project_id: 'p', end_date: date }],
    tasks: [{ id: 't', project_id: 'p', due_date: date, status: 'todo' }],
    schedules: [{ ...s, task_id: 't' }],
  };
  assert.equal(at('08:00', d)[0].late, false);
  assert.equal(at('24:00', d).length, 3);
  d.tasks[0].status = 'done';
  assert.deepEqual(
    at('24:00', d).map((x) => x.id),
    ['s'],
  );
  d.projects[0].archived_at = 'now';
  d.tasks[0].status = 'todo';
  assert.deepEqual(at('24:00', d).map(x=>x.id), ['s']);
  d.schedules[0].completed_at = 'now';
  assert.equal(at('24:00', d).length, 0);
});

test('distinct reminder slots, departure, start, custom defaults and completion', () => {
  const d = { ...data, schedules: [{ ...s, alerts: '60,15,0,-1', leave_minutes: '25' }] };
  assert.equal(at('08:35', d)[0].reason, '该出发了');
  assert.equal(
    new Set(['08:00', '08:35', '08:45', '09:05'].map((t) => at(t, d)[0].sendKey)).size,
    4,
  );
  assert.equal(at('10:00', d)[0].late, true);
  assert.equal(reminders(data, Date.parse(date + 'T08:46Z'), '').length, 0);
  d.schedules[0].completed_at = 'done';
  assert.equal(at('10:00', d).length, 0);
});
test('task priority windows', () => {
  const tasks = ['urgent', 'high', 'medium', 'low'].map((id) => ({
    id,
    priority: id === 'urgent' ? 'high' : id,
    urgency: id === 'urgent' ? id : null,
    due_date: '2026-12-16',
    due_time: '08:00',
  }));
  const d = { ...data, schedules: [], tasks };
  assert.deepEqual(
    at('08:00', d).map((x) => x.id),
    ['urgent'],
  );
  assert.deepEqual(
    at('20:00', d).map((x) => x.id),
    ['urgent', 'high'],
  );
});
