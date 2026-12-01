use crate::accounts::{self, Result, Session};
use crate::cloud_accounts::{self, Cloud, CloudLink, CloudSession};
use reqwest::{Method, StatusCode};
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
const CONFLICT: &str = "云端已有其他版本，已暂停上传以保护数据";

#[derive(Default)]
pub struct CloudSync(Mutex<Option<ActiveAuth>>);

impl CloudSync {
    pub async fn clear_session(&self) {
        *self.0.lock().await = None;
    }
}

struct ActiveAuth {
    scope: String,
    access: Zeroizing<String>,
    refresh_after: Instant,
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

fn target(account: &Session) -> Result<Option<Target>> {
    let Some((origin, _)) = cloud_accounts::config() else {
        return Ok(None);
    };
    Ok(
        cloud_accounts::read_link(&account.dir, &account.uid)?.map(|link| Target {
            scope: format!(
                "{:x}",
                Sha256::digest(format!(
                    "{}\n{}\n{}\n{}",
                    account.root.display(),
                    origin,
                    account.uid,
                    link.cloud_user_id
                ))
            ),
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
                    return Err("同步记录与当前云端身份不符".into());
                }
                Ok(state)
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Self {
                scope: scope.to_owned(),
                enabled: true,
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

fn credential(target: &Target) -> Result<keyring::Entry> {
    keyring::Entry::new("org.localworkbench.desktop.cloud-sync", &target.scope)
        .map_err(|_| "无法打开 Windows 凭据管理器".into())
}

fn load_refresh(entry: &keyring::Entry) -> Result<Option<Zeroizing<String>>> {
    match entry.get_password() {
        Ok(value) => Ok(Some(Zeroizing::new(value))),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("无法读取云端同步授权".into()),
    }
}

fn clear_refresh(entry: &keyring::Entry) -> Result<()> {
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("无法清除云端同步授权".into()),
    }
}

fn save_auth(
    entry: &keyring::Entry,
    target: &Target,
    session: CloudSession,
    cache: &mut Option<ActiveAuth>,
) -> Result<()> {
    entry
        .set_password(&session.refresh_token)
        .map_err(|_| "无法保存云端同步授权")?;
    *cache = Some(ActiveAuth {
        scope: target.scope.clone(),
        access: session.access_token,
        refresh_after: Instant::now()
            + Duration::from_secs(session.expires_in.saturating_sub(60).min(3600)),
    });
    Ok(())
}

async fn access(
    cloud: &Cloud,
    entry: &keyring::Entry,
    target: &Target,
    refresh: &str,
    cache: &mut Option<ActiveAuth>,
) -> Result<bool> {
    if cache
        .as_ref()
        .is_some_and(|value| value.scope == target.scope && value.refresh_after > Instant::now())
    {
        return Ok(true);
    }
    *cache = None;
    let Some(session) = cloud.refresh_session(refresh).await? else {
        clear_refresh(entry)?;
        return Ok(false);
    };
    if !session.belongs_to(&target.link.cloud_user_id) {
        clear_refresh(entry)?;
        return Err("云端同步授权与本机关联不符".into());
    }
    save_auth(entry, target, session, cache)?;
    Ok(true)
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

#[tauri::command]
pub async fn cloud_sync_status(app: tauri::AppHandle, session: String) -> Result<SyncStatus> {
    let account = accounts::lease(&app, &session).await?;
    let Some(target) = target(&account)? else {
        return Ok(unavailable());
    };
    let state = SyncState::load(&account.dir, &target.scope)?;
    let phase = if !state.enabled {
        "disabled"
    } else if load_refresh(&credential(&target)?)?.is_some() {
        "ready"
    } else {
        "needs_authorization"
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
    let mut cache = service.0.lock().await;
    let mut state = SyncState::load(&account.dir, &target.scope)?;
    state.enabled = enabled;
    state.persist(&account.dir)?;
    let entry = credential(&target)?;
    if !enabled {
        *cache = None;
        clear_refresh(&entry)?;
        return Ok(state.status("disabled"));
    }
    Ok(state.status(if load_refresh(&entry)?.is_some() {
        "ready"
    } else {
        "needs_authorization"
    }))
}

#[tauri::command]
pub async fn cloud_sync_authorize(
    app: tauri::AppHandle,
    session: String,
    email: String,
    password: String,
) -> Result<SyncStatus> {
    let password = Zeroizing::new(password);
    let account = accounts::lease(&app, &session).await?;
    let target = target(&account)?.ok_or("请先关联云端账户")?;
    let service = app.state::<CloudSync>();
    let mut ended = account.cancellation();
    tokio::select! {
        biased;
        _ = ended.wait_for(|ended| *ended) => Err("本地账户已退出".into()),
        result = async {
            let mut cache = service.0.lock().await;
            let state = SyncState::load(&account.dir, &target.scope)?;
            if !state.enabled { return Ok(state.status("disabled")); }
            let cloud = Cloud::load()?;
            let session = cloud.login_session(email, password).await?;
            let user = cloud.user(&session.access_token).await?;
            if user.id != target.link.cloud_user_id || !cloud.approval(&session.access_token, &account.uid, &user.id).await? {
                return Err("请选择已完成关联且获批准的云端账户".into());
            }
            save_auth(&credential(&target)?, &target, session, &mut cache)?;
            Ok(state.status("ready"))
        } => result,
    }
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

async fn upload(account: &Session, service: &CloudSync) -> Result<SyncStatus> {
    let Some(target) = target(account)? else {
        return Ok(unavailable());
    };
    let mut cache = service.0.lock().await;
    let mut state = SyncState::load(&account.dir, &target.scope)?;
    if !state.enabled {
        return Ok(state.status("disabled"));
    }
    let entry = credential(&target)?;
    let Some(refresh) = load_refresh(&entry)? else {
        return Ok(state.status("needs_authorization"));
    };
    let (document, hash) = local_document(&account.dir).await?;
    let cloud = Cloud::load()?;
    if !access(&cloud, &entry, &target, &refresh, &mut cache).await? {
        return Ok(state.status("needs_authorization"));
    }
    let token = &cache
        .as_ref()
        .expect("validated cloud sync authorization")
        .access;
    let response = cloud_accounts::send(
        cloud
            .request(
                Method::GET,
                "/rest/v1/workbench_workspace_snapshots",
                Some(token),
            )
            .query(&[
                ("owner_id", format!("eq.{}", target.link.cloud_user_id)),
                ("select", "revision,write_id,synced_at".into()),
            ]),
    )
    .await?;
    if response.status() == StatusCode::UNAUTHORIZED {
        *cache = None;
        clear_refresh(&entry)?;
        return Ok(state.status("needs_authorization"));
    }
    let mut remote: Vec<Receipt> = cloud_accounts::read(response).await?;
    if remote.len() > 1 {
        return Err(CONFLICT.into());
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
    let response = cloud_accounts::send(cloud.request(Method::POST, "/rest/v1/rpc/workbench_publish_workspace", Some(token))
        .json(&json!({ "source_id": target.link.local_user_id, "base_revision": state.revision(), "submission_id": pending.write_id, "document": document }))).await?;
    if !response.status().is_success() {
        let status = response.status();
        if status == StatusCode::UNAUTHORIZED {
            *cache = None;
            clear_refresh(&entry)?;
            return Ok(state.status("needs_authorization"));
        }
        let body: Value = response.json().await.unwrap_or_default();
        return Err(match body["code"].as_str() {
            Some("40001") => CONFLICT,
            Some("42501") => "当前账户的同步审批已失效",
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
    let service = app.state::<CloudSync>();
    let mut ended = account.cancellation();
    tokio::select! {
        biased;
        _ = ended.wait_for(|ended| *ended) => Err("本地账户已退出".into()),
        result = upload(&account, &service) => result,
    }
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
        assert_ne!(hash, other_hash);
        assert_eq!(hash, local_document(selected.path()).await.unwrap().1);
    }

    #[test]
    fn recovery_acknowledges_only_the_pending_write() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = SyncState::load(dir.path(), "account-scope").unwrap();
        assert!(state.enabled);
        state.pending = Some(PendingWrite {
            write_id: "ours".into(),
            hash: "snapshot-hash".into(),
        });
        state.persist(dir.path()).unwrap();
        let mut state = SyncState::load(dir.path(), "account-scope").unwrap();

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
