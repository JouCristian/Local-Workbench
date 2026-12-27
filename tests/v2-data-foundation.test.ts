import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseSnapshot, scheduleSchema, taskSchema } from '../src/domain/model';
import { joinSpans, splitSpans } from '../supabase/functions/workbench-reminders/spans';

let dir: string, path: string, db: DatabaseSync;
const migrations = [
  '001_initial',
  '002_integrity',
  '003_preserve_tasks',
  '004_archives',
  '005_project_delete_contents',
  '006_task_delete_schedules',
  '007_assistant',
  '008_schedule_completion',
  '009_conversation_preferences',
  '010_assistant_agent',
  '011_agent_runtime',
  '012_operation_presentations',
];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'workbench-v2-test-'));
  path = join(dir, 'test.db');
  db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys=ON');
  for (const m of migrations) {
    db.exec(readFileSync(`src-tauri/migrations/${m}.sql`, 'utf8'));
  }
});

afterEach(() => {
  try {
    db.close();
  } catch {
    /* already closed */
  }
  if (dirname(resolve(dir)) !== resolve(tmpdir()) || !basename(dir).startsWith('workbench-v2-test-')) {
    throw new Error('Refusing to remove a path outside test fixture directory');
  }
  rmSync(dir, { recursive: true, force: true });
});

describe('Stage 1: V2 SQLite migration & cross-platform fields', () => {
  it('upgrades legacy database cleanly while preserving IDs, relations and triggers', () => {
    db.exec(
      "INSERT INTO projects(id,title,notes,created_at,updated_at) VALUES ('p1','Alpha','note','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z');" +
        "INSERT INTO stages(id,project_id,title,start_date,end_date,created_at,updated_at) VALUES ('s1','p1','Stage 1','2026-12-01','2026-12-31','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z');" +
        "INSERT INTO tasks(id,title,notes,status,priority,due_date,due_time,project_id,stage_id,created_at,updated_at) VALUES ('t1','Legacy Task','keep','todo','high','2026-12-20','18:00','p1','s1','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z');" +
        "INSERT INTO schedules(id,task_id,title,date,period,start_time,end_time,notes,created_at,updated_at,completed_at) VALUES ('sc1','t1','Work','2026-12-10','exact','09:00','10:30','focus','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z',NULL);",
    );

    db.exec(readFileSync('src-tauri/migrations/013_v2_data_foundation.sql', 'utf8'));

    // Verify existing data & IDs intact
    const task = db.prepare("SELECT * FROM tasks WHERE id='t1'").get() as Record<string, unknown>;
    expect(task.title).toBe('Legacy Task');
    expect(task.project_id).toBe('p1');
    expect(task.stage_id).toBe('s1');
    expect(task.tint).toBeNull();
    expect(task.urgency).toBeNull();
    expect(task.estimated_minutes).toBeNull();

    const sched = db.prepare("SELECT * FROM schedules WHERE id='sc1'").get() as Record<string, unknown>;
    expect(sched.task_id).toBe('t1');
    expect(sched.place).toBe('');
    expect(sched.address).toBe('');
    expect(sched.end_date).toBeNull();

    // Verify new extended fields & cross-day schedule (22:33 -> next day 00:33)
    db.exec(
      "UPDATE tasks SET tint='#2f5d8a', urgency='urgent', estimated_minutes='90' WHERE id='t1';" +
        "INSERT INTO schedules(id,task_id,title,date,end_date,period,start_time,end_time,notes,created_at,updated_at,place,address,leave_minutes,alerts,tint) " +
        "VALUES ('sc-cross','t1','Late Session','2026-12-25','2026-12-26','exact','22:33','00:33','','2026-12-25T00:00:00Z','2026-12-25T00:00:00Z','图书馆','主楼3层','15','15,5','#2e8b7a');" +
        "INSERT INTO schedules(id,task_id,title,date,period,start_time,end_time,notes,created_at,updated_at,reminder,repeat_stop,snoozed,tint) " +
        "VALUES ('rem1',NULL,'吃药','2026-12-25','exact','08:30',NULL,'饭后','2026-12-25T00:00:00Z','2026-12-25T00:00:00Z','15','3',NULL,'#d9731a');",
    );

    const cross = db.prepare("SELECT * FROM schedules WHERE id='sc-cross'").get() as Record<string, unknown>;
    expect(cross.end_date).toBe('2026-12-26');
    expect(cross.start_time).toBe('22:33');
    expect(cross.end_time).toBe('00:33');
    expect(cross.place).toBe('图书馆');
    expect(cross.leave_minutes).toBe('15');
    expect(cross.alerts).toBe('15,5');

    // Verify delete triggers still cascade properly after schedules table rebuild
    db.exec("DELETE FROM tasks WHERE id='t1'");
    expect(db.prepare("SELECT count(*) n FROM schedules WHERE task_id='t1'").get()?.n).toBe(0);
    expect(db.prepare("SELECT count(*) n FROM schedules WHERE id='rem1'").get()?.n).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('validates v1 & v2 backup snapshots and round-trips cross-day spans cleanly', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const tid = '22222222-2222-4222-8222-222222222222';
    const now = '2026-12-25T10:00:00.000Z';
    const task = taskSchema.parse({
      id: tid,
      title: '计网复习',
      notes: '',
      status: 'todo',
      priority: 'high',
      urgency: 'urgent',
      estimated_minutes: '120',
      tint: '#2f5d8a',
      due_date: '2026-12-26',
      due_time: '20:00',
      project_id: null,
      stage_id: null,
      archived_at: null,
      created_at: now,
      updated_at: now,
    });
    const cross = scheduleSchema.parse({
      id,
      task_id: tid,
      title: '计网',
      date: '2026-12-25',
      end_date: '2026-12-26',
      period: 'exact',
      start_time: '22:33',
      end_time: '00:33',
      notes: '',
      place: '宿舍',
      address: '',
      leave_minutes: '10',
      alerts: '15,5',
      tint: '#2e8b7a',
      created_at: now,
      updated_at: now,
    });

    const split = splitSpans([cross]);
    expect(split).toHaveLength(2);
    expect(split[0].end_date).toBeUndefined();
    expect(split[1].start_time).toBe('00:00');
    expect(split[1].end_time).toBe('00:33');
    const joined = joinSpans(split);
    expect(joined).toHaveLength(1);
    expect(joined[0].end_date).toBe('2026-12-26');
    expect(joined[0].end_time).toBe('00:33');

    const v2Json = JSON.stringify({
      format: 'local-workbench',
      version: 2,
      exported_at: now,
      projects: [],
      stages: [],
      tasks: [task],
      schedules: [cross],
      events: [],
      focus_sessions: [{ id: 'f1', started: 1000, ended: 61000, duration: 60000 }],
      settings: { accent: 'teal', 'font-weight': 'medium' },
    });
    const parsed = parseSnapshot(v2Json);
    expect(parsed.version).toBe(2);
    expect(parsed.tasks[0].urgency).toBe('urgent');
    expect(parsed.schedules[0].place).toBe('宿舍');
    expect(parsed.focus_sessions).toHaveLength(1);
  });
});
