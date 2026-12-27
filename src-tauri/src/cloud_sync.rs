use crate::accounts::{self, Result, Session};
use crate::cloud_accounts::{self, Cloud, CloudLink, RefreshOutcome};
use reqwest::{Method, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::Connection;
use std::{
    io::Write,
    path::Path,
    time::{Duration, Instant},
};
use tauri::Manager;
use tokio::sync::Mutex;
use uuid::Uuid;
use zeroize::Zeroizing;

const STATE_FILE: &str = "cloud-sync-v1.json";
const PULL_CURSOR: &str = "cloud-sync-pull-cursor";
const MAX_DOCUMENT_BYTES: usize = 8 * 1024 * 1024;
pub(crate) const CONFLICT: &str =
    "本地和云端各有改动，自动同步已暂停。请先备份本地数据，再决定保留哪份。";

#[derive(Default)]
pub struct CloudSync(Mutex<Option<ActiveAuth>>, Mutex<()>);

struct ActiveAuth {
    scope: String,
    local_uid: String,
    cloud_uid: String,
    access: Option<Zeroizing<String>>,
    refresh: Zeroizing<String>,
    refresh_after: Instant,
    remember: bool,
}

impl CloudSync {
    pub async fn clear_session(&self) {
        *self.0.lock().await = None;
    }

    pub(crate) async fn set_session(
        &self,
        root: &Path,
        origin: &Url,
        local_uid: &str,
        cloud_uid: &str,
        access: Option<Zeroizing<String>>,
        refresh: Zeroizing<String>,
        expires_in: u64,
        remember: bool,
    ) {
        let scope = compute_scope(root, origin, local_uid, cloud_uid);
        let refresh_after = if access.is_some() && expires_in > 60 {
            Instant::now() + Duration::from_secs(expires_in.saturating_sub(60).min(3600))
        } else {
            Instant::now()
        };
        *self.0.lock().await = Some(ActiveAuth {
            scope,
            local_uid: local_uid.to_owned(),
            cloud_uid: cloud_uid.to_owned(),
            access,
            refresh,
            refresh_after,
            remember,
        });
    }

    pub(crate) async fn force_refresh_session(
        &self,
        app: &tauri::AppHandle,
        account: &Session,
        cloud: &Cloud,
        cloud_uid: &str,
    ) -> Result<RefreshOutcome> {
        let scope = compute_scope(&account.root, cloud.origin(), &account.uid, cloud_uid);
        let mut guard = self.0.lock().await;
        let Some(current) = guard.as_mut() else {
            return Ok(RefreshOutcome::Revoked);
        };
        if current.scope != scope
            || current.local_uid != account.uid
            || current.cloud_uid != cloud_uid
        {
            *guard = None;
            return Ok(RefreshOutcome::Revoked);
        }
        match cloud.refresh_session(&current.refresh).await? {
            RefreshOutcome::Revoked => {
                *guard = None;
                Ok(RefreshOutcome::Revoked)
            }
            RefreshOutcome::Valid(session) => {
                if !session.belongs_to(cloud_uid) {
                    *guard = None;
                    return Ok(RefreshOutcome::Revoked);
                }
                if current.remember {
                    accounts::persist_rotated_refresh(app, &account.uid, &session.refresh_token)
                        .await?;
                }
                current.access = Some(session.access_token.clone());
                current.refresh = session.refresh_token.clone();
                current.refresh_after = Instant::now()
                    + Duration::from_secs(session.expires_in.saturating_sub(60).min(3600));
                Ok(RefreshOutcome::Valid(session))
            }
        }
    }

    pub(crate) async fn ensure_access_token(
        &self,
        app: &tauri::AppHandle,
        account: &Session,
        cloud: &Cloud,
        cloud_uid: &str,
    ) -> Result<Zeroizing<String>> {
        let scope = compute_scope(&account.root, cloud.origin(), &account.uid, cloud_uid);
        {
            let guard = self.0.lock().await;
            if let Some(current) = guard.as_ref() {
                if current.scope == scope
                    && current.local_uid == account.uid
                    && current.cloud_uid == cloud_uid
                    && current.refresh_after > Instant::now()
                {
                    if let Some(access) = current.access.as_ref() {
                        return Ok(access.clone());
                    }
                }
            }
        }
        match self
            .force_refresh_session(app, account, cloud, cloud_uid)
            .await?
        {
            RefreshOutcome::Valid(session) => Ok(session.access_token),
            RefreshOutcome::Revoked => {
                account.mark_ended();
                Err(accounts::SESSION_EXPIRED.into())
            }
        }
    }

    pub(crate) async fn invalidate_cached_access(&self, local_uid: &str) {
        let mut guard = self.0.lock().await;
        if let Some(current) = guard.as_mut().filter(|c| c.local_uid == local_uid) {
            current.access = None;
            current.refresh_after = Instant::now();
        }
    }

    pub(crate) async fn current_access_for_logout(
        &self,
        local_uid: &str,
    ) -> Option<Zeroizing<String>> {
        let guard = self.0.lock().await;
        guard
            .as_ref()
            .filter(|c| c.local_uid == local_uid)
            .and_then(|c| c.access.clone())
    }
}

#[derive(Deserialize, Serialize)]
struct SyncState {
    scope: String,
    enabled: bool,
    #[serde(default)]
    automatic: bool,
    saved: Option<SyncedVersion>,
    pending: Option<PendingWrite>,
}

#[derive(Deserialize, Serialize)]
struct SyncedVersion {
    revision: i64,
    write_id: String,
    hash: String,
    synced_at: String,
}

#[derive(Deserialize, Serialize)]
struct PendingWrite {
    write_id: String,
    hash: String,
}

#[derive(Deserialize, Serialize)]
struct PullCursor {
    scope: String,
    saved: SyncedVersion,
}

#[derive(Deserialize)]
struct Receipt {
    revision: i64,
    write_id: String,
    synced_at: String,
}

#[derive(Serialize)]
pub struct SyncStatus {
    phase: &'static str,
    enabled: bool,
    synced_at: Option<String>,
    local_changed: bool,
}

struct Target {
    link: CloudLink,
    scope: String,
}

pub(crate) fn compute_scope(root: &Path, origin: &Url, local_uid: &str, cloud_uid: &str) -> String {
    format!(
        "{:x}",
        Sha256::digest(format!(
            "{}\n{}\n{}\n{}",
            root.display(),
            origin,
            local_uid,
            cloud_uid
        ))
    )
}

fn target(account: &Session) -> Result<Option<Target>> {
    let Some((origin, _)) = cloud_accounts::config() else {
        return Ok(None);
    };
    Ok(
        cloud_accounts::read_link(&account.dir, &account.uid)?.map(|link| Target {
            scope: compute_scope(&account.root, &origin, &account.uid, &link.cloud_user_id),
            link,
        }),
    )
}

impl SyncState {
    fn load(dir: &Path, scope: &str) -> Result<Self> {
        let error = "无法读取此账户的云端同步设置";
        match std::fs::read(dir.join(STATE_FILE)) {
            Ok(bytes) => {
                let state: Self = serde_json::from_slice(&bytes).map_err(|_| error)?;
                if state.scope != scope {
                    return Err("同步记录与当前云端身份不符，已暂停同步以保护数据".into());
                }
                Ok(state)
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Self {
                scope: scope.to_owned(),
                enabled: false,
                automatic: false,
                saved: None,
                pending: None,
            }),
            Err(_) => Err(error.into()),
        }
    }

    fn persist(&self, dir: &Path) -> Result<()> {
        let message = "无法保存本机同步状态";
        let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|_| message)?;
        serde_json::to_writer(&mut file, self).map_err(|_| message)?;
        file.flush()
            .and_then(|_| file.as_file().sync_all())
            .map_err(|_| message)?;
        file.persist(dir.join(STATE_FILE)).map_err(|_| message)?;
        Ok(())
    }

    fn revision(&self) -> i64 {
        self.saved.as_ref().map_or(0, |saved| saved.revision)
    }

    fn acknowledge(&mut self, receipt: Receipt) -> Result<()> {
        let pending = self.pending.as_ref().ok_or(CONFLICT)?;
        if receipt.write_id != pending.write_id
            || self.revision().checked_add(1) != Some(receipt.revision)
        {
            return Err(CONFLICT.into());
        }
        self.saved = Some(SyncedVersion {
            revision: receipt.revision,
            write_id: receipt.write_id,
            hash: pending.hash.clone(),
            synced_at: receipt.synced_at,
        });
        self.pending = None;
        Ok(())
    }

    fn status(&self, phase: &'static str) -> SyncStatus {
        SyncStatus {
            phase,
            enabled: self.enabled && self.automatic,
            synced_at: self.saved.as_ref().map(|v| v.synced_at.clone()),
            local_changed: false,
        }
    }
}

fn unavailable() -> SyncStatus {
    SyncStatus {
        phase: if cloud_accounts::config().is_some() {
            "unlinked"
        } else {
            "unconfigured"
        },
        enabled: false,
        synced_at: None,
        local_changed: false,
    }
}

pub(crate) fn is_empty_document(document: &Value) -> bool {
    ["projects", "stages", "tasks", "schedules", "events"]
        .iter()
        .all(|table| {
            document
                .get(*table)
                .and_then(Value::as_array)
                .is_some_and(Vec::is_empty)
        })
}

const LEGACY_V1_TABLES: &[(&str, &[&str])] = &[
    (
        "projects",
        &[
            "id",
            "title",
            "notes",
            "archived_at",
            "created_at",
            "updated_at",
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
            "project_id",
            "stage_id",
            "title",
            "notes",
            "priority",
            "status",
            "due_date",
            "due_time",
            "completed_at",
            "archived_at",
            "created_at",
            "updated_at",
        ],
    ),
    (
        "schedules",
        &[
            "id",
            "title",
            "notes",
            "date",
            "period",
            "start_time",
            "end_time",
            "task_id",
            "completed_at",
            "created_at",
            "updated_at",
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

fn legacy_v1_hash(document: &Value) -> Result<String> {
    let mut projected = json!({});
    for (table, fields) in LEGACY_V1_TABLES {
        let rows = document[*table]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        projected[*table] = Value::Array(
            rows.iter()
                .map(|row| {
                    let mut record = json!({});
                    for field in *fields {
                        record[*field] = row[*field].clone();
                    }
                    record
                })
                .collect(),
        );
    }
    document_hash(&projected)
}

fn may_pull(state: &SyncState, document: &Value, hash: &str) -> bool {
    state.saved.as_ref().map_or_else(
        || is_empty_document(document),
        |saved| {
            saved.hash == hash || legacy_v1_hash(document).is_ok_and(|legacy| saved.hash == legacy)
        },
    )
}

#[tauri::command]
pub async fn cloud_sync_status(app: tauri::AppHandle, session: String) -> Result<SyncStatus> {
    let account = accounts::lease(&app, &session).await?;
    let Some(target) = target(&account)? else {
        return Ok(unavailable());
    };
    let state = SyncState::load(&account.dir, &target.scope)?;
    let phase = if state.enabled && state.automatic {
        "ready"
    } else {
        "disabled"
    };
    Ok(state.status(phase))
}

#[tauri::command]
pub async fn cloud_sync_set_enabled(
    app: tauri::AppHandle,
    session: String,
    enabled: bool,
) -> Result<SyncStatus> {
    let account = accounts::lease(&app, &session).await?;
    let Some(target) = target(&account)? else {
        return Ok(unavailable());
    };
    let service = app.state::<CloudSync>();
    let _operation = service.1.lock().await;
    let mut state = SyncState::load(&account.dir, &target.scope)?;
    state.enabled = enabled;
    state.automatic = enabled;
    state.persist(&account.dir)?;
    Ok(state.status(if enabled { "ready" } else { "disabled" }))
}

fn document_hash(document: &Value) -> Result<String> {
    let bytes = serde_json::to_vec(document).map_err(|_| "无法编码工作台数据")?;
    if bytes.len() > MAX_DOCUMENT_BYTES {
        return Err("工作台数据超过 8 MB，无法同步".into());
    }
    Ok(format!("{:x}", Sha256::digest(&bytes)))
}

struct LocalWorkspace {
    document: Value,
    hash: String,
    pull_cursor: Option<PullCursor>,
}

fn part_id(id: &str, count: usize, index: usize) -> String {
    format!("{}8{}{:03x}{:03x}", &id[..14], &id[15..30], count, index)
}

fn add_days_ymd(date: &str, days: i64) -> Option<String> {
    let d = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()?;
    let next = d.checked_add_signed(chrono::Duration::days(days))?;
    Some(next.format("%Y-%m-%d").to_string())
}

pub(crate) fn split_spans(rows: &[Value]) -> Result<Vec<Value>> {
    let mut ids: std::collections::HashSet<String> = rows
        .iter()
        .filter_map(|r| r["id"].as_str().map(str::to_owned))
        .collect();
    let mut out = Vec::with_capacity(rows.len());
    for s in rows {
        let Some(end_date) = s
            .get("end_date")
            .and_then(Value::as_str)
            .filter(|v| !v.is_empty())
        else {
            let mut clean = s.clone();
            if let Some(obj) = clean.as_object_mut() {
                obj.remove("end_date");
            }
            out.push(clean);
            continue;
        };
        let id = s["id"].as_str().unwrap_or("");
        if id.len() < 36 || id.as_bytes()[14] == b'8' {
            return Err("此分段已单独修改，请新建跨天日程".into());
        }
        let date = s["date"].as_str().unwrap_or("");
        let d0 = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
            .map_err(|_| "跨天日程开始日期无效")?;
        let d1 = chrono::NaiveDate::parse_from_str(end_date, "%Y-%m-%d")
            .map_err(|_| "跨天日程结束日期无效")?;
        let count = (d1 - d0).num_days();
        if count < 1 || count > 366 {
            return Err("单条跨天日程最长支持 366 天".into());
        }
        let count = count as usize;
        let end_time = s["end_time"].as_str();
        for index in 0..=count {
            let mut row = s.clone();
            if let Some(obj) = row.as_object_mut() {
                obj.remove("end_date");
            }
            let pid = if index == 0 {
                id.to_owned()
            } else {
                let p = part_id(id, count, index);
                if !ids.insert(p.clone()) {
                    return Err("跨天日程已发生变更，请重新核对".into());
                }
                p
            };
            row["id"] = json!(pid);
            row["date"] = json!(add_days_ymd(date, index as i64).ok_or("跨天日期计算失败")?);
            row["start_time"] = if index == 0 {
                s["start_time"].clone()
            } else {
                json!("00:00")
            };
            row["end_time"] = if index == count && end_time != Some("00:00") {
                s["end_time"].clone()
            } else {
                Value::Null
            };
            out.push(row);
        }
    }
    Ok(out)
}

pub(crate) fn join_spans(rows: &[Value]) -> Vec<Value> {
    let mut by_id = std::collections::HashMap::<&str, &Value>::new();
    let mut starts = std::collections::HashMap::<String, usize>::new();
    for s in rows {
        if let Some(id) = s["id"].as_str() {
            by_id.insert(id, s);
            if id.len() == 36 && id.as_bytes()[14] == b'8' && id.ends_with("001") {
                if let Ok(count) = usize::from_str_radix(&id[30..33], 16) {
                    starts.insert(id[..30].to_owned(), count);
                }
            }
        }
    }
    if starts.is_empty() {
        return rows.to_vec();
    }
    let mut used = std::collections::HashSet::<String>::new();
    let mut joined = std::collections::HashMap::<String, Value>::new();
    for s in rows {
        let id = s["id"].as_str().unwrap_or("");
        if s["period"].as_str() != Some("exact")
            || !s["end_time"].is_null()
            || id.len() != 36
            || id.as_bytes()[14] == b'8'
        {
            continue;
        }
        let prefix = part_id(id, 0, 0);
        let Some(&count) = starts.get(&prefix[..30]) else {
            continue;
        };
        if count == 0 || count > 366 {
            continue;
        }
        let date = s["date"].as_str().unwrap_or("");
        let mut parts = Vec::with_capacity(count);
        for i in 1..=count {
            let pid = part_id(id, count, i);
            let Some(&p) = by_id.get(pid.as_str()) else {
                break;
            };
            let expected_date = add_days_ymd(date, i as i64).unwrap_or_default();
            if used.contains(&pid)
                || p["date"].as_str() != Some(expected_date.as_str())
                || p["start_time"].as_str() != Some("00:00")
                || p["period"].as_str() != Some("exact")
                || (i < count && !p["end_time"].is_null())
                || p["title"] != s["title"]
                || p["notes"] != s["notes"]
                || p["created_at"] != s["created_at"]
                || p["updated_at"] != s["updated_at"]
                || p["task_id"] != s["task_id"]
                || p["completed_at"] != s["completed_at"]
            {
                break;
            }
            parts.push(p);
        }
        if parts.len() != count {
            continue;
        }
        let last = parts[count - 1];
        for p in &parts {
            if let Some(pid) = p["id"].as_str() {
                used.insert(pid.to_owned());
            }
        }
        let mut merged = s.clone();
        merged["end_date"] = last["date"].clone();
        merged["end_time"] = if last["end_time"].is_null() {
            json!("00:00")
        } else {
            last["end_time"].clone()
        };
        joined.insert(id.to_owned(), merged);
    }
    rows.iter()
        .filter(|s| !s["id"].as_str().is_some_and(|id| used.contains(id)))
        .map(|s| {
            s["id"]
                .as_str()
                .and_then(|id| joined.get(id))
                .cloned()
                .unwrap_or_else(|| s.clone())
        })
        .collect()
}

async fn local_document(dir: &Path) -> Result<Option<LocalWorkspace>> {
    let mut conn = crate::workspace::open(&dir.join("workbench.db"), false, true).await?;
    let mut tx = conn.begin().await.map_err(|_| "无法读取工作台数据")?;
    let mut document = crate::assistant_operations::load(&mut tx).await?;
    if crate::sample_backup(&mut tx).await?.is_some() || crate::has_sample_records(&document) {
        return Ok(None);
    }
    // Split cross-day schedules into cloud-compatible per-day rows with UUIDv8 continuation IDs.
    if let Some(schedules) = document["schedules"].as_array() {
        let mut split = split_spans(schedules)?;
        split.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
        document["schedules"] = Value::Array(split);
    }
    let cursor: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key=?")
        .bind(PULL_CURSOR)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|_| "无法读取下载版本")?;
    let pull_cursor = cursor
        .as_deref()
        .map(serde_json::from_str)
        .transpose()
        .map_err(|_| "无法读取下载版本")?;
    tx.commit().await.map_err(|_| "无法读取工作台数据")?;
    let hash = document_hash(&document)?;
    Ok(Some(LocalWorkspace {
        document,
        hash,
        pull_cursor,
    }))
}

#[derive(Deserialize)]
struct RemoteWorkspace {
    local_user_id: String,
    workspace: Value,
}

async fn pull(
    account: &Session,
    cloud: &Cloud,
    token: &str,
    target: &Target,
    state: &mut SyncState,
    receipt: &Receipt,
) -> Result<SyncStatus> {
    let response = cloud_accounts::send(
        cloud
            .request(
                Method::GET,
                "/rest/v1/workbench_workspace_snapshots",
                Some(token),
            )
            .query(&[
                ("owner_id", format!("eq.{}", target.link.cloud_user_id)),
                ("write_id", format!("eq.{}", receipt.write_id)),
                ("revision", format!("eq.{}", receipt.revision)),
                ("select", "local_user_id,workspace".into()),
            ]),
    )
    .await?;
    let mut rows: Vec<RemoteWorkspace> = cloud_accounts::read(response).await?;
    if rows.len() != 1 || rows[0].local_user_id != target.link.local_user_id {
        return Err(CONFLICT.into());
    }
    let remote = rows.remove(0).workspace;
    let invalid = "云端快照格式或关联不完整，本地数据保留";
    let mut incoming = json!({"format":"local-workbench","version":1});
    for (table, _) in crate::TABLES {
        incoming[*table] = remote[*table].clone();
    }
    crate::validate_snapshot(&incoming).map_err(|_| invalid)?;
    // PostgreSQL jsonb has its own key order. Match the local serializer, including nullable fields.
    let mut normalized = json!({});
    for (table, fields) in crate::TABLES {
        let rows = incoming[*table].as_array_mut().ok_or(invalid)?;
        rows.sort_by(|left, right| left["id"].as_str().cmp(&right["id"].as_str()));
        normalized[*table] = Value::Array(
            rows.iter()
                .map(|row| {
                    let mut record = json!({});
                    for field in *fields {
                        if *table == "schedules" && *field == "end_date" && row[*field].is_null() {
                            continue;
                        }
                        if *table == "schedules" && matches!(*field, "place" | "address") {
                            record[*field] = json!(row[*field].as_str().unwrap_or(""));
                        } else {
                            record[*field] = row[*field].clone();
                        }
                    }
                    record
                })
                .collect(),
        );
    }
    if crate::has_sample_records(&normalized) {
        return Err("检测到旧版上传的示例快照，自动同步已暂停".into());
    }
    let mut joined_for_db = normalized.clone();
    if let Some(schedules) = normalized["schedules"].as_array() {
        joined_for_db["schedules"] = Value::Array(join_spans(schedules));
    }
    joined_for_db["format"] = json!("local-workbench");
    joined_for_db["version"] = json!(1);
    for (table, _) in crate::TABLES {
        for row in crate::assistant_operations::rows(&joined_for_db, table) {
            crate::assistant_operations::validate_workspace(table, row, &joined_for_db).map_err(
                |reason| format!("云端快照校验未通过（{table}）：{reason}；本地数据已保留"),
            )?;
        }
    }
    let hash = document_hash(&normalized)?;
    let mut conn = account.connect().await?;
    let mut tx = conn
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(|_| invalid)?;
    let mut local = crate::assistant_operations::load(&mut tx).await?;
    if crate::sample_backup(&mut tx).await?.is_some() || crate::has_sample_records(&local) {
        return Ok(state.status("sample"));
    }
    let mut local_for_hash = local.clone();
    if let Some(schedules) = local_for_hash["schedules"].as_array() {
        let mut split = split_spans(schedules).map_err(|_| invalid)?;
        split.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
        local_for_hash["schedules"] = Value::Array(split);
    }
    let local_hash = document_hash(&local_for_hash)?;
    let changed = local_hash != hash;
    if changed {
        if !may_pull(state, &local_for_hash, &local_hash) {
            return Err(CONFLICT.into());
        }
        if !is_empty_document(&local) {
            local["format"] = json!("local-workbench");
            local["version"] = json!(1);
            local["exported_at"] = json!(chrono::Utc::now().to_rfc3339());
            crate::save_restore_backup(&account.dir, &local)
                .map_err(|_| "无法备份本地工作台，已暂停读取云端数据")?;
        }
        crate::replace_rows(&mut tx, &joined_for_db)
            .await
            .map_err(|_| invalid)?;
    }
    let cursor = PullCursor {
        scope: target.scope.clone(),
        saved: SyncedVersion {
            revision: receipt.revision,
            write_id: receipt.write_id.clone(),
            hash,
            synced_at: receipt.synced_at.clone(),
        },
    };
    sqlx::query("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .bind(PULL_CURSOR)
        .bind(serde_json::to_string(&cursor).map_err(|_| invalid)?)
        .execute(&mut *tx)
        .await
        .map_err(|_| invalid)?;
    tx.commit().await.map_err(|_| invalid)?;
    state.saved = Some(cursor.saved);
    state.pending = None;
    state.persist(&account.dir)?;
    let mut status = state.status("ready");
    status.local_changed = changed;
    Ok(status)
}

async fn synchronize(
    app: &tauri::AppHandle,
    account: &Session,
    service: &CloudSync,
) -> Result<SyncStatus> {
    let Some(target) = target(account)? else {
        return Ok(unavailable());
    };
    let mut state = SyncState::load(&account.dir, &target.scope)?;
    if !state.enabled || !state.automatic {
        return Ok(state.status("disabled"));
    }
    let Some(LocalWorkspace {
        document,
        hash,
        pull_cursor,
    }) = local_document(&account.dir).await?
    else {
        return Ok(state.status("sample"));
    };
    if let Some(cursor) = pull_cursor {
        if cursor.scope != target.scope {
            return Err(CONFLICT.into());
        }
        if cursor.saved.revision > state.revision() {
            state.saved = Some(cursor.saved);
            state.pending = None;
        }
    }
    let cloud = Cloud::load()?;
    let mut token = service
        .ensure_access_token(app, account, &cloud, &target.link.cloud_user_id)
        .await?;

    let mut response = cloud_accounts::send(
        cloud
            .request(
                Method::GET,
                "/rest/v1/workbench_workspace_snapshots",
                Some(&token),
            )
            .query(&[
                ("owner_id", format!("eq.{}", target.link.cloud_user_id)),
                ("select", "revision,write_id,synced_at".into()),
            ]),
    )
    .await?;
    if response.status() == StatusCode::UNAUTHORIZED {
        service.invalidate_cached_access(&account.uid).await;
        token = service
            .ensure_access_token(app, account, &cloud, &target.link.cloud_user_id)
            .await?;
        response = cloud_accounts::send(
            cloud
                .request(
                    Method::GET,
                    "/rest/v1/workbench_workspace_snapshots",
                    Some(&token),
                )
                .query(&[
                    ("owner_id", format!("eq.{}", target.link.cloud_user_id)),
                    ("select", "revision,write_id,synced_at".into()),
                ]),
        )
        .await?;
    }
    let mut remote: Vec<Receipt> = cloud_accounts::read(response).await?;
    if remote.len() > 1 {
        return Err(CONFLICT.into());
    }
    match remote.first() {
        Some(receipt) if receipt.revision > state.revision() => {
            let committed_pending = state.pending.as_ref().is_some_and(|pending| {
                pending.write_id == receipt.write_id
                    && state.revision().checked_add(1) == Some(receipt.revision)
            });
            if committed_pending {
                state.acknowledge(remote.pop().ok_or(CONFLICT)?)?;
                state.persist(&account.dir)?;
            } else {
                return pull(account, &cloud, &token, &target, &mut state, receipt).await;
            }
        }
        Some(receipt)
            if !state.saved.as_ref().is_some_and(|saved| {
                saved.revision == receipt.revision && saved.write_id == receipt.write_id
            }) =>
        {
            return Err(CONFLICT.into());
        }
        None if state.saved.is_some() => return Err(CONFLICT.into()),
        None if is_empty_document(&document) => return Ok(state.status("ready")),
        _ => {}
    }
    if state.pending.is_none()
        && state.saved.as_ref().is_some_and(|value| {
            value.hash == hash || legacy_v1_hash(&document).is_ok_and(|legacy| value.hash == legacy)
        })
    {
        if let Some(saved) = state.saved.as_mut() {
            if saved.hash != hash {
                saved.hash = hash;
                let _ = state.persist(&account.dir);
            }
        }
        return Ok(state.status("ready"));
    }
    if !state
        .pending
        .as_ref()
        .is_some_and(|pending| pending.hash == hash)
    {
        state.pending = Some(PendingWrite {
            write_id: Uuid::new_v4().to_string(),
            hash,
        });
        state.persist(&account.dir)?;
    }
    let pending = state.pending.as_ref().expect("recorded pending upload");
    let response = cloud_accounts::send(
        cloud
            .request(
                Method::POST,
                "/rest/v1/rpc/workbench_publish_workspace",
                Some(&token),
            )
            .json(&json!({
                "source_id": target.link.local_user_id,
                "base_revision": state.revision(),
                "submission_id": pending.write_id,
                "document": document,
            })),
    )
    .await?;
    if !response.status().is_success() {
        let status = response.status();
        if status == StatusCode::UNAUTHORIZED {
            service.invalidate_cached_access(&account.uid).await;
            let _ = service
                .ensure_access_token(app, account, &cloud, &target.link.cloud_user_id)
                .await?;
            return Err("云端会话已刷新，请重试同步".into());
        }
        let body: Value = response.json().await.unwrap_or_default();
        return Err(match body["code"].as_str() {
            Some("40001") => CONFLICT,
            Some("42501") => "当前会话无权同步该工作空间，请使用密码重新登录",
            Some("23514") => "云端拒绝了数据格式或大小，请检查本地数据",
            _ => "无法上传到云端，请检查网络和同步服务",
        }
        .into());
    }
    let mut result: Vec<Receipt> = cloud_accounts::read(response).await?;
    if result.len() != 1 {
        return Err("云端未返回有效同步版本".into());
    }
    state.acknowledge(result.remove(0))?;
    state.persist(&account.dir)?;
    Ok(state.status("ready"))
}

#[tauri::command]
pub async fn cloud_sync_upload(app: tauri::AppHandle, session: String) -> Result<SyncStatus> {
    let account = accounts::lease(&app, &session).await?;
    let local_uid = account.uid.clone();
    let service = app.state::<CloudSync>();
    let mut ended = account.cancellation();
    let outcome = tokio::select! {
        biased;
        result = async {
            let _operation = service.1.lock().await;
            synchronize(&app, &account, &service).await
        } => result,
        _ = ended.wait_for(|ended| *ended) => Err("本地账户已退出".into()),
    };
    drop(account);
    if outcome
        .as_ref()
        .err()
        .is_some_and(|e| e == accounts::SESSION_EXPIRED)
    {
        accounts::revoke_active_session(
            &app,
            &local_uid,
            "登录状态已失效或已在其他设备更新密码，请重新登录",
        )
        .await;
    }
    outcome
}

#[tauri::command]
pub async fn cloud_sync_resolve(
    app: tauri::AppHandle,
    session: String,
    choice: String,
) -> Result<SyncStatus> {
    if !matches!(choice.as_str(), "local" | "remote") {
        return Err("请选择保留本地或保留云端".into());
    }
    let account = accounts::lease(&app, &session).await?;
    let service = app.state::<CloudSync>();
    let _operation = service.1.lock().await;
    let Some(target) = target(&account)? else {
        return Ok(unavailable());
    };
    let mut state = SyncState::load(&account.dir, &target.scope)?;
    let cloud = Cloud::load()?;
    let token = service
        .ensure_access_token(&app, &account, &cloud, &target.link.cloud_user_id)
        .await?;
    let response = cloud_accounts::send(
        cloud
            .request(
                Method::GET,
                "/rest/v1/workbench_workspace_snapshots",
                Some(&token),
            )
            .query(&[
                ("owner_id", format!("eq.{}", target.link.cloud_user_id)),
                ("select", "revision,write_id,synced_at".into()),
            ]),
    )
    .await?;
    let mut remote: Vec<Receipt> = cloud_accounts::read(response).await?;
    let Some(receipt) = remote.pop() else {
        return synchronize(&app, &account, &service).await;
    };
    let Some(LocalWorkspace { document, hash, .. }) = local_document(&account.dir).await? else {
        return Ok(state.status("sample"));
    };
    // Always save a safety backup of local state before resolving any conflict.
    if !is_empty_document(&document) {
        let mut backup = document.clone();
        backup["format"] = json!("local-workbench");
        backup["version"] = json!(1);
        backup["exported_at"] = json!(chrono::Utc::now().to_rfc3339());
        let _ = crate::save_restore_backup(&account.dir, &backup);
    }
    if choice == "remote" {
        // Force pull remote by aligning saved hash with local_hash so may_pull accepts it.
        state.saved = Some(SyncedVersion {
            revision: 0,
            write_id: receipt.write_id.clone(),
            hash,
            synced_at: receipt.synced_at.clone(),
        });
        state.pending = None;
        let status = pull(&account, &cloud, &token, &target, &mut state, &receipt).await?;
        state.persist(&account.dir)?;
        return Ok(status);
    }
    // choice == "local": publish local on top of current remote revision.
    let write_id = Uuid::new_v4().to_string();
    state.saved = Some(SyncedVersion {
        revision: receipt.revision,
        write_id: receipt.write_id,
        hash: String::new(),
        synced_at: receipt.synced_at,
    });
    state.pending = Some(PendingWrite {
        write_id: write_id.clone(),
        hash,
    });
    state.persist(&account.dir)?;
    let response = cloud_accounts::send(
        cloud
            .request(
                Method::POST,
                "/rest/v1/rpc/workbench_publish_workspace",
                Some(&token),
            )
            .json(&json!({
                "source_id": target.link.local_user_id,
                "base_revision": state.revision(),
                "submission_id": write_id,
                "document": document,
            })),
    )
    .await?;
    if !response.status().is_success() {
        return Err("冲突解决上传失败，请稍后重试".into());
    }
    let mut result: Vec<Receipt> = cloud_accounts::read(response).await?;
    if result.len() != 1 {
        return Err("云端未返回有效同步版本".into());
    }
    state.acknowledge(result.remove(0))?;
    state.persist(&account.dir)?;
    Ok(state.status("ready"))
}

#[tauri::command]
pub async fn cloud_recycle(
    app: tauri::AppHandle,
    session: String,
    command: String,
    tickets: Vec<String>,
) -> Result<Value> {
    if !matches!(command.as_str(), "list" | "restore" | "purge") || tickets.len() > 250 {
        return Err("无效的回收站操作".into());
    }
    let account = accounts::lease(&app, &session).await?;
    let service = app.state::<CloudSync>();
    let _operation = service.1.lock().await;
    if synchronize(&app, &account, &service).await?.phase != "ready" {
        return Err("请先启用自动同步并退出示例模式".into());
    }
    let target = target(&account)?.ok_or("未关联云端账户")?;
    let cloud = Cloud::load()?;
    let token = service
        .ensure_access_token(&app, &account, &cloud, &target.link.cloud_user_id)
        .await?;
    let response = cloud_accounts::send(
        cloud
            .request(Method::POST, "/rest/v1/rpc/workbench_bin", Some(&token))
            .json(&json!({"command":command,"tickets":tickets})),
    )
    .await?;
    if !response.status().is_success() {
        return Err("操作未完成，请刷新并检查重复记录、关联项目和阶段".into());
    }
    cloud_accounts::read(response).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn document_contains_only_business_records_from_the_selected_workspace() {
        let selected = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        for (dir, title) in [(&selected, "selected project"), (&other, "other project")] {
            let mut conn = crate::workspace::open(&dir.path().join("workbench.db"), true, false)
                .await
                .unwrap();
            crate::workspace::MIGRATOR
                .run_direct(&mut conn)
                .await
                .unwrap();
            sqlx::query("INSERT INTO projects (id,title,created_at,updated_at) VALUES ('test',?,'test','test')")
                .bind(title)
                .execute(&mut conn)
                .await
                .unwrap();
            sqlx::query("INSERT INTO settings VALUES ('private-key','private-value')")
                .execute(&mut conn)
                .await
                .unwrap();
        }

        let LocalWorkspace { document, hash, .. } =
            local_document(selected.path()).await.unwrap().unwrap();
        let other_hash = local_document(other.path()).await.unwrap().unwrap().hash;
        assert_eq!(document["projects"][0]["title"], "selected project");
        for table in ["stages", "tasks", "schedules", "events"] {
            assert_eq!(document[table], json!([]));
        }
        assert_eq!(document.as_object().unwrap().len(), 5);
        assert!(!is_empty_document(&document));
        assert_ne!(hash, other_hash);
        assert_eq!(
            hash,
            local_document(selected.path()).await.unwrap().unwrap().hash
        );
    }

    #[test]
    fn fresh_empty_local_can_pull_and_divergent_documents_cannot() {
        let dir = tempfile::tempdir().unwrap();
        let fresh = SyncState::load(dir.path(), "account-scope").unwrap();
        let empty = json!({
            "projects": [], "stages": [], "tasks": [], "schedules": [], "events": [],
        });
        let mut edited = empty.clone();
        edited["tasks"] = json!([{"id":"t1"}]);
        assert!(may_pull(&fresh, &empty, "empty"));
        assert!(!may_pull(&fresh, &edited, "different"));

        let mut known = fresh;
        known.saved = Some(SyncedVersion {
            revision: 1,
            write_id: "test".into(),
            hash: "known".into(),
            synced_at: "2026-12-02".into(),
        });
        assert!(may_pull(&known, &edited, "known"));
        assert!(!may_pull(&known, &empty, "empty"));
    }

    #[test]
    fn recovery_acknowledges_only_the_pending_write() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = SyncState::load(dir.path(), "account-scope").unwrap();
        assert!(!state.enabled);
        state.enabled = true;
        state.pending = Some(PendingWrite {
            write_id: "ours".into(),
            hash: "snapshot-hash".into(),
        });
        state.persist(dir.path()).unwrap();
        let mut state = SyncState::load(dir.path(), "account-scope").unwrap();
        assert!(state.enabled);

        let receipt = |revision, write_id: &str| Receipt {
            revision,
            write_id: write_id.into(),
            synced_at: "2026-12-02T00:00:00Z".into(),
        };
        assert!(state.acknowledge(receipt(1, "someone-else")).is_err());
        assert!(state.acknowledge(receipt(2, "ours")).is_err());
        assert_eq!(state.revision(), 0);
        assert!(state.pending.is_some());

        state.acknowledge(receipt(1, "ours")).unwrap();
        state.enabled = false;
        state.persist(dir.path()).unwrap();
        assert!(SyncState::load(dir.path(), "another-account").is_err());
        let saved = SyncState::load(dir.path(), "account-scope").unwrap();
        assert!(!saved.enabled);
        assert_eq!(saved.revision(), 1);
        assert!(saved.pending.is_none());
        assert_eq!(saved.saved.unwrap().hash, "snapshot-hash");
    }

    #[tokio::test]
    async fn mobile_revision_imports_linked_rows_and_the_following_revision_removes_them() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = crate::workspace::open(&dir.path().join("workbench.db"), true, false)
            .await
            .unwrap();
        crate::workspace::MIGRATOR
            .run_direct(&mut conn)
            .await
            .unwrap();
        let project = Uuid::new_v4().to_string();
        let stage = Uuid::new_v4().to_string();
        let task = Uuid::new_v4().to_string();
        let schedule = Uuid::new_v4().to_string();
        let event = Uuid::new_v4().to_string();
        let timestamp = "2026-12-04T08:00:00.000Z";
        let date = "2026-12-04";
        let mut snapshot = json!({
            "format": "local-workbench", "version": 1,
            "projects": [{"id":project, "title":"Phone project", "notes":"",
                "created_at":timestamp, "updated_at":timestamp, "archived_at":null}],
            "stages": [{"id":stage, "project_id":project, "title":"First stage",
                "start_date":date, "end_date":date, "created_at":timestamp, "updated_at":timestamp}],
            "tasks": [{"id":task, "project_id":project, "stage_id":stage, "title":"Phone task",
                "notes":"", "status":"todo", "priority":"high", "due_date":date, "due_time":"13:30",
                "tint":"#2f5d8a", "urgency":"urgent", "estimated_minutes":"45",
                "created_at":timestamp, "updated_at":timestamp, "archived_at":null}],
            "schedules": [{"id":schedule, "task_id":task, "title":"Phone schedule", "notes":"",
                "date":date, "end_date":null, "period":"exact", "start_time":"11:00", "end_time":"12:00",
                "reminder":null, "tint":"#2e8b7a", "series_id":null, "repeat_stop":null, "snoozed":null,
                "place":"图书馆", "address":"二楼自习区", "leave_minutes":"15", "alerts":"15,5",
                "created_at":timestamp, "updated_at":timestamp, "completed_at":timestamp}],
            "events": [{"id":event, "title":"Day off", "notes":"", "kind":"rest", "date":date,
                "created_at":timestamp, "updated_at":timestamp}]
        });
        for revision in 1..=2 {
            crate::validate_snapshot(&snapshot).unwrap();
            for (table, _) in crate::TABLES {
                for row in crate::assistant_operations::rows(&snapshot, table) {
                    crate::assistant_operations::validate_workspace(table, row, &snapshot).unwrap();
                }
            }
            let mut tx = conn.begin().await.unwrap();
            crate::replace_rows(&mut tx, &snapshot).await.unwrap();
            let local = crate::assistant_operations::load(&mut tx).await.unwrap();
            tx.commit().await.unwrap();
            for (table, _) in crate::TABLES {
                assert_eq!(local[*table], snapshot[*table]);
            }
            if revision == 1 {
                assert_eq!(local["tasks"][0]["status"], "todo");
                assert_eq!(local["tasks"][0]["urgency"], "urgent");
                assert_eq!(local["tasks"][0]["estimated_minutes"], "45");
                assert_eq!(local["schedules"][0]["place"], "图书馆");
                assert_eq!(local["schedules"][0]["leave_minutes"], "15");
                snapshot["tasks"] = json!([]);
                snapshot["schedules"] = json!([]);
            }
        }
    }

    #[test]
    fn split_and_join_spans_round_trip_cross_day_schedules() {
        let id = "11111111-1111-4111-8111-111111111111";
        let ts = "2026-12-25T10:00:00.000Z";
        let cross = json!({
            "id": id,
            "task_id": null,
            "title": "计网夜读",
            "date": "2026-12-25",
            "end_date": "2026-12-26",
            "period": "exact",
            "start_time": "22:33",
            "end_time": "00:33",
            "notes": "复习传输层",
            "created_at": ts,
            "updated_at": ts,
            "completed_at": null,
            "reminder": null,
            "tint": "#2f5d8a",
            "series_id": null,
            "repeat_stop": null,
            "snoozed": null,
            "place": "宿舍",
            "address": "",
            "leave_minutes": null,
            "alerts": "15"
        });
        let split = split_spans(&[cross]).unwrap();
        assert_eq!(split.len(), 2);
        assert!(split[0].get("end_date").is_none());
        assert_eq!(split[0]["date"], "2026-12-25");
        assert_eq!(split[0]["start_time"], "22:33");
        assert!(split[0]["end_time"].is_null());
        assert_eq!(split[1]["date"], "2026-12-26");
        assert_eq!(split[1]["start_time"], "00:00");
        assert_eq!(split[1]["end_time"], "00:33");
        let joined = join_spans(&split);
        assert_eq!(joined.len(), 1);
        assert_eq!(joined[0]["id"], id);
        assert_eq!(joined[0]["end_date"], "2026-12-26");
        assert_eq!(joined[0]["end_time"], "00:33");
        assert_eq!(joined[0]["place"], "宿舍");
    }

    #[test]
    fn v1_saved_hash_allows_pull_after_v2_column_upgrade_without_false_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let ts = "2026-12-09T09:20:44.000Z";
        let v2_doc = json!({
            "projects": [],
            "stages": [],
            "tasks": [{
                "id": "11111111-1111-4111-8111-111111111111",
                "project_id": null,
                "stage_id": null,
                "title": "旧版任务",
                "notes": "",
                "priority": "medium",
                "status": "todo",
                "due_date": null,
                "due_time": null,
                "completed_at": null,
                "archived_at": null,
                "created_at": ts,
                "updated_at": ts,
                "tint": null,
                "urgency": null,
                "estimated_minutes": null
            }],
            "schedules": [],
            "events": []
        });
        let v1_hash = legacy_v1_hash(&v2_doc).unwrap();
        let v2_hash = document_hash(&v2_doc).unwrap();
        assert_ne!(v1_hash, v2_hash);

        let mut state = SyncState::load(dir.path(), "scope").unwrap();
        state.saved = Some(SyncedVersion {
            revision: 10,
            write_id: "w1".into(),
            hash: v1_hash,
            synced_at: ts.into(),
        });
        // Upgrading schema alone must NOT look like a local conflicting edit.
        assert!(may_pull(&state, &v2_doc, &v2_hash));

        // Real local edits still trigger conflict protection.
        let mut edited = v2_doc.clone();
        edited["tasks"][0]["title"] = json!("本地已修改标题");
        let edited_hash = document_hash(&edited).unwrap();
        assert!(!may_pull(&state, &edited, &edited_hash));
    }
}
