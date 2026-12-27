-- V2 unified cross-platform data foundation:
-- 1. Extended task fields (tint, urgency, estimated_minutes)
-- 2. Extended schedule fields (end_date, reminder, tint, series_id, repeat_stop, snoozed, place, address, leave_minutes, alerts)
--    with cross-day CHECK support while preserving all existing rows, IDs, foreign keys and triggers.
-- 3. Local durable tables for Focus sessions, Growth ledger/completions/reports, AI memories, Reminder marks, and Sync outbox.

ALTER TABLE tasks ADD COLUMN tint TEXT DEFAULT NULL;
ALTER TABLE tasks ADD COLUMN urgency TEXT DEFAULT NULL CHECK(urgency IS NULL OR urgency = 'urgent');
ALTER TABLE tasks ADD COLUMN estimated_minutes TEXT DEFAULT NULL;

DROP TRIGGER IF EXISTS project_delete_contents;
DROP TRIGGER IF EXISTS task_delete_schedules;

CREATE TABLE schedules_v2 (
 id TEXT PRIMARY KEY NOT NULL,
 task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
 title TEXT NOT NULL CHECK(length(trim(title)) > 0),
 date TEXT NOT NULL,
 end_date TEXT DEFAULT NULL,
 period TEXT NOT NULL CHECK(period IN ('anytime','morning','afternoon','evening','exact')),
 start_time TEXT,
 end_time TEXT,
 notes TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 completed_at TEXT DEFAULT NULL,
 reminder TEXT DEFAULT NULL CHECK(reminder IS NULL OR reminder IN ('once','5','10','15','30','60')),
 tint TEXT DEFAULT NULL,
 series_id TEXT DEFAULT NULL,
 repeat_stop TEXT DEFAULT NULL,
 snoozed TEXT DEFAULT NULL CHECK(snoozed IS NULL OR snoozed = 'yes'),
 place TEXT NOT NULL DEFAULT '',
 address TEXT NOT NULL DEFAULT '',
 leave_minutes TEXT DEFAULT NULL,
 alerts TEXT DEFAULT NULL,
 CHECK((period = 'exact' AND start_time IS NOT NULL) OR (period <> 'exact' AND start_time IS NULL AND end_time IS NULL)),
 CHECK(end_date IS NOT NULL OR end_time IS NULL OR end_time > start_time),
 CHECK(end_date IS NULL OR (end_date > date AND period = 'exact' AND end_time IS NOT NULL))
);

INSERT INTO schedules_v2 (
 id, task_id, title, date, period, start_time, end_time, notes, created_at, updated_at, completed_at
)
SELECT
 id, task_id, title, date, period, start_time, end_time, notes, created_at, updated_at, completed_at
FROM schedules;

DROP TABLE schedules;
ALTER TABLE schedules_v2 RENAME TO schedules;

CREATE INDEX schedule_date ON schedules(date);
CREATE INDEX schedule_task ON schedules(task_id);
CREATE INDEX schedule_completion ON schedules(date, completed_at);
CREATE INDEX schedule_series ON schedules(series_id);
CREATE INDEX schedule_reminder ON schedules(reminder, date);

CREATE TRIGGER project_delete_contents BEFORE DELETE ON projects
BEGIN
 DELETE FROM schedules WHERE task_id IN (SELECT id FROM tasks WHERE project_id=OLD.id);
 DELETE FROM tasks WHERE project_id=OLD.id;
 DELETE FROM stages WHERE project_id=OLD.id;
END;

CREATE TRIGGER task_delete_schedules BEFORE DELETE ON tasks
BEGIN
 DELETE FROM schedules WHERE task_id=OLD.id;
END;

-- Focus sessions ledger (timestamps + pause-excluded active segments)
CREATE TABLE IF NOT EXISTS focus_sessions (
 id TEXT PRIMARY KEY NOT NULL,
 schedule_id TEXT NOT NULL DEFAULT '',
 task_id TEXT DEFAULT NULL,
 project_id TEXT DEFAULT NULL,
 title TEXT NOT NULL DEFAULT '',
 schedule_title TEXT DEFAULT NULL,
 source TEXT NOT NULL DEFAULT 'timer' CHECK(source IN ('timer','manual')),
 version TEXT DEFAULT NULL,
 started INTEGER NOT NULL,
 ended INTEGER NOT NULL,
 duration INTEGER NOT NULL,
 paused_ms INTEGER NOT NULL DEFAULT 0,
 segments_json TEXT NOT NULL DEFAULT '[]',
 minutes_json TEXT NOT NULL DEFAULT '[]',
 original_json TEXT DEFAULT NULL,
 updated_at TEXT NOT NULL,
 deleted_at TEXT DEFAULT NULL
);
CREATE INDEX IF NOT EXISTS focus_sessions_started ON focus_sessions(started);

-- Growth ledger (daily actual minutes remainder / total & deferral counts)
CREATE TABLE IF NOT EXISTS growth_ledger (
 date TEXT PRIMARY KEY NOT NULL,
 actual_minutes INTEGER DEFAULT NULL,
 delays INTEGER NOT NULL DEFAULT 0,
 updated_at TEXT NOT NULL
);

-- Task completion date tracking (keeps completion date independent from due_date)
CREATE TABLE IF NOT EXISTS growth_completions (
 task_id TEXT PRIMARY KEY NOT NULL,
 completed_date TEXT NOT NULL,
 updated_at TEXT NOT NULL
);

-- Persisted AI growth reports (key: "<period>:<startDate>", e.g. "1:2026-12-21")
CREATE TABLE IF NOT EXISTS growth_reports (
 report_key TEXT PRIMARY KEY NOT NULL,
 payload TEXT NOT NULL,
 updated_at TEXT NOT NULL
);

-- Long-term AI memories (categorized, lockable, expirable, synced with workbench_assistant_sync)
CREATE TABLE IF NOT EXISTS assistant_memories (
 id TEXT PRIMARY KEY NOT NULL,
 category TEXT NOT NULL DEFAULT 'general',
 content TEXT NOT NULL,
 locked INTEGER NOT NULL DEFAULT 0 CHECK(locked IN (0,1)),
 expires_at TEXT DEFAULT NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS assistant_memories_cat ON assistant_memories(category, updated_at);

-- Reminder marks (skip / cancel / ignore) matching workbench_reminder_marks
CREATE TABLE IF NOT EXISTS reminder_marks (
 slot TEXT PRIMARY KEY NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('skip','cancel','ignore')),
 updated_at TEXT NOT NULL
);

-- Offline sync outbox & conflict journal
CREATE TABLE IF NOT EXISTS sync_outbox (
 id TEXT PRIMARY KEY NOT NULL,
 kind TEXT NOT NULL,
 action TEXT NOT NULL,
 payload TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','conflict','synced')),
 conflict_reason TEXT DEFAULT NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sync_outbox_kind_status ON sync_outbox(kind, status, created_at);
