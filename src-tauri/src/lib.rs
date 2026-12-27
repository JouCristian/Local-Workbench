mod accounts;
mod assistant;
mod assistant_operations;
mod assistant_tools;
mod cloud_accounts;
mod cloud_sync;
mod schedule_completion;
mod task_batch;
mod task_schedules;
mod v2_focus_window;
mod v2_store;
mod workspace;
use serde_json::{json, Value};
use sqlx::{Connection, SqliteConnection};
use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

const TABLES: &[(&str, &[&str])] = &[
    (
        "projects",
        &[
            "id",
            "title",
            "notes",
            "created_at",
            "updated_at",
            "archived_at",
        ],
    ),
    (
        "stages",
        &[
            "id",
            "project_id",
            "title",
            "start_date",
            "end_date",
            "created_at",
            "updated_at",
        ],
    ),
    (
        "tasks",
        &[
            "id",
            "title",
            "notes",
            "status",
            "priority",
            "due_date",
            "due_time",
            "project_id",
            "stage_id",
            "archived_at",
            "tint",
            "urgency",
            "estimated_minutes",
            "created_at",
            "updated_at",
        ],
    ),
    (
        "schedules",
        &[
            "id",
            "task_id",
            "title",
            "date",
            "end_date",
            "period",
            "start_time",
            "end_time",
            "notes",
            "created_at",
            "updated_at",
            "completed_at",
            "reminder",
            "tint",
            "series_id",
            "repeat_stop",
            "snoozed",
            "place",
            "address",
            "leave_minutes",
            "alerts",
        ],
    ),
    (
        "events",
        &[
            "id",
            "title",
            "date",
            "kind",
            "notes",
            "created_at",
            "updated_at",
        ],
    ),
];

#[tauri::command]
async fn data_directory(app: tauri::AppHandle, session: String) -> Result<String, String> {
    let account = accounts::lease(&app, &session).await?;
    Ok(account.dir.to_string_lossy().into_owned())
}

#[tauri::command]
async fn restore_snapshot(
    app: tauri::AppHandle,
    session: String,
    snapshot: Value,
) -> Result<String, String> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    restore_inner(&mut conn, &account.dir, snapshot)
        .await
        .map_err(|e| e.to_string())
}

const SAMPLE_BACKUP: &str = "sample-workspace-before-import";

fn sample_snapshot() -> &'static Value {
    static EXAMPLE: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
    EXAMPLE.get_or_init(|| {
        serde_json::from_str(include_str!("../../examples/generic.json"))
            .expect("bundled workspace sample")
    })
}

fn has_sample_records(document: &Value) -> bool {
    TABLES.iter().any(|(table, _)| {
        document[*table].as_array().is_some_and(|rows| {
            sample_snapshot()[*table]
                .as_array()
                .is_some_and(|sample_rows| {
                    rows.iter()
                        .any(|row| sample_rows.iter().any(|sample| row["id"] == sample["id"]))
                })
        })
    })
}

async fn sample_backup(conn: &mut SqliteConnection) -> accounts::Result<Option<String>> {
    sqlx::query_scalar("SELECT value FROM settings WHERE key=?")
        .bind(SAMPLE_BACKUP)
        .fetch_optional(conn)
        .await
        .map_err(|_| "无法读取示例状态".into())
}

#[tauri::command]
async fn workspace_sample_status(
    app: tauri::AppHandle,
    session: String,
) -> accounts::Result<&'static str> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    let mut tx = conn.begin().await.map_err(|_| "无法读取示例状态")?;
    if sample_backup(&mut tx).await?.is_some() {
        return Ok("active");
    }
    let document = assistant_operations::load(&mut tx).await?;
    Ok(if has_sample_records(&document) {
        "legacy"
    } else {
        "none"
    })
}

#[tauri::command]
async fn workspace_sample(
    app: tauri::AppHandle,
    session: String,
    activate: bool,
) -> accounts::Result<String> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    restore_data(
        &mut conn,
        &account.dir,
        activate.then(|| sample_snapshot().clone()),
        activate,
    )
    .await
    .map_err(|error| error.to_string())
}

async fn restore_inner(
    conn: &mut SqliteConnection,
    dir: &Path,
    snapshot: Value,
) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
    restore_data(conn, dir, Some(snapshot), false).await
}

async fn restore_data(
    conn: &mut SqliteConnection,
    dir: &Path,
    snapshot: Option<Value>,
    activate_sample: bool,
) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
    let mut tx = conn.begin_with("BEGIN IMMEDIATE").await?;
    let existing = sample_backup(&mut tx).await?;
    let withdrawing = snapshot.is_none();
    let snapshot = match snapshot {
        Some(doc) => doc,
        None => serde_json::from_str(existing.as_deref().ok_or("找不到此示例导入之前的备份")?)?,
    };
    validate_snapshot(&snapshot)?;
    let mut old = assistant_operations::load(&mut tx).await?;
    if activate_sample && (existing.is_some() || has_sample_records(&old)) {
        return Err("当前已在使用示例，请先撤回".into());
    }
    let exported_at: String = sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')")
        .fetch_one(&mut *tx)
        .await?;
    old["format"] = json!("local-workbench");
    old["version"] = json!(1);
    old["exported_at"] = json!(exported_at);
    let backup_path = save_restore_backup(dir, &old)?;
    replace_rows(&mut tx, &snapshot).await?;
    if activate_sample {
        sqlx::query("INSERT INTO settings(key,value) VALUES (?,?)")
            .bind(SAMPLE_BACKUP)
            .bind(serde_json::to_string(&old)?)
            .execute(&mut *tx)
            .await?;
    } else if withdrawing || existing.is_some() {
        sqlx::query("DELETE FROM settings WHERE key=?")
            .bind(SAMPLE_BACKUP)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(backup_path.to_string_lossy().to_string())
}

fn save_restore_backup(
    dir: &Path,
    snapshot: &Value,
) -> Result<std::path::PathBuf, Box<dyn std::error::Error + Send + Sync>> {
    let backup_dir = dir.join("backups");
    std::fs::create_dir_all(&backup_dir)?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis();
    let backup_path = backup_dir.join(format!(
        "before-restore-{stamp}-{}.json",
        uuid::Uuid::new_v4()
    ));
    let mut backup = tempfile::NamedTempFile::new_in(&backup_dir)?;
    std::io::Write::write_all(&mut backup, &serde_json::to_vec_pretty(snapshot)?)?;
    backup.as_file().sync_all()?;
    backup.persist_noclobber(&backup_path)?;
    Ok(backup_path)
}

fn validate_snapshot(snapshot: &Value) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let version = snapshot["version"].as_i64();
    if snapshot["format"] != "local-workbench" || !matches!(version, Some(1 | 2)) {
        return Err("Unsupported backup format".into());
    }
    for (table, columns) in TABLES {
        let rows = snapshot[*table].as_array().ok_or("Missing data table")?;
        if rows.len() > 100_000 {
            return Err("Backup has too many records".into());
        }
        for row in rows {
            if !row.is_object()
                || columns.iter().any(|c| {
                    let optional = matches!(
                        *c,
                        "archived_at"
                            | "completed_at"
                            | "tint"
                            | "urgency"
                            | "estimated_minutes"
                            | "end_date"
                            | "reminder"
                            | "series_id"
                            | "repeat_stop"
                            | "snoozed"
                            | "place"
                            | "address"
                            | "leave_minutes"
                            | "alerts"
                    );
                    (!optional && row.get(*c).is_none())
                        || (!row[*c].is_string() && !row[*c].is_null())
                })
            {
                return Err("Invalid record fields".into());
            }
        }
    }
    Ok(())
}
async fn replace_rows(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    snapshot: &Value,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    for table in ["schedules", "tasks", "events", "stages", "projects"] {
        sqlx::query(&format!("DELETE FROM {}", table))
            .execute(&mut **tx)
            .await?;
    }
    for (table, columns) in TABLES {
        let sql = format!(
            "INSERT INTO {} ({}) VALUES ({})",
            table,
            columns.join(","),
            vec!["?"; columns.len()].join(",")
        );
        for row in snapshot[*table].as_array().ok_or("Invalid table")? {
            let mut query = sqlx::query(&sql);
            for col in *columns {
                if *table == "schedules" && matches!(*col, "place" | "address") {
                    query = query.bind(row[*col].as_str().unwrap_or(""));
                } else {
                    query = query.bind(row[*col].as_str());
                }
            }
            query.execute(&mut **tx).await?;
        }
    }
    if snapshot["version"].as_i64() == Some(2) {
        if let Some(sessions) = snapshot.get("focus_sessions").and_then(Value::as_array) {
            sqlx::query("DELETE FROM focus_sessions")
                .execute(&mut **tx)
                .await?;
            for entry in sessions {
                v2_store::upsert_focus_row(&mut **tx, entry)
                    .await
                    .map_err(|e| -> Box<dyn std::error::Error + Send + Sync> { e.into() })?;
            }
        }
        if let Some(growth) = snapshot.get("growth").and_then(Value::as_object) {
            let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            if let Some(ledger) = growth.get("ledger").and_then(Value::as_object) {
                sqlx::query("DELETE FROM growth_ledger")
                    .execute(&mut **tx)
                    .await?;
                for (day, val) in ledger {
                    sqlx::query("INSERT INTO growth_ledger(date, actual_minutes, delays, updated_at) VALUES (?,?,?,?)")
                        .bind(day)
                        .bind(val["actual"].as_i64())
                        .bind(val["delays"].as_i64().unwrap_or(0))
                        .bind(&now)
                        .execute(&mut **tx)
                        .await?;
                }
            }
            if let Some(completions) = growth.get("completions").and_then(Value::as_object) {
                sqlx::query("DELETE FROM growth_completions")
                    .execute(&mut **tx)
                    .await?;
                for (tid, day) in completions {
                    if let Some(d) = day.as_str() {
                        sqlx::query("INSERT INTO growth_completions(task_id, completed_date, updated_at) VALUES (?,?,?)")
                            .bind(tid)
                            .bind(d)
                            .bind(&now)
                            .execute(&mut **tx)
                            .await?;
                    }
                }
            }
            if let Some(reports) = growth.get("reports").and_then(Value::as_object) {
                sqlx::query("DELETE FROM growth_reports")
                    .execute(&mut **tx)
                    .await?;
                for (k, val) in reports {
                    sqlx::query("INSERT INTO growth_reports(report_key, payload, updated_at) VALUES (?,?,?)")
                        .bind(k)
                        .bind(serde_json::to_string(val)?)
                        .bind(&now)
                        .execute(&mut **tx)
                        .await?;
                }
            }
        }
        if let Some(marks) = snapshot.get("reminder_marks").and_then(Value::as_object) {
            let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            sqlx::query("DELETE FROM reminder_marks")
                .execute(&mut **tx)
                .await?;
            for (slot, state) in marks {
                if let Some(s) = state
                    .as_str()
                    .filter(|s| matches!(*s, "skip" | "cancel" | "ignore"))
                {
                    sqlx::query(
                        "INSERT INTO reminder_marks(slot, state, updated_at) VALUES (?,?,?)",
                    )
                    .bind(slot)
                    .bind(s)
                    .bind(&now)
                    .execute(&mut **tx)
                    .await?;
                }
            }
        }
        if let Some(memories) = snapshot.get("assistant_memories").and_then(Value::as_array) {
            let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            sqlx::query("DELETE FROM assistant_memories")
                .execute(&mut **tx)
                .await?;
            for m in memories {
                if let (Some(id), Some(content)) = (m["id"].as_str(), m["content"].as_str()) {
                    sqlx::query("INSERT INTO assistant_memories(id,category,content,locked,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
                        .bind(id)
                        .bind(m["category"].as_str().unwrap_or("general"))
                        .bind(content)
                        .bind(if m["locked"].as_bool().unwrap_or(false) { 1i64 } else { 0i64 })
                        .bind(m["expiresAt"].as_str())
                        .bind(m["createdAt"].as_str().unwrap_or(&now))
                        .bind(m["updatedAt"].as_str().unwrap_or(&now))
                        .execute(&mut **tx)
                        .await?;
                }
            }
        }
        if let Some(settings) = snapshot.get("settings").and_then(Value::as_object) {
            for (k, v) in settings {
                if v2_store::SAFE_SETTING_KEYS.contains(&k.as_str()) {
                    if let Some(val) = v.as_str() {
                        sqlx::query("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
                            .bind(k)
                            .bind(val)
                            .execute(&mut **tx)
                            .await?;
                    }
                }
            }
        }
    }
    if !sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&mut **tx)
        .await?
        .is_empty()
    {
        return Err("Backup contains broken relationships".into());
    }
    Ok(())
}

pub fn run() {
    let mut builder = tauri::Builder::default()
        .manage(assistant::Requests::default())
        .manage(assistant::voice::VoiceState::default());
    #[cfg(debug_assertions)]
    let isolated_test_sandbox = std::env::var_os("WORKBENCH_TEST_DATA_DIR").is_some();
    #[cfg(not(debug_assertions))]
    let isolated_test_sandbox = false;
    if !isolated_test_sandbox {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(accounts::Accounts::new(app.handle()).map_err(std::io::Error::other)?);
            app.manage(cloud_sync::CloudSync::default());
            let _ = v2_focus_window::setup_tray(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            accounts::auth_bootstrap,
            accounts::auth_revalidate,
            accounts::auth_login,
            accounts::auth_register_start,
            accounts::auth_register_resend,
            accounts::auth_register_verify,
            accounts::auth_register_set_name,
            accounts::auth_register_complete,
            accounts::auth_complete_profile,
            accounts::auth_register_cancel,
            accounts::auth_password_reset_start,
            accounts::auth_password_reset_verify,
            accounts::auth_password_reset_complete,
            accounts::auth_logout,
            accounts::auth_update_profile,
            accounts::auth_change_password_start,
            accounts::auth_change_password_complete,
            accounts::auth_delete_cloud_account,
            accounts::auth_avatar,
            accounts::auth_refresh_avatar,
            cloud_sync::cloud_sync_status,
            cloud_sync::cloud_sync_set_enabled,
            cloud_sync::cloud_sync_upload,
            cloud_sync::cloud_sync_resolve,
            cloud_sync::cloud_recycle,
            v2_store::v2_settings_get,
            v2_store::v2_settings_set,
            v2_store::v2_focus_list,
            v2_store::v2_focus_save,
            v2_store::v2_focus_delete,
            v2_store::v2_focus_sync,
            v2_store::v2_growth_load,
            v2_store::v2_growth_record_completion,
            v2_store::v2_growth_record_deferral,
            v2_store::v2_growth_save_report,
            v2_store::v2_growth_sync,
            v2_store::v2_reminder_load,
            v2_store::v2_reminder_set_mark,
            v2_store::v2_reminder_sync,
            v2_store::v2_memories_list,
            v2_store::v2_memories_save,
            v2_store::v2_memories_delete,
            v2_store::v2_assistant_sync,
            v2_store::v2_sync_conflicts,
            v2_store::v2_dismiss_conflict,
            v2_focus_window::v2_focus_widget_open,
            v2_focus_window::v2_focus_widget_close,
            v2_focus_window::v2_focus_widget_set_top,
            v2_focus_window::v2_focus_widget_resize,
            v2_focus_window::v2_focus_widget_focus_main,
            v2_focus_window::v2_focus_widget_position,
            v2_focus_window::v2_focus_broadcast,
            workspace::workspace_read,
            workspace::workspace_write,
            workspace::workspace_save,
            workspace::workspace_delete,
            workspace::workspace_read_backup,
            workspace::workspace_write_backup,
            restore_snapshot,
            workspace_sample_status,
            workspace_sample,
            data_directory,
            task_batch::batch_tasks,
            task_schedules::save_task_schedules,
            assistant::assistant_key_status,
            assistant::voice::assistant_voice_start,
            assistant::voice::assistant_voice_finish,
            assistant::voice::assistant_voice_cancel,
            assistant::assistant_save_key,
            assistant::assistant_delete_key,
            assistant::assistant_test_connection,
            assistant::assistant_chat,
            assistant::assistant_cancel,
            assistant::assistant_attachment,
            assistant::assistant_attachment_bytes,
            assistant::assistant_clipboard_files,
            assistant::assistant_apply,
            assistant_operations::assistant_operations,
            assistant_operations::assistant_presentations,
            assistant_operations::assistant_activity,
            assistant_operations::assistant_operation_edit,
            assistant_operations::assistant_operation_transition,
            assistant_operations::assistant_operation_apply,
            assistant_operations::assistant_trace,
            schedule_completion::set_schedule_completion
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start Local Workbench");
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::{sqlite::SqliteConnectOptions, Row};
    use std::str::FromStr;
    #[test]
    fn restore_preserves_archives_and_accepts_legacy_json() {
        tauri::async_runtime::block_on(async {
            let legacy: Value =
                serde_json::from_str(include_str!("../../examples/generic.json")).unwrap();
            validate_snapshot(&legacy).unwrap();
            let mut conn = SqliteConnection::connect("sqlite::memory:").await.unwrap();
            for sql in [
                include_str!("../migrations/001_initial.sql"),
                include_str!("../migrations/002_integrity.sql"),
                include_str!("../migrations/003_preserve_tasks.sql"),
                include_str!("../migrations/004_archives.sql"),
                include_str!("../migrations/005_project_delete_contents.sql"),
                include_str!("../migrations/006_task_delete_schedules.sql"),
                include_str!("../migrations/008_schedule_completion.sql"),
                include_str!("../migrations/013_v2_data_foundation.sql"),
            ] {
                sqlx::raw_sql(sql).execute(&mut conn).await.unwrap();
            }
            let mut archived = legacy.clone();
            archived["projects"][0]["archived_at"] = json!("2026-11-13T00:00:00Z");
            archived["tasks"][0]["archived_at"] = json!("2026-11-13T00:00:00Z");
            archived["tasks"][0]["status"] = json!("done");
            archived["schedules"][0]["completed_at"] = json!("2026-11-13T12:00:00Z");
            validate_snapshot(&archived).unwrap();
            let mut tx = conn.begin().await.unwrap();
            replace_rows(&mut tx, &archived).await.unwrap();
            tx.commit().await.unwrap();
            let row = sqlx::query("SELECT status,archived_at FROM tasks WHERE id=?")
                .bind(archived["tasks"][0]["id"].as_str())
                .fetch_one(&mut conn)
                .await
                .unwrap();
            assert_eq!(row.get::<String, _>("status"), "done");
            assert_eq!(row.get::<String, _>("archived_at"), "2026-11-13T00:00:00Z");
            let completed: Option<String> =
                sqlx::query_scalar("SELECT completed_at FROM schedules WHERE id=?")
                    .bind(archived["schedules"][0]["id"].as_str())
                    .fetch_one(&mut conn)
                    .await
                    .unwrap();
            assert_eq!(completed.as_deref(), Some("2026-11-13T12:00:00Z"));
            let mut tx = conn.begin().await.unwrap();
            replace_rows(&mut tx, &legacy).await.unwrap();
            tx.commit().await.unwrap();
            let count: i64 =
                sqlx::query_scalar("SELECT count(*) FROM tasks WHERE archived_at IS NOT NULL")
                    .fetch_one(&mut conn)
                    .await
                    .unwrap();
            assert_eq!(count, 0);
        });
    }
    #[test]
    fn invalid_restore_rolls_back() {
        tauri::async_runtime::block_on(async {
            let legacy: Value =
                serde_json::from_str(include_str!("../../examples/generic.json")).unwrap();
            let mut conn = SqliteConnection::connect_with(
                &SqliteConnectOptions::from_str("sqlite::memory:")
                    .unwrap()
                    .foreign_keys(true),
            )
            .await
            .unwrap();
            for sql in [
                include_str!("../migrations/001_initial.sql"),
                include_str!("../migrations/002_integrity.sql"),
                include_str!("../migrations/003_preserve_tasks.sql"),
                include_str!("../migrations/004_archives.sql"),
                include_str!("../migrations/005_project_delete_contents.sql"),
                include_str!("../migrations/006_task_delete_schedules.sql"),
                include_str!("../migrations/008_schedule_completion.sql"),
                include_str!("../migrations/013_v2_data_foundation.sql"),
            ] {
                sqlx::raw_sql(sql).execute(&mut conn).await.unwrap();
            }
            let mut tx = conn.begin().await.unwrap();
            replace_rows(&mut tx, &legacy).await.unwrap();
            tx.commit().await.unwrap();
            let mut bad = legacy.clone();
            bad["tasks"][0]["project_id"] = json!("missing-project");
            let mut tx = conn.begin().await.unwrap();
            assert!(replace_rows(&mut tx, &bad).await.is_err());
            tx.rollback().await.unwrap();
            let count: i64 = sqlx::query_scalar("SELECT count(*) FROM tasks")
                .fetch_one(&mut conn)
                .await
                .unwrap();
            assert_eq!(count, legacy["tasks"].as_array().unwrap().len() as i64);
        });
    }
}
