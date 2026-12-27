//! V2 local SQLite storage and cloud sync for Focus sessions, Growth ledger/reports,
//! AI long-term memories, Reminder marks/defaults, and non-sensitive app preferences.
use crate::accounts::{self, Result, Session};
use crate::cloud_accounts::{self, Cloud};
use crate::cloud_sync::CloudSync;
use reqwest::{Method, StatusCode};
use serde_json::{json, Value};
use sqlx::{Connection, Row, SqliteConnection};
use tauri::Manager;
use uuid::Uuid;

pub const SAFE_SETTING_KEYS: &[&str] = &[
    "theme",
    "accent",
    "custom-accent",
    "font-scale",
    "font-weight",
    "reduce-motion",
    "dashboard-layout",
    "dashboard-modules",
    "planner-alerts",
    "ai-buffer-minutes",
    "reminder-notify",
    "tray-background",
    "focus-prefs",
    "focus-widget-pos",
    "ai-brief-enabled",
    "recent-searches",
];

fn stamp() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

async fn cloud_ctx(
    app: &tauri::AppHandle,
    account: &Session,
) -> Result<Option<(Cloud, String, String)>> {
    let Some(_) = cloud_accounts::config() else {
        return Ok(None);
    };
    let Some(link) = cloud_accounts::read_link(&account.dir, &account.uid)? else {
        return Ok(None);
    };
    let cloud = Cloud::load()?;
    let service = app.state::<CloudSync>();
    let token = service
        .ensure_access_token(app, account, &cloud, &link.cloud_user_id)
        .await?;
    Ok(Some((cloud, link.cloud_user_id, token.to_string())))
}

// ---------- Extended non-sensitive settings ----------

#[tauri::command]
pub async fn v2_settings_get(
    app: tauri::AppHandle,
    session: String,
    keys: Vec<String>,
) -> Result<Value> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    let mut map = serde_json::Map::new();
    for key in keys {
        if !SAFE_SETTING_KEYS.contains(&key.as_str()) {
            return Err("不支持的设置项".into());
        }
        let val: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key=?")
            .bind(&key)
            .fetch_optional(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        if let Some(v) = val {
            map.insert(key, Value::String(v));
        }
    }
    Ok(Value::Object(map))
}

#[tauri::command]
pub async fn v2_settings_set(
    app: tauri::AppHandle,
    session: String,
    key: String,
    value: Option<String>,
) -> Result<()> {
    if !SAFE_SETTING_KEYS.contains(&key.as_str()) {
        return Err("不支持的设置项".into());
    }
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    if key == "planner-alerts" {
        if let Some(ref v) = value {
            let clean = normalize_planner_alerts(v);
            sqlx::query(
                "INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            )
            .bind(&key)
            .bind(&clean)
            .execute(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
            if let Ok(Some((cloud, cloud_uid, token))) = cloud_ctx(&app, &account).await {
                let _ = cloud_accounts::send(
                    cloud
                        .request(
                            Method::POST,
                            "/rest/v1/workbench_planner_settings",
                            Some(&token),
                        )
                        .header("Prefer", "resolution=merge-duplicates")
                        .json(&json!({"owner_id": cloud_uid, "alerts": clean})),
                )
                .await;
            }
            return Ok(());
        }
    }
    match value {
        Some(v) => {
            if v.len() > 200_000 {
                return Err("设置内容过大".into());
            }
            sqlx::query(
                "INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            )
            .bind(&key)
            .bind(&v)
            .execute(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        }
        None => {
            sqlx::query("DELETE FROM settings WHERE key=?")
                .bind(&key)
                .execute(&mut conn)
                .await
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

// ---------- Focus sessions ----------

pub async fn load_focus_rows(conn: &mut SqliteConnection) -> Result<Vec<Value>> {
    let rows = sqlx::query(
        "SELECT id,schedule_id,task_id,project_id,title,schedule_title,source,version,started,ended,duration,paused_ms,segments_json,minutes_json,original_json,updated_at FROM focus_sessions WHERE deleted_at IS NULL ORDER BY started ASC",
    )
    .fetch_all(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let segments: Value = serde_json::from_str(&r.get::<String, _>("segments_json"))
            .unwrap_or_else(|_| json!([]));
        let minutes: Value =
            serde_json::from_str(&r.get::<String, _>("minutes_json")).unwrap_or_else(|_| json!([]));
        let original: Option<Value> = r
            .get::<Option<String>, _>("original_json")
            .and_then(|s| serde_json::from_str(&s).ok());
        let mut obj = json!({
            "id": r.get::<String, _>("id"),
            "scheduleId": r.get::<String, _>("schedule_id"),
            "taskId": r.get::<Option<String>, _>("task_id"),
            "projectId": r.get::<Option<String>, _>("project_id"),
            "title": r.get::<String, _>("title"),
            "scheduleTitle": r.get::<Option<String>, _>("schedule_title"),
            "source": r.get::<String, _>("source"),
            "version": r.get::<Option<String>, _>("version"),
            "started": r.get::<i64, _>("started"),
            "ended": r.get::<i64, _>("ended"),
            "duration": r.get::<i64, _>("duration"),
            "pausedMs": r.get::<i64, _>("paused_ms"),
            "segments": segments,
            "minutes": minutes,
            "updatedAt": r.get::<String, _>("updated_at"),
        });
        if let Some(orig) = original {
            obj["original"] = orig;
        }
        out.push(obj);
    }
    Ok(out)
}

pub async fn upsert_focus_row(conn: &mut SqliteConnection, entry: &Value) -> Result<()> {
    let id = entry["id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or("缺少专注记录 ID")?;
    let started = entry["started"].as_i64().ok_or("缺少开始时间")?;
    let ended = entry["ended"].as_i64().ok_or("缺少结束时间")?;
    let duration = entry["duration"].as_i64().ok_or("缺少有效时长")?;
    if ended <= started || duration < 0 || duration > ended - started {
        return Err("专注时间分段或有效时长无效".into());
    }
    let paused_ms = entry["pausedMs"]
        .as_i64()
        .unwrap_or_else(|| (ended - started - duration).max(0));
    let source = match entry["source"].as_str() {
        Some("manual") => "manual",
        _ => "timer",
    };
    let segments_json = serde_json::to_string(&entry["segments"]).unwrap_or_else(|_| "[]".into());
    let minutes_json = serde_json::to_string(&entry["minutes"]).unwrap_or_else(|_| "[]".into());
    let original_json = entry
        .get("original")
        .filter(|v| !v.is_null())
        .and_then(|v| serde_json::to_string(v).ok());
    let now = stamp();
    sqlx::query(
        "INSERT INTO focus_sessions(id,schedule_id,task_id,project_id,title,schedule_title,source,version,started,ended,duration,paused_ms,segments_json,minutes_json,original_json,updated_at,deleted_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)
         ON CONFLICT(id) DO UPDATE SET
           schedule_id=excluded.schedule_id, task_id=excluded.task_id, project_id=excluded.project_id,
           title=excluded.title, schedule_title=excluded.schedule_title, source=excluded.source,
           version=excluded.version, started=excluded.started, ended=excluded.ended,
           duration=excluded.duration, paused_ms=excluded.paused_ms, segments_json=excluded.segments_json,
           minutes_json=excluded.minutes_json, original_json=excluded.original_json,
           updated_at=excluded.updated_at, deleted_at=NULL",
    )
    .bind(id)
    .bind(entry["scheduleId"].as_str().unwrap_or(""))
    .bind(entry["taskId"].as_str())
    .bind(entry["projectId"].as_str())
    .bind(entry["title"].as_str().unwrap_or(""))
    .bind(entry["scheduleTitle"].as_str())
    .bind(source)
    .bind(entry["version"].as_str())
    .bind(started)
    .bind(ended)
    .bind(duration)
    .bind(paused_ms)
    .bind(segments_json)
    .bind(minutes_json)
    .bind(original_json)
    .bind(now)
    .execute(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn v2_focus_list(app: tauri::AppHandle, session: String) -> Result<Vec<Value>> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    load_focus_rows(&mut conn).await
}

#[tauri::command]
pub async fn v2_focus_save(
    app: tauri::AppHandle,
    session: String,
    entry: Value,
    previous_version: Option<String>,
) -> Result<Value> {
    let mut entry = entry;
    if entry["version"]
        .as_str()
        .is_none_or(|s| s.trim().is_empty())
    {
        entry["version"] = json!(Uuid::new_v4().to_string());
    }
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    let mut tx = conn
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(|e| e.to_string())?;
    upsert_focus_row(&mut tx, &entry).await?;
    let op_id = Uuid::new_v4().to_string();
    let now = stamp();
    sqlx::query(
        "INSERT INTO sync_outbox(id,kind,action,payload,status,created_at,updated_at) VALUES (?,'focus','save',?,'pending',?,?)",
    )
    .bind(&op_id)
    .bind(json!({"entry": entry, "previous": previous_version}).to_string())
    .bind(&now)
    .bind(&now)
    .execute(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(entry)
}

#[tauri::command]
pub async fn v2_focus_delete(
    app: tauri::AppHandle,
    session: String,
    entry: Value,
    previous_version: Option<String>,
) -> Result<()> {
    let id = entry["id"].as_str().ok_or("缺少专注记录 ID")?;
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    let mut tx = conn
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(|e| e.to_string())?;
    let now = stamp();
    sqlx::query("UPDATE focus_sessions SET deleted_at=?, updated_at=? WHERE id=?")
        .bind(&now)
        .bind(&now)
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    let op_id = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO sync_outbox(id,kind,action,payload,status,created_at,updated_at) VALUES (?,'focus','delete',?,'pending',?,?)",
    )
    .bind(&op_id)
    .bind(json!({"entry": entry, "previous": previous_version}).to_string())
    .bind(&now)
    .bind(&now)
    .execute(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn v2_focus_sync(app: tauri::AppHandle, session: String) -> Result<Value> {
    let account = accounts::lease(&app, &session).await?;
    let Some((cloud, cloud_uid, token)) = cloud_ctx(&app, &account).await? else {
        return Ok(json!({"synced": false, "reason": "unlinked"}));
    };
    let mut conn = account.connect().await?;
    let meta_raw: Option<String> =
        sqlx::query_scalar("SELECT value FROM settings WHERE key='v2-focus-sync-meta'")
            .fetch_optional(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
    let mut meta: Value = meta_raw
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_else(|| json!({"revision": null, "epoch": 0}));

    // 1. Read remote state first (or import local legacy records if first sync)
    let known = meta["revision"].as_i64();
    let epoch = meta["epoch"].as_i64().unwrap_or(0);
    let resp = cloud_accounts::send(
        cloud
            .request(
                Method::POST,
                "/rest/v1/rpc/workbench_focus_sync",
                Some(&token),
            )
            .json(&json!({
                "account": cloud_uid,
                "action": "read",
                "known": known,
                "epoch": epoch,
            })),
    )
    .await?;
    if resp.status().is_success() {
        let data: Value = cloud_accounts::read(resp).await?;
        if !data.is_null() {
            apply_cloud_focus(&mut conn, &data).await?;
            meta = json!({"revision": data["revision"], "epoch": data["epoch"]});
            save_setting(&mut conn, "v2-focus-sync-meta", &meta.to_string()).await?;
        }
    }

    // 2. Flush pending focus outbox operations
    let pending = sqlx::query(
        "SELECT id, action, payload FROM sync_outbox WHERE kind='focus' AND status='pending' ORDER BY created_at ASC",
    )
    .fetch_all(&mut conn)
    .await
    .map_err(|e| e.to_string())?;
    let mut conflicts = 0usize;
    for row in pending {
        let op_id: String = row.get("id");
        let action: String = row.get("action");
        let payload: Value =
            serde_json::from_str(&row.get::<String, _>("payload")).unwrap_or_default();
        let resp = cloud_accounts::send(
            cloud
                .request(
                    Method::POST,
                    "/rest/v1/rpc/workbench_focus_sync",
                    Some(&token),
                )
                .json(&json!({
                    "account": cloud_uid,
                    "action": action,
                    "epoch": meta["epoch"].as_i64().unwrap_or(0),
                    "previous": payload["previous"],
                    "entry": payload["entry"],
                    "known": meta["revision"],
                })),
        )
        .await?;
        if resp.status().is_success() {
            let data: Value = cloud_accounts::read(resp).await?;
            if !data.is_null() {
                apply_cloud_focus(&mut conn, &data).await?;
                meta = json!({"revision": data["revision"], "epoch": data["epoch"]});
                save_setting(&mut conn, "v2-focus-sync-meta", &meta.to_string()).await?;
            }
            sqlx::query("DELETE FROM sync_outbox WHERE id=?")
                .bind(&op_id)
                .execute(&mut conn)
                .await
                .map_err(|e| e.to_string())?;
        } else {
            let err_body: Value = resp.json().await.unwrap_or_default();
            let msg = err_body["message"].as_str().unwrap_or("同步冲突");
            if matches!(
                msg,
                "invalid_focus" | "focus_reset" | "focus_changed" | "focus_total" | "focus_overlap"
            ) {
                conflicts += 1;
                sqlx::query(
                    "UPDATE sync_outbox SET status='conflict', conflict_reason=?, updated_at=? WHERE id=?",
                )
                .bind(msg)
                .bind(stamp())
                .bind(&op_id)
                .execute(&mut conn)
                .await
                .map_err(|e| e.to_string())?;
            } else {
                return Err("专注记录云同步暂时失败，本地数据已保留".into());
            }
        }
    }
    Ok(json!({"synced": true, "conflicts": conflicts}))
}

async fn apply_cloud_focus(conn: &mut SqliteConnection, data: &Value) -> Result<()> {
    let mut tx = conn
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(|e| e.to_string())?;
    if let Some(records) = data["records"].as_object() {
        let now = stamp();
        for (id, val) in records {
            if val.is_null() {
                sqlx::query("UPDATE focus_sessions SET deleted_at=?, updated_at=? WHERE id=?")
                    .bind(&now)
                    .bind(&now)
                    .bind(id)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| e.to_string())?;
            } else {
                let mut entry = val.clone();
                if entry.get("id").is_none() {
                    entry["id"] = json!(id);
                }
                let _ = upsert_focus_row(&mut tx, &entry).await;
            }
        }
    } else if let Some(patch) = data["patch"].as_object() {
        let now = stamp();
        for (id, val) in patch {
            if val.is_null() {
                sqlx::query("UPDATE focus_sessions SET deleted_at=?, updated_at=? WHERE id=?")
                    .bind(&now)
                    .bind(&now)
                    .bind(id)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| e.to_string())?;
            } else {
                let mut entry = val.clone();
                if entry.get("id").is_none() {
                    entry["id"] = json!(id);
                }
                let _ = upsert_focus_row(&mut tx, &entry).await;
            }
        }
    }
    if let Some(actual) = data["actual"].as_object() {
        let now = stamp();
        for (day, mins) in actual {
            if let Some(n) = mins.as_i64() {
                sqlx::query(
                    "INSERT INTO growth_ledger(date, actual_minutes, delays, updated_at) VALUES (?,?,0,?)
                     ON CONFLICT(date) DO UPDATE SET actual_minutes=excluded.actual_minutes, updated_at=excluded.updated_at",
                )
                .bind(day)
                .bind(n)
                .bind(&now)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
            }
        }
    }
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(())
}

// ---------- Growth ledger, completions, reports ----------

pub async fn load_growth_bundle(conn: &mut SqliteConnection) -> Result<Value> {
    let ledger_rows = sqlx::query("SELECT date, actual_minutes, delays FROM growth_ledger")
        .fetch_all(&mut *conn)
        .await
        .map_err(|e| e.to_string())?;
    let mut ledger = serde_json::Map::new();
    for r in ledger_rows {
        let date: String = r.get("date");
        let actual: Option<i64> = r.get("actual_minutes");
        let delays: i64 = r.get("delays");
        let mut item = serde_json::Map::new();
        if let Some(a) = actual {
            item.insert("actual".into(), json!(a));
        }
        if delays > 0 {
            item.insert("delays".into(), json!(delays));
        }
        ledger.insert(date, Value::Object(item));
    }
    let comp_rows = sqlx::query("SELECT task_id, completed_date FROM growth_completions")
        .fetch_all(&mut *conn)
        .await
        .map_err(|e| e.to_string())?;
    let mut completions = serde_json::Map::new();
    for r in comp_rows {
        completions.insert(
            r.get("task_id"),
            json!(r.get::<String, _>("completed_date")),
        );
    }
    let report_rows = sqlx::query("SELECT report_key, payload FROM growth_reports")
        .fetch_all(&mut *conn)
        .await
        .map_err(|e| e.to_string())?;
    let mut reports = serde_json::Map::new();
    for r in report_rows {
        let key: String = r.get("report_key");
        let val: Value =
            serde_json::from_str(&r.get::<String, _>("payload")).unwrap_or(Value::Null);
        reports.insert(key, val);
    }
    Ok(json!({
        "ledger": ledger,
        "completions": completions,
        "reports": reports,
    }))
}

#[tauri::command]
pub async fn v2_growth_load(app: tauri::AppHandle, session: String) -> Result<Value> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    load_growth_bundle(&mut conn).await
}

#[tauri::command]
pub async fn v2_growth_record_completion(
    app: tauri::AppHandle,
    session: String,
    task_id: String,
    completed_date: Option<String>,
) -> Result<()> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    match completed_date {
        Some(day) => {
            sqlx::query(
                "INSERT INTO growth_completions(task_id, completed_date, updated_at) VALUES (?,?,?)
                 ON CONFLICT(task_id) DO UPDATE SET completed_date=excluded.completed_date, updated_at=excluded.updated_at",
            )
            .bind(&task_id)
            .bind(&day)
            .bind(stamp())
            .execute(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        }
        None => {
            sqlx::query("DELETE FROM growth_completions WHERE task_id=?")
                .bind(&task_id)
                .execute(&mut conn)
                .await
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn v2_growth_record_deferral(
    app: tauri::AppHandle,
    session: String,
    date: String,
    count: i64,
) -> Result<()> {
    if count <= 0 {
        return Ok(());
    }
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    sqlx::query(
        "INSERT INTO growth_ledger(date, actual_minutes, delays, updated_at) VALUES (?,NULL,?,?)
         ON CONFLICT(date) DO UPDATE SET delays=growth_ledger.delays+excluded.delays, updated_at=excluded.updated_at",
    )
    .bind(&date)
    .bind(count)
    .bind(stamp())
    .execute(&mut conn)
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn v2_growth_save_report(
    app: tauri::AppHandle,
    session: String,
    report_key: String,
    payload: Value,
) -> Result<()> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    let encoded = serde_json::to_string(&payload).map_err(|_| "报告编码失败")?;
    if encoded.len() > 65536 {
        return Err("报告内容过长".into());
    }
    sqlx::query(
        "INSERT INTO growth_reports(report_key, payload, updated_at) VALUES (?,?,?)
         ON CONFLICT(report_key) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at",
    )
    .bind(&report_key)
    .bind(&encoded)
    .bind(stamp())
    .execute(&mut conn)
    .await
    .map_err(|e| e.to_string())?;

    // Best-effort push to cloud growth reports
    if let Ok(Some((cloud, cloud_uid, token))) = cloud_ctx(&app, &account).await {
        let _ = cloud_accounts::send(
            cloud
                .request(Method::POST, "/rest/v1/rpc/workbench_growth", Some(&token))
                .json(&json!({
                    "account": cloud_uid,
                    "field": "report",
                    "item": report_key,
                    "payload": payload,
                })),
        )
        .await;
    }
    Ok(())
}

#[tauri::command]
pub async fn v2_growth_sync(app: tauri::AppHandle, session: String) -> Result<Value> {
    let account = accounts::lease(&app, &session).await?;
    let Some((cloud, cloud_uid, token)) = cloud_ctx(&app, &account).await? else {
        return Ok(json!({"synced": false}));
    };
    let resp = cloud_accounts::send(
        cloud
            .request(Method::POST, "/rest/v1/rpc/workbench_growth", Some(&token))
            .json(&json!({"account": cloud_uid})),
    )
    .await?;
    if !resp.status().is_success() {
        return Ok(json!({"synced": false}));
    }
    let remote: Value = cloud_accounts::read(resp).await?;
    let mut conn = account.connect().await?;
    let mut tx = conn
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(|e| e.to_string())?;
    let now = stamp();
    if let Some(completions) = remote["completions"].as_object() {
        for (tid, day) in completions {
            if let Some(d) = day.as_str() {
                sqlx::query(
                    "INSERT INTO growth_completions(task_id, completed_date, updated_at) VALUES (?,?,?)
                     ON CONFLICT(task_id) DO UPDATE SET completed_date=excluded.completed_date, updated_at=excluded.updated_at",
                )
                .bind(tid)
                .bind(d)
                .bind(&now)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
            }
        }
    }
    if let Some(actual) = remote["actual"].as_object() {
        for (day, val) in actual {
            if let Some(n) = val.as_i64() {
                sqlx::query(
                    "INSERT INTO growth_ledger(date, actual_minutes, delays, updated_at) VALUES (?,?,0,?)
                     ON CONFLICT(date) DO UPDATE SET actual_minutes=excluded.actual_minutes, updated_at=excluded.updated_at",
                )
                .bind(day)
                .bind(n)
                .bind(&now)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
            }
        }
    }
    if let Some(delays) = remote["delays"].as_object() {
        for (day, val) in delays {
            if let Some(n) = val.as_i64() {
                sqlx::query(
                    "INSERT INTO growth_ledger(date, actual_minutes, delays, updated_at) VALUES (?,NULL,?,?)
                     ON CONFLICT(date) DO UPDATE SET delays=MAX(growth_ledger.delays, excluded.delays), updated_at=excluded.updated_at",
                )
                .bind(day)
                .bind(n)
                .bind(&now)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
            }
        }
    }
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(json!({"synced": true}))
}

// ---------- Reminder marks & planner defaults ----------

pub async fn load_reminder_marks(conn: &mut SqliteConnection) -> Result<Value> {
    let rows = sqlx::query("SELECT slot, state FROM reminder_marks")
        .fetch_all(&mut *conn)
        .await
        .map_err(|e| e.to_string())?;
    let mut map = serde_json::Map::new();
    for r in rows {
        map.insert(r.get("slot"), json!(r.get::<String, _>("state")));
    }
    Ok(Value::Object(map))
}

#[tauri::command]
pub async fn v2_reminder_load(app: tauri::AppHandle, session: String) -> Result<Value> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    let marks = load_reminder_marks(&mut conn).await?;
    let alerts: Option<String> =
        sqlx::query_scalar("SELECT value FROM settings WHERE key='planner-alerts'")
            .fetch_optional(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
    let buffer: Option<String> =
        sqlx::query_scalar("SELECT value FROM settings WHERE key='ai-buffer-minutes'")
            .fetch_optional(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
    Ok(json!({
        "marks": marks,
        "alerts": alerts.unwrap_or_else(|| "15".into()),
        "bufferMinutes": buffer.and_then(|s| s.parse::<i64>().ok()).unwrap_or(10),
    }))
}

#[tauri::command]
pub async fn v2_reminder_set_mark(
    app: tauri::AppHandle,
    session: String,
    slot: String,
    state: Option<String>,
) -> Result<()> {
    if slot.is_empty() || slot.len() > 180 {
        return Err("无效的提醒标记".into());
    }
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    match state.as_deref() {
        Some(s) if matches!(s, "skip" | "cancel" | "ignore") => {
            sqlx::query(
                "INSERT INTO reminder_marks(slot, state, updated_at) VALUES (?,?,?)
                 ON CONFLICT(slot) DO UPDATE SET state=excluded.state, updated_at=excluded.updated_at",
            )
            .bind(&slot)
            .bind(s)
            .bind(stamp())
            .execute(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
            if let Ok(Some((cloud, cloud_uid, token))) = cloud_ctx(&app, &account).await {
                let _ = cloud_accounts::send(
                    cloud
                        .request(
                            Method::POST,
                            "/rest/v1/workbench_reminder_marks",
                            Some(&token),
                        )
                        .header("Prefer", "resolution=merge-duplicates")
                        .json(&json!({"owner_id": cloud_uid, "slot": slot, "state": s})),
                )
                .await;
            }
        }
        None => {
            sqlx::query("DELETE FROM reminder_marks WHERE slot=?")
                .bind(&slot)
                .execute(&mut conn)
                .await
                .map_err(|e| e.to_string())?;
            if let Ok(Some((cloud, cloud_uid, token))) = cloud_ctx(&app, &account).await {
                let _ = cloud_accounts::send(
                    cloud
                        .request(
                            Method::DELETE,
                            "/rest/v1/workbench_reminder_marks",
                            Some(&token),
                        )
                        .query(&[
                            ("owner_id", format!("eq.{cloud_uid}")),
                            ("slot", format!("eq.{slot}")),
                        ]),
                )
                .await;
            }
        }
        _ => return Err("提醒状态只支持 skip/cancel/ignore".into()),
    }
    Ok(())
}

#[tauri::command]
pub async fn v2_reminder_sync(app: tauri::AppHandle, session: String) -> Result<Value> {
    let account = accounts::lease(&app, &session).await?;
    let Some((cloud, cloud_uid, token)) = cloud_ctx(&app, &account).await? else {
        return Ok(json!({"synced": false}));
    };
    let mut conn = account.connect().await?;
    if let Ok(resp) = cloud_accounts::send(
        cloud
            .request(
                Method::GET,
                "/rest/v1/workbench_reminder_marks",
                Some(&token),
            )
            .query(&[
                ("owner_id", format!("eq.{cloud_uid}")),
                ("select", "slot,state".into()),
            ]),
    )
    .await
    {
        if resp.status().is_success() {
            if let Ok(rows) = cloud_accounts::read::<Vec<Value>>(resp).await {
                let now = stamp();
                for r in rows {
                    if let (Some(slot), Some(st)) = (r["slot"].as_str(), r["state"].as_str()) {
                        let _ = sqlx::query(
                            "INSERT INTO reminder_marks(slot, state, updated_at) VALUES (?,?,?)
                             ON CONFLICT(slot) DO UPDATE SET state=excluded.state, updated_at=excluded.updated_at",
                        )
                        .bind(slot)
                        .bind(st)
                        .bind(&now)
                        .execute(&mut conn)
                        .await;
                    }
                }
            }
        }
    }
    if let Ok(resp) = cloud_accounts::send(
        cloud
            .request(
                Method::GET,
                "/rest/v1/workbench_planner_settings",
                Some(&token),
            )
            .query(&[
                ("owner_id", format!("eq.{cloud_uid}")),
                ("select", "alerts".into()),
            ]),
    )
    .await
    {
        if resp.status().is_success() {
            if let Ok(rows) = cloud_accounts::read::<Vec<Value>>(resp).await {
                if let Some(alerts) = rows.first().and_then(|r| r["alerts"].as_str()) {
                    let _ = save_setting(&mut conn, "planner-alerts", alerts).await;
                }
            }
        }
    }
    Ok(json!({"synced": true}))
}

// ---------- Assistant long-term memories & cloud sync ----------

pub async fn load_memories(conn: &mut SqliteConnection) -> Result<Vec<Value>> {
    let rows = sqlx::query(
        "SELECT id,category,content,locked,expires_at,created_at,updated_at FROM assistant_memories ORDER BY locked DESC, updated_at DESC",
    )
    .fetch_all(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<String, _>("id"),
                "category": r.get::<String, _>("category"),
                "content": r.get::<String, _>("content"),
                "locked": r.get::<i64, _>("locked") == 1,
                "expiresAt": r.get::<Option<String>, _>("expires_at"),
                "createdAt": r.get::<String, _>("created_at"),
                "updatedAt": r.get::<String, _>("updated_at"),
            })
        })
        .collect())
}

#[tauri::command]
pub async fn v2_memories_list(app: tauri::AppHandle, session: String) -> Result<Vec<Value>> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    load_memories(&mut conn).await
}

#[tauri::command]
pub async fn v2_memories_save(
    app: tauri::AppHandle,
    session: String,
    memory: Value,
) -> Result<Value> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    let id = memory["id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let category = memory["category"].as_str().unwrap_or("general").trim();
    let content = memory["content"].as_str().unwrap_or("").trim();
    if content.is_empty() || content.chars().count() > 2000 {
        return Err("记忆内容不能为空且不超过 2000 字".into());
    }
    let locked = if memory["locked"].as_bool().unwrap_or(false) {
        1i64
    } else {
        0i64
    };
    let expires_at = memory["expiresAt"].as_str().filter(|s| !s.is_empty());
    let now = stamp();
    let created_at = memory["createdAt"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or(&now);
    sqlx::query(
        "INSERT INTO assistant_memories(id,category,content,locked,expires_at,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET category=excluded.category, content=excluded.content, locked=excluded.locked, expires_at=excluded.expires_at, updated_at=excluded.updated_at",
    )
    .bind(&id)
    .bind(if category.is_empty() { "general" } else { category })
    .bind(content)
    .bind(locked)
    .bind(expires_at)
    .bind(created_at)
    .bind(&now)
    .execute(&mut conn)
    .await
    .map_err(|e| e.to_string())?;
    Ok(json!({
        "id": id,
        "category": category,
        "content": content,
        "locked": locked == 1,
        "expiresAt": expires_at,
        "createdAt": created_at,
        "updatedAt": now,
    }))
}

#[tauri::command]
pub async fn v2_memories_delete(app: tauri::AppHandle, session: String, id: String) -> Result<()> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    sqlx::query("DELETE FROM assistant_memories WHERE id=?")
        .bind(&id)
        .execute(&mut conn)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn v2_assistant_sync(
    app: tauri::AppHandle,
    session: String,
    kind: String,
    choose: Option<String>,
) -> Result<Value> {
    if !matches!(kind.as_str(), "history" | "memory") {
        return Err("无效的助手同步类型".into());
    }
    let account = accounts::lease(&app, &session).await?;
    let Some((cloud, cloud_uid, token)) = cloud_ctx(&app, &account).await? else {
        return Ok(json!({"synced": false, "status": "unlinked"}));
    };
    let mut conn = account.connect().await?;
    let meta_key = format!("v2-assistant-sync-{kind}");
    let base_raw: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key=?")
        .bind(&meta_key)
        .fetch_optional(&mut conn)
        .await
        .map_err(|e| e.to_string())?;
    let base: Value = base_raw
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or(Value::Null);

    let known = if choose.is_some() {
        Value::Null
    } else {
        base["version"].clone()
    };
    let resp = cloud_accounts::send(
        cloud
            .request(
                Method::POST,
                "/rest/v1/rpc/workbench_assistant_sync",
                Some(&token),
            )
            .json(&json!({
                "account": cloud_uid,
                "kind": kind,
                "known": known,
            })),
    )
    .await?;
    if !resp.status().is_success() {
        return Ok(json!({"synced": false, "status": "error"}));
    }
    let remote: Value = cloud_accounts::read(resp).await?;
    let remote_version = remote["version"].as_str().map(str::to_owned);
    let remote_epoch = remote["epoch"].as_i64().unwrap_or(0);
    let remote_val = &remote["value"];
    let mut repair_remote = false;

    // 1. Pull & merge remote into local SQLite (handling both mobile schema and legacy desktop shape).
    if !remote_val.is_null() && choose.as_deref() != Some("local") {
        if kind == "memory" {
            if !is_valid_mobile_memory_payload(remote_val) {
                repair_remote = true;
            }
            merge_remote_memories(&mut conn, remote_val).await?;
        } else {
            if !is_valid_mobile_history_payload(remote_val) {
                repair_remote = true;
            }
            merge_remote_history(&mut conn, remote_val).await?;
        }
    }

    // 2. Build canonical mobile-compatible payload from local SQLite.
    let local_payload = if kind == "memory" {
        let items = load_memories(&mut conn).await?;
        build_mobile_memory_payload(&items)
    } else {
        load_mobile_history_payload(&mut conn).await?
    };
    let local_hash = payload_hash(&local_payload);
    let remote_hash = if !remote_val.is_null() {
        Some(payload_hash(remote_val))
    } else {
        None
    };
    let has_local_content = if kind == "memory" {
        local_payload["items"]
            .as_array()
            .is_some_and(|a| !a.is_empty())
    } else {
        local_payload["threads"]
            .as_array()
            .is_some_and(|a| !a.is_empty())
    };
    let base_hash = base["hash"].as_str();

    // 3. Push when repairing malformed remote payload, user chose local, remote is empty with local data,
    //    or local content genuinely changed relative to both base and remote.
    let local_changed = base_hash.is_none_or(|h| h != local_hash)
        && remote_hash.as_deref().is_none_or(|rh| rh != local_hash);
    let should_push = repair_remote
        || choose.as_deref() == Some("local")
        || (remote_version.is_none() && has_local_content)
        || (has_local_content && local_changed);

    let mut final_version = remote_version.clone();
    if should_push {
        let push_resp = cloud_accounts::send(
            cloud
                .request(
                    Method::POST,
                    "/rest/v1/rpc/workbench_assistant_sync",
                    Some(&token),
                )
                .json(&json!({
                    "account": cloud_uid,
                    "kind": kind,
                    "known": remote_version,
                    "payload": local_payload,
                    "epoch": remote_epoch,
                })),
        )
        .await?;
        if push_resp.status().is_success() {
            let pushed: Value = cloud_accounts::read(push_resp).await?;
            final_version = pushed["version"].as_str().map(str::to_owned);
        } else if push_resp.status() == StatusCode::BAD_REQUEST {
            return Ok(json!({"synced": false, "status": "conflict"}));
        }
    }

    save_setting(
        &mut conn,
        &meta_key,
        &json!({"version": final_version, "epoch": remote_epoch, "hash": local_hash}).to_string(),
    )
    .await?;
    Ok(json!({
        "synced": true,
        "status": "ready",
        "version": final_version,
        "repaired": repair_remote,
    }))
}

fn normalize_planner_alerts(raw: &str) -> String {
    let mut out = Vec::new();
    for token in raw.split(',') {
        let t = token.trim();
        if matches!(t, "-1" | "0" | "5" | "15" | "30" | "60" | "1440") && !out.contains(&t) {
            out.push(t);
        }
    }
    out.join(",")
}

fn payload_hash(value: &Value) -> String {
    use sha2::{Digest, Sha256};
    let bytes = serde_json::to_vec(value).unwrap_or_default();
    format!("{:x}", Sha256::digest(bytes))
}

fn to_valid_iso_datetime(raw: Option<&str>, fallback: &str) -> String {
    if let Some(s) = raw {
        let trimmed = s.trim();
        if chrono::DateTime::parse_from_rfc3339(trimmed).is_ok() {
            return trimmed.to_owned();
        }
        if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M:%S") {
            return chrono::DateTime::<chrono::Utc>::from_naive_utc_and_offset(naive, chrono::Utc)
                .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        }
    }
    fallback.to_owned()
}

fn is_valid_iso_date(s: &str) -> bool {
    s.len() == 10 && chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}

pub(crate) fn normalize_memory_category(raw: &str) -> &'static str {
    match raw.trim() {
        "个人信息" | "general" | "client" => "个人信息",
        "学习习惯" | "study" => "学习习惯",
        "工作偏好" | "preference" => "工作偏好",
        "作息规律" | "habit" => "作息规律",
        "项目背景" | "project" | "goal" => "项目背景",
        "特殊要求" | "rule" => "特殊要求",
        _ => "个人信息",
    }
}

pub(crate) fn build_mobile_memory_payload(rows: &[Value]) -> Value {
    let mut items = Vec::<Value>::new();
    let mut meta = Vec::<Value>::new();
    let mut seen = std::collections::HashSet::<String>::new();
    for r in rows {
        let raw_text = r["content"]
            .as_str()
            .or_else(|| r["text"].as_str())
            .unwrap_or("")
            .trim();
        let truncated: String = raw_text.chars().take(140).collect();
        let text = truncated.trim();
        if text.chars().count() < 2 {
            continue;
        }
        let dedup_key = text.to_lowercase();
        if !seen.insert(dedup_key) {
            continue;
        }
        let category = normalize_memory_category(r["category"].as_str().unwrap_or("个人信息"));
        let locked = r["locked"].as_bool().unwrap_or(false);
        let mut m = json!({
            "text": text,
            "category": category,
            "source": "手动",
            "locked": locked,
        });
        if let Some(created) = r["createdAt"].as_str().filter(|s| !s.is_empty()) {
            m["created"] = json!(created);
        }
        if let Some(exp) = r["expiresAt"]
            .as_str()
            .map(|s| s.get(..10).unwrap_or(s))
            .filter(|s| is_valid_iso_date(s))
        {
            m["expires"] = json!(exp);
        }
        items.push(json!(text));
        meta.push(m);
        if items.len() >= 24 {
            break;
        }
    }
    json!({
        "auto": true,
        "items": items,
        "meta": meta,
    })
}

pub(crate) fn is_valid_mobile_memory_payload(val: &Value) -> bool {
    let Some(obj) = val.as_object() else {
        return false;
    };
    if !obj.get("auto").is_some_and(Value::is_boolean) {
        return false;
    }
    let Some(items) = obj.get("items").and_then(Value::as_array) else {
        return false;
    };
    if items.len() > 24 {
        return false;
    }
    for item in items {
        let Some(s) = item.as_str() else {
            return false;
        };
        let len = s.trim().chars().count();
        if !(2..=140).contains(&len) {
            return false;
        }
    }
    if let Some(meta) = obj.get("meta") {
        if let Some(arr) = meta.as_array() {
            if arr.len() > 24 {
                return false;
            }
            for m in arr {
                let Some(mo) = m.as_object() else {
                    return false;
                };
                if !mo
                    .get("text")
                    .and_then(Value::as_str)
                    .is_some_and(|s| (2..=140).contains(&s.trim().chars().count()))
                {
                    return false;
                }
                if !mo.get("category").and_then(Value::as_str).is_some_and(|c| {
                    matches!(
                        c,
                        "个人信息" | "学习习惯" | "工作偏好" | "作息规律" | "项目背景" | "特殊要求"
                    )
                }) {
                    return false;
                }
                if !mo
                    .get("source")
                    .and_then(Value::as_str)
                    .is_some_and(|s| matches!(s, "手动" | "自动" | "旧版"))
                {
                    return false;
                }
                if !mo.get("locked").is_some_and(Value::is_boolean) {
                    return false;
                }
                if let Some(exp) = mo.get("expires") {
                    if !exp.as_str().is_some_and(is_valid_iso_date) {
                        return false;
                    }
                }
            }
        } else {
            return false;
        }
    }
    true
}

async fn merge_remote_memories(conn: &mut SqliteConnection, remote_val: &Value) -> Result<()> {
    let Some(items) = remote_val["items"].as_array() else {
        return Ok(());
    };
    let meta_arr = remote_val["meta"].as_array();
    let existing = load_memories(conn).await?;
    let mut by_text: std::collections::HashMap<String, String> = existing
        .iter()
        .filter_map(|m| {
            Some((
                m["content"].as_str()?.trim().to_lowercase(),
                m["id"].as_str()?.to_owned(),
            ))
        })
        .collect();
    let now = stamp();
    for item in items {
        let (content, category, locked, expires, created, updated, explicit_id) =
            if let Some(text) = item.as_str() {
                let text = text.trim();
                let meta = meta_arr.and_then(|arr| {
                    arr.iter()
                        .find(|m| m["text"].as_str().map(str::trim) == Some(text))
                });
                (
                    text,
                    meta.and_then(|m| m["category"].as_str())
                        .unwrap_or("个人信息"),
                    meta.and_then(|m| m["locked"].as_bool()).unwrap_or(false),
                    meta.and_then(|m| m["expires"].as_str())
                        .filter(|s| !s.is_empty()),
                    meta.and_then(|m| m["created"].as_str()).unwrap_or(&now),
                    now.as_str(),
                    None::<&str>,
                )
            } else {
                let text = item["content"]
                    .as_str()
                    .or_else(|| item["text"].as_str())
                    .unwrap_or("")
                    .trim();
                (
                    text,
                    item["category"]
                        .as_str()
                        .or_else(|| item["kind"].as_str())
                        .unwrap_or("个人信息"),
                    item["locked"].as_bool().unwrap_or(false),
                    item["expiresAt"]
                        .as_str()
                        .or_else(|| item["expires"].as_str())
                        .or_else(|| item["until"].as_str())
                        .filter(|s| !s.is_empty()),
                    item["createdAt"].as_str().unwrap_or(&now),
                    item["updatedAt"].as_str().unwrap_or(&now),
                    item["id"].as_str().filter(|s| !s.is_empty()),
                )
            };
        if content.is_empty() {
            continue;
        }
        let key = content.to_lowercase();
        let id = by_text
            .get(&key)
            .cloned()
            .or_else(|| explicit_id.map(str::to_owned))
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        by_text.insert(key, id.clone());
        let _ = sqlx::query(
            "INSERT INTO assistant_memories(id,category,content,locked,expires_at,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?)
             ON CONFLICT(id) DO UPDATE SET category=excluded.category, content=excluded.content, locked=excluded.locked, expires_at=excluded.expires_at, updated_at=excluded.updated_at",
        )
        .bind(&id)
        .bind(normalize_memory_category(category))
        .bind(content)
        .bind(if locked { 1i64 } else { 0i64 })
        .bind(expires)
        .bind(created)
        .bind(updated)
        .execute(&mut *conn)
        .await;
    }
    Ok(())
}

async fn load_mobile_history_payload(conn: &mut SqliteConnection) -> Result<Value> {
    let convs = sqlx::query(
        "SELECT id, title, pinned_at, created_at, updated_at FROM assistant_conversations ORDER BY updated_at DESC LIMIT 80",
    )
    .fetch_all(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;
    let mut raw_threads = Vec::with_capacity(convs.len());
    for c in convs {
        let cid: String = c.get("id");
        let msgs = sqlx::query(
            "SELECT id, role, text, created_at FROM assistant_messages WHERE conversation_id=? ORDER BY created_at ASC, rowid ASC LIMIT 120",
        )
        .bind(&cid)
        .fetch_all(&mut *conn)
        .await
        .map_err(|e| e.to_string())?;
        raw_threads.push(json!({
            "id": cid,
            "title": c.get::<String, _>("title"),
            "pinnedAt": c.get::<Option<String>, _>("pinned_at"),
            "messages": msgs.iter().map(|m| json!({
                "id": m.get::<String, _>("id"),
                "role": m.get::<String, _>("role"),
                "text": m.get::<String, _>("text"),
                "at": m.get::<String, _>("created_at"),
            })).collect::<Vec<_>>(),
        }));
    }
    Ok(build_mobile_history_payload(&raw_threads))
}

pub(crate) fn build_mobile_history_payload(raw_threads: &[Value]) -> Value {
    let fallback_now = stamp();
    let mut threads = Vec::<Value>::new();
    for t in raw_threads {
        let Some(id) = t["id"].as_str().filter(|s| !s.is_empty()) else {
            continue;
        };
        let Some(raw_msgs) = t["messages"].as_array() else {
            continue;
        };
        let mut messages = Vec::<Value>::new();
        for m in raw_msgs {
            let role = match m["role"].as_str() {
                Some("user") => "user",
                Some("assistant") => "assistant",
                _ => continue,
            };
            let msg_id = m["id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            let at = to_valid_iso_datetime(
                m["at"].as_str().or_else(|| m["createdAt"].as_str()),
                &fallback_now,
            );
            let text = m["text"].as_str().unwrap_or("");
            messages.push(json!({
                "id": msg_id,
                "at": at,
                "role": role,
                "text": text,
            }));
        }
        // Mobile storeSchema strictly requires messages.min(1)!
        if messages.is_empty() {
            continue;
        }
        let mut thread_obj = serde_json::Map::new();
        thread_obj.insert("id".into(), json!(id));
        if let Some(title) = t["title"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
            let short: String = title.chars().take(80).collect();
            thread_obj.insert("title".into(), json!(short));
        }
        if let Some(pinned) = t["pinnedAt"].as_str().filter(|s| !s.trim().is_empty()) {
            let iso = to_valid_iso_datetime(Some(pinned), &fallback_now);
            thread_obj.insert("pinnedAt".into(), json!(iso));
        }
        thread_obj.insert("messages".into(), Value::Array(messages));
        threads.push(Value::Object(thread_obj));
    }
    let active_id = threads
        .first()
        .and_then(|t| t["id"].as_str())
        .map(|s| Value::String(s.to_owned()))
        .unwrap_or(Value::Null);
    json!({
        "activeId": active_id,
        "threads": threads,
    })
}

pub(crate) fn is_valid_mobile_history_payload(val: &Value) -> bool {
    let Some(obj) = val.as_object() else {
        return false;
    };
    let Some(active) = obj.get("activeId") else {
        return false;
    };
    if !active.is_string() && !active.is_null() {
        return false;
    }
    let Some(threads) = obj.get("threads").and_then(Value::as_array) else {
        return false;
    };
    for t in threads {
        let Some(to) = t.as_object() else {
            return false;
        };
        if !to.get("id").is_some_and(Value::is_string) {
            return false;
        }
        if let Some(title) = to.get("title") {
            if !title.as_str().is_some_and(|s| s.chars().count() <= 80) {
                return false;
            }
        }
        if let Some(pinned) = to.get("pinnedAt") {
            if !pinned
                .as_str()
                .is_some_and(|s| chrono::DateTime::parse_from_rfc3339(s).is_ok())
            {
                return false;
            }
        }
        let Some(msgs) = to.get("messages").and_then(Value::as_array) else {
            return false;
        };
        if msgs.is_empty() {
            return false;
        }
        for m in msgs {
            let Some(mo) = m.as_object() else {
                return false;
            };
            if !mo.get("id").is_some_and(Value::is_string)
                || !mo.get("text").is_some_and(Value::is_string)
                || !mo
                    .get("role")
                    .and_then(Value::as_str)
                    .is_some_and(|r| matches!(r, "user" | "assistant"))
                || !mo
                    .get("at")
                    .and_then(Value::as_str)
                    .is_some_and(|s| chrono::DateTime::parse_from_rfc3339(s).is_ok())
            {
                return false;
            }
        }
    }
    true
}

async fn merge_remote_history(conn: &mut SqliteConnection, remote_val: &Value) -> Result<()> {
    let Some(threads) = remote_val["threads"].as_array() else {
        return Ok(());
    };
    let now = stamp();
    for t in threads {
        let Some(cid) = t["id"].as_str().filter(|s| !s.is_empty()) else {
            continue;
        };
        let Some(msgs) = t["messages"].as_array() else {
            continue;
        };
        if msgs.is_empty() {
            continue;
        }
        let title = t["title"].as_str().unwrap_or("新对话");
        let pinned_at = t["pinnedAt"].as_str().filter(|s| !s.is_empty());
        let first_at = msgs
            .first()
            .and_then(|m| m["at"].as_str().or_else(|| m["createdAt"].as_str()))
            .unwrap_or(&now);
        let last_at = msgs
            .last()
            .and_then(|m| m["at"].as_str().or_else(|| m["createdAt"].as_str()))
            .unwrap_or(&now);
        let _ = sqlx::query(
            "INSERT INTO assistant_conversations(id, title, pinned_at, created_at, updated_at)
             VALUES (?,?,?,?,?)
             ON CONFLICT(id) DO UPDATE SET
               title = CASE WHEN assistant_conversations.updated_at < excluded.updated_at THEN excluded.title ELSE assistant_conversations.title END,
               pinned_at = COALESCE(excluded.pinned_at, assistant_conversations.pinned_at),
               updated_at = MAX(assistant_conversations.updated_at, excluded.updated_at)",
        )
        .bind(cid)
        .bind(title)
        .bind(pinned_at)
        .bind(first_at)
        .bind(last_at)
        .execute(&mut *conn)
        .await;
        for m in msgs {
            let Some(mid) = m["id"].as_str().filter(|s| !s.is_empty()) else {
                continue;
            };
            let Some(role) = m["role"]
                .as_str()
                .filter(|r| matches!(*r, "user" | "assistant"))
            else {
                continue;
            };
            let text = m["text"].as_str().unwrap_or("");
            let at = m["at"]
                .as_str()
                .or_else(|| m["createdAt"].as_str())
                .unwrap_or(&now);
            let _ = sqlx::query(
                "INSERT OR IGNORE INTO assistant_messages(id, conversation_id, role, text, created_at)
                 VALUES (?,?,?,?,?)",
            )
            .bind(mid)
            .bind(cid)
            .bind(role)
            .bind(text)
            .bind(at)
            .execute(&mut *conn)
            .await;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn v2_sync_conflicts(app: tauri::AppHandle, session: String) -> Result<Vec<Value>> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    let rows = sqlx::query(
        "SELECT id,kind,action,payload,conflict_reason,created_at FROM sync_outbox WHERE status='conflict' ORDER BY created_at DESC",
    )
    .fetch_all(&mut conn)
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<String, _>("id"),
                "kind": r.get::<String, _>("kind"),
                "action": r.get::<String, _>("action"),
                "payload": serde_json::from_str::<Value>(&r.get::<String, _>("payload")).unwrap_or_default(),
                "reason": r.get::<Option<String>, _>("conflict_reason"),
                "createdAt": r.get::<String, _>("created_at"),
            })
        })
        .collect())
}

#[tauri::command]
pub async fn v2_dismiss_conflict(app: tauri::AppHandle, session: String, id: String) -> Result<()> {
    let account = accounts::lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    sqlx::query("DELETE FROM sync_outbox WHERE id=? AND status='conflict'")
        .bind(&id)
        .execute(&mut conn)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

async fn save_setting(conn: &mut SqliteConnection, key: &str, value: &str) -> Result<()> {
    sqlx::query(
        "INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    )
    .bind(key)
    .bind(value)
    .execute(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mobile_memory_payload_conforms_to_mobile_profile_schema_and_detects_malformed() {
        let rows = vec![
            json!({
                "id": "m1",
                "category": "preference",
                "content": "我通常每天早上八点开始深度学习",
                "locked": true,
                "expiresAt": "2027-01-01",
                "createdAt": "2026-12-26T00:00:00.000Z"
            }),
            json!({
                "id": "m2",
                "category": "作息规律",
                "content": "晚上十一点后不安排高强度任务",
                "locked": false,
                "expiresAt": null,
                "createdAt": "2026-12-26T01:00:00.000Z"
            }),
        ];
        let payload = build_mobile_memory_payload(&rows);
        assert!(is_valid_mobile_memory_payload(&payload));
        assert_eq!(payload["auto"], json!(true));
        assert_eq!(payload["items"].as_array().unwrap().len(), 2);
        assert_eq!(payload["meta"][0]["category"], json!("工作偏好"));
        assert_eq!(payload["meta"][0]["expires"], json!("2027-01-01"));
        assert!(payload["meta"][1].get("expires").is_none());

        // Malformed legacy desktop shape must be detected for automatic repair
        let malformed = json!({"items": [{"id": "m1", "content": "test"}]});
        assert!(!is_valid_mobile_memory_payload(&malformed));
    }

    #[test]
    fn mobile_history_payload_conforms_to_store_schema_and_filters_empty_threads() {
        let raw = vec![
            json!({
                "id": "empty-thread",
                "title": "空对话",
                "pinnedAt": null,
                "messages": []
            }),
            json!({
                "id": "conv-1",
                "title": "周复盘",
                "pinnedAt": null,
                "messages": [
                    {"id": "msg-1", "role": "user", "text": "帮我总结本周", "at": "2026-12-26T08:00:00.000Z"},
                    {"id": "msg-2", "role": "assistant", "text": "已完成总结", "createdAt": "2026-12-26T08:00:05.000Z"}
                ]
            }),
        ];
        let payload = build_mobile_history_payload(&raw);
        assert!(is_valid_mobile_history_payload(&payload));
        assert_eq!(payload["activeId"], json!("conv-1"));
        assert_eq!(payload["threads"].as_array().unwrap().len(), 1);
        assert!(payload["threads"][0].get("pinnedAt").is_none());
        assert_eq!(
            payload["threads"][0]["messages"][1]["at"],
            json!("2026-12-26T08:00:05.000Z")
        );

        // Malformed payload (missing activeId, pinnedAt: null, createdAt instead of at) must fail validation
        let malformed = json!({
            "threads": [{
                "id": "conv-1",
                "pinnedAt": null,
                "messages": [{"id": "msg-1", "role": "user", "text": "hi", "createdAt": "2026-12-26T08:00:00Z"}]
            }]
        });
        assert!(!is_valid_mobile_history_payload(&malformed));
    }
}
