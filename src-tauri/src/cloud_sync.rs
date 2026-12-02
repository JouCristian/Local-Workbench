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
const MAX_DOCUMENT_BYTES: usize = 8 * 1024 * 1024;
pub(crate) const CONFLICT: &str = "云端已有其他版本，已暂停上传以保护数据";
pub(crate) const EMPTY_REMOTE_PROTECTED: &str =
    "检测到云端已有工作台快照，空本地工作区已禁止上传，避免覆盖云端数据";

#[derive(Default)]
pub struct CloudSync(Mutex<Option<ActiveAuth>>);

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
            enabled: self.enabled,
            synced_at: self.saved.as_ref().map(|v| v.synced_at.clone()),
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

fn should_block_empty_overwrite(
    state: &SyncState,
    remote: Option<&Receipt>,
    document: &Value,
) -> bool {
    let Some(remote_receipt) = remote else {
        return false;
    };
    if remote_receipt.revision <= 0 || state.saved.is_some() || !is_empty_document(document) {
        return false;
    }
    // Allow recovering our own committed initial write if only the HTTP receipt was lost.
    !state.pending.as_ref().is_some_and(|pending| {
        remote_receipt.revision == 1 && remote_receipt.write_id == pending.write_id
    })
}

#[tauri::command]
pub async fn cloud_sync_status(app: tauri::AppHandle, session: String) -> Result<SyncStatus> {
    let account = accounts::lease(&app, &session).await?;
    let Some(target) = target(&account)? else {
        return Ok(unavailable());
    };
    let state = SyncState::load(&account.dir, &target.scope)?;
    let phase = if state.enabled { "ready" } else { "disabled" };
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
    let mut state = SyncState::load(&account.dir, &target.scope)?;
    state.enabled = enabled;
    state.persist(&account.dir)?;
    Ok(state.status(if enabled { "ready" } else { "disabled" }))
}

async fn local_document(dir: &Path) -> Result<(Value, String)> {
    let mut conn = crate::workspace::open(&dir.join("workbench.db"), false, true).await?;
    let mut tx = conn.begin().await.map_err(|_| "无法读取工作台数据")?;
    let document = crate::assistant_operations::load(&mut tx)
        .await
        .map_err(|_| "无法读取工作台数据")?;
    tx.commit().await.map_err(|_| "无法读取工作台数据")?;
    let bytes = serde_json::to_vec(&document).map_err(|_| "无法编码工作台数据")?;
    if bytes.len() > MAX_DOCUMENT_BYTES {
        return Err("工作台数据超过 8 MB，无法上传".into());
    }
    let hash = format!("{:x}", Sha256::digest(&bytes));
    Ok((document, hash))
}

async fn upload(
    app: &tauri::AppHandle,
    account: &Session,
    service: &CloudSync,
) -> Result<SyncStatus> {
    let Some(target) = target(account)? else {
        return Ok(unavailable());
    };
    let mut state = SyncState::load(&account.dir, &target.scope)?;
    if !state.enabled {
        return Ok(state.status("disabled"));
    }
    let (document, hash) = local_document(&account.dir).await?;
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
    if should_block_empty_overwrite(&state, remote.first(), &document) {
        return Err(EMPTY_REMOTE_PROTECTED.into());
    }
    let remote_revision = remote.first().map_or(0, |receipt| receipt.revision);
    if remote_revision != state.revision() {
        // Recover our own committed write after a lost response. Unknown versions are never overwritten.
        state.acknowledge(remote.pop().ok_or(CONFLICT)?)?;
        state.persist(&account.dir)?;
    } else if let (Some(saved), Some(receipt)) = (&state.saved, remote.first()) {
        if saved.write_id != receipt.write_id {
            return Err(CONFLICT.into());
        }
    }
    if state.pending.is_none() && state.saved.as_ref().is_some_and(|value| value.hash == hash) {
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
        result = upload(&app, &account, &service) => result,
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

        let (document, hash) = local_document(selected.path()).await.unwrap();
        let (_, other_hash) = local_document(other.path()).await.unwrap();
        assert_eq!(document["projects"][0]["title"], "selected project");
        for table in ["stages", "tasks", "schedules", "events"] {
            assert_eq!(document[table], json!([]));
        }
        assert_eq!(document.as_object().unwrap().len(), 5);
        assert!(!is_empty_document(&document));
        assert_ne!(hash, other_hash);
        assert_eq!(hash, local_document(selected.path()).await.unwrap().1);
    }

    #[test]
    fn empty_local_workspace_never_overwrites_existing_remote_snapshot_on_new_device() {
        let dir = tempfile::tempdir().unwrap();
        let empty = json!({
            "projects": [],
            "stages": [],
            "tasks": [],
            "schedules": [],
            "events": [],
        });
        let non_empty = json!({
            "projects": [],
            "stages": [],
            "tasks": [{"id": "t1"}],
            "schedules": [],
            "events": [],
        });
        assert!(is_empty_document(&empty));
        assert!(!is_empty_document(&non_empty));

        let fresh_state = SyncState::load(dir.path(), "account-scope").unwrap();
        let remote = Receipt {
            revision: 1,
            write_id: "existing-cloud-write".into(),
            synced_at: "2026-12-02T00:00:00Z".into(),
        };
        assert!(should_block_empty_overwrite(
            &fresh_state,
            Some(&remote),
            &empty
        ));
        assert!(!should_block_empty_overwrite(&fresh_state, None, &empty));
        assert!(!should_block_empty_overwrite(
            &fresh_state,
            Some(&remote),
            &non_empty
        ));

        // If our own device committed revision 1 and lost the receipt, recovery is still permitted.
        let mut own_pending = SyncState::load(dir.path(), "account-scope").unwrap();
        own_pending.pending = Some(PendingWrite {
            write_id: "existing-cloud-write".into(),
            hash: "empty-hash".into(),
        });
        assert!(!should_block_empty_overwrite(
            &own_pending,
            Some(&remote),
            &empty
        ));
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
}
