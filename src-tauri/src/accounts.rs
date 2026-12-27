use crate::cloud_accounts::{
    self, Cloud, CloudLink, CloudSession, RefreshOutcome, WorkspaceIdentity,
};
use crate::cloud_sync::CloudSync;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{Connection, Row, SqliteConnection};
use std::{
    fs,
    io::Write,
    ops::Deref,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::Manager;
use tempfile::NamedTempFile;
use tokio::sync::{watch, Mutex, OwnedRwLockReadGuard, RwLock};
use uuid::Uuid;
use zeroize::Zeroizing;

pub type Result<T> = std::result::Result<T, String>;
pub const SESSION_EXPIRED: &str = "登录会话已失效，请重新登录";
const REMEMBER_DAYS: i64 = 30;
const PENDING_REGISTRATION_TTL_SECS: i64 = 24 * 3600;
const RESET_PROOF_TTL: Duration = Duration::from_secs(10 * 60);
const CLOUD_PASSWORD_SENTINEL: &str = "!cloud-auth-v2";
const REMEMBER_KEYRING_USER: &str = "cloud-session-v2";
const PENDING_REG_KEYRING_USER: &str = "pending-registration-v1";
const PENDING_REG_FILE: &str = "pending-registration-v1.json";

const UNMIGRATED_LEGACY_DB_NOTICE: &str =
    "检测到尚未完成迁移的旧版工作台数据库（workbench.db）。为避免新库替代原有数据，已暂停登录；请先使用旧版完成本地迁移与云端关联确认，原数据与回退能力均已保留。";

// Keep `accounts` at its exact 6-column layout so rolling back to an earlier desktop build
// continues to read and write `accounts.db` without schema errors.
const AUTH_SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS accounts(
    uid TEXT PRIMARY KEY, username TEXT NOT NULL, username_key TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS recovery_codes(
    digest TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES accounts(uid) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS remembered_sessions(
    digest TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES accounts(uid) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_failures(
    subject TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS legacy_import(
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    uid TEXT NOT NULL REFERENCES accounts(uid), backup TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cloud_accounts(
    cloud_uid TEXT PRIMARY KEY,
    local_uid TEXT NOT NULL UNIQUE REFERENCES accounts(uid) ON DELETE CASCADE,
    email TEXT NOT NULL,
    scope TEXT NOT NULL,
    updated_at TEXT NOT NULL
);";

#[derive(Clone, Serialize)]
pub struct Profile {
    pub uid: String,
    pub cloud_uid: String,
    pub email: String,
    pub username: String,
    pub display_name: String,
    pub created_at: String,
    pub avatar: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct Login {
    pub token: String,
    pub profile: Profile,
}

#[derive(Clone, Serialize)]
pub struct PendingRegistrationInfo {
    pub email: String,
    pub account_name: Option<String>,
    pub password_ready: bool,
}

#[derive(Serialize)]
pub struct Bootstrap {
    pub configured: bool,
    pub login: Option<Login>,
    pub blocking_notice: Option<String>,
    pub session_notice: Option<String>,
    pub pending_registration: Option<PendingRegistrationInfo>,
}

#[derive(Serialize)]
pub struct AuthOutcome {
    pub status: &'static str, // "authenticated" | "needs_account_name"
    pub login: Option<Login>,
    pub email: Option<String>,
}

#[derive(Serialize)]
pub struct Revalidation {
    pub valid: bool,
    pub profile: Option<Profile>,
    pub notice: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct RememberedSecret {
    local_uid: String,
    #[serde(
        deserialize_with = "secret_string",
        serialize_with = "serialize_secret"
    )]
    token: Zeroizing<String>,
    #[serde(
        deserialize_with = "secret_string",
        serialize_with = "serialize_secret"
    )]
    refresh_token: Zeroizing<String>,
}

#[derive(Deserialize, Serialize)]
struct PendingRegistrationMeta {
    scope: String,
    email: String,
    cloud_uid: String,
    account_name: Option<String>,
    password_ready: bool,
    verified_at: i64,
}

#[derive(Deserialize, Serialize)]
struct PendingRegistrationTokens {
    #[serde(
        deserialize_with = "secret_string",
        serialize_with = "serialize_secret"
    )]
    access_token: Zeroizing<String>,
    #[serde(
        deserialize_with = "secret_string",
        serialize_with = "serialize_secret"
    )]
    refresh_token: Zeroizing<String>,
}

struct ResetProof {
    id: String,
    email: String,
    cloud_uid: String,
    access_token: Zeroizing<String>,
    expires: Instant,
}

fn secret_string<'de, D: serde::Deserializer<'de>>(
    value: D,
) -> std::result::Result<Zeroizing<String>, D::Error> {
    String::deserialize(value).map(Zeroizing::new)
}

fn serialize_secret<S: serde::Serializer>(
    value: &Zeroizing<String>,
    serializer: S,
) -> std::result::Result<S::Ok, S::Error> {
    serializer.serialize_str(value.as_str())
}

pub struct Session {
    token: String,
    pub uid: String,
    pub dir: PathBuf,
    pub root: PathBuf,
    remember_digest: Option<String>,
    ended: watch::Sender<bool>,
}

impl Session {
    pub async fn connect(&self) -> Result<SqliteConnection> {
        crate::workspace::open(&self.dir.join("workbench.db"), false, false).await
    }

    pub fn cancellation(&self) -> watch::Receiver<bool> {
        self.ended.subscribe()
    }

    pub(crate) fn mark_ended(&self) {
        self.ended.send_replace(true);
    }
}

pub struct Lease(OwnedRwLockReadGuard<Option<Session>>);

impl Deref for Lease {
    type Target = Session;

    fn deref(&self) -> &Session {
        self.0.as_ref().expect("validated session lease")
    }
}

pub struct Accounts {
    root: PathBuf,
    active: Arc<RwLock<Option<Session>>>,
    vault: String,
    security: Mutex<()>,
    avatar_operation: Mutex<Option<(String, String)>>,
    reset_proof: Mutex<Option<ResetProof>>,
    session_notice: Mutex<Option<String>>,
}

impl Accounts {
    pub fn new(app: &tauri::AppHandle) -> Result<Self> {
        let root = app
            .path()
            .app_config_dir()
            .map_err(|_| "无法定位本地数据目录")?;
        #[cfg(debug_assertions)]
        if let Some(path) = std::env::var_os("WORKBENCH_TEST_DATA_DIR") {
            let path = PathBuf::from(path)
                .canonicalize()
                .map_err(|_| "测试数据目录不存在")?;
            let real = root.canonicalize().unwrap_or(root);
            if path.starts_with(&real) || real.starts_with(&path) {
                return Err("测试目录必须与真实数据目录分离".into());
            }
            return Ok(Self::at(path));
        }
        Ok(Self::at(root))
    }

    pub fn at(root: PathBuf) -> Self {
        let vault = format!(
            "org.localworkbench.desktop/{}",
            digest(&root.to_string_lossy())
        );
        Self {
            root,
            active: Arc::new(RwLock::new(None)),
            vault,
            security: Mutex::new(()),
            avatar_operation: Mutex::new(None),
            reset_proof: Mutex::new(None),
            session_notice: Mutex::new(None),
        }
    }

    async fn registry(&self) -> Result<SqliteConnection> {
        fs::create_dir_all(&self.root).map_err(|_| "无法建立本地账户目录")?;
        let mut conn = crate::workspace::open(&self.root.join("accounts.db"), true, false).await?;
        for statement in AUTH_SCHEMA
            .split(';')
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            sqlx::query(statement)
                .execute(&mut conn)
                .await
                .map_err(|_| "无法初始化账户数据库")?;
        }
        Ok(conn)
    }

    fn remember_entry(&self) -> Result<keyring::Entry> {
        keyring::Entry::new(&self.vault, REMEMBER_KEYRING_USER)
            .map_err(|_| "无法访问系统凭据管理器".into())
    }

    fn legacy_remember_entry(&self) -> Result<keyring::Entry> {
        keyring::Entry::new(&self.vault, "remembered-session")
            .map_err(|_| "无法访问系统凭据管理器".into())
    }

    fn pending_reg_entry(&self) -> Result<keyring::Entry> {
        keyring::Entry::new(&self.vault, PENDING_REG_KEYRING_USER)
            .map_err(|_| "无法访问系统凭据管理器".into())
    }

    async fn legacy_pending(&self, conn: &mut SqliteConnection) -> Result<bool> {
        let imported: i64 = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM legacy_import)")
            .fetch_one(conn)
            .await
            .map_err(auth_db)?;
        let exists = self
            .root
            .join("workbench.db")
            .try_exists()
            .map_err(|_| "无法检查旧版数据库，迁移已暂停")?;
        Ok(imported == 0 && exists)
    }

    async fn lease(&self, token: &str) -> Result<Lease> {
        let active = self.active.clone().read_owned().await;
        if !active
            .as_ref()
            .is_some_and(|session| session.token == token && !*session.ended.borrow())
        {
            return Err(SESSION_EXPIRED.into());
        }
        Ok(Lease(active))
    }

    fn session(&self, uid: String, remember_digest: Option<String>) -> Session {
        Session {
            token: random_token(),
            dir: self.root.join("workspaces").join(&uid),
            root: self.root.clone(),
            uid,
            remember_digest,
            ended: watch::channel(false).0,
        }
    }

    fn origin_scope(&self, origin: &Url) -> String {
        digest(&format!("{}\n{}", self.root.display(), origin))
    }

    fn load_remembered_secret(&self) -> Option<RememberedSecret> {
        let raw = self.remember_entry().ok()?.get_password().ok()?;
        serde_json::from_str(&raw).ok()
    }

    fn save_remembered_secret(&self, secret: &RememberedSecret) -> Result<()> {
        let payload =
            Zeroizing::new(serde_json::to_string(secret).map_err(|_| "无法编码登录凭据")?);
        self.remember_entry()?
            .set_password(&payload)
            .map_err(|_| "无法保存登录状态，请取消勾选后重试".into())
    }

    fn clear_remembered_secret(&self) {
        if let Ok(entry) = self.remember_entry() {
            let _ = entry.delete_credential();
        }
    }

    fn save_pending_registration(
        &self,
        origin: &Url,
        email: String,
        cloud_uid: String,
        account_name: Option<String>,
        password_ready: bool,
        tokens: &PendingRegistrationTokens,
    ) -> Result<PendingRegistrationInfo> {
        let secret =
            Zeroizing::new(serde_json::to_string(tokens).map_err(|_| "无法编码待完成注册状态")?);
        self.pending_reg_entry()?
            .set_password(&secret)
            .map_err(|_| "无法保存注册验证进度")?;
        let meta = PendingRegistrationMeta {
            scope: self.origin_scope(origin),
            email: email.clone(),
            cloud_uid,
            account_name: account_name.clone(),
            password_ready,
            verified_at: timestamp(),
        };
        let mut temp = NamedTempFile::new_in(&self.root).map_err(|_| "无法保存注册验证进度")?;
        serde_json::to_writer(&mut temp, &meta).map_err(|_| "无法保存注册验证进度")?;
        temp.flush()
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|_| "无法保存注册验证进度")?;
        temp.persist(self.root.join(PENDING_REG_FILE))
            .map_err(|_| "无法保存注册验证进度")?;
        Ok(PendingRegistrationInfo {
            email,
            account_name,
            password_ready,
        })
    }

    fn load_pending_registration(
        &self,
        origin: &Url,
    ) -> Option<(PendingRegistrationMeta, PendingRegistrationTokens)> {
        let bytes = fs::read(self.root.join(PENDING_REG_FILE)).ok()?;
        let meta: PendingRegistrationMeta = serde_json::from_slice(&bytes).ok()?;
        if meta.scope != self.origin_scope(origin)
            || meta.verified_at + PENDING_REGISTRATION_TTL_SECS <= timestamp()
        {
            self.clear_pending_registration();
            return None;
        }
        let secret = self.pending_reg_entry().ok()?.get_password().ok()?;
        let tokens: PendingRegistrationTokens = serde_json::from_str(&secret).ok()?;
        Some((meta, tokens))
    }

    fn clear_pending_registration(&self) {
        let _ = fs::remove_file(self.root.join(PENDING_REG_FILE));
        if let Ok(entry) = self.pending_reg_entry() {
            let _ = entry.delete_credential();
        }
    }

    async fn bootstrap(&self, sync: &CloudSync) -> Result<Bootstrap> {
        let mut active = self.active.write().await;
        let mut conn = self.registry().await?;
        let configured = cloud_accounts::config();
        let pending_legacy = self.legacy_pending(&mut conn).await?;
        let session_notice = self.session_notice.lock().await.take();

        if pending_legacy {
            *active = None;
            return Ok(Bootstrap {
                configured: configured.is_some(),
                login: None,
                blocking_notice: Some(UNMIGRATED_LEGACY_DB_NOTICE.into()),
                session_notice,
                pending_registration: None,
            });
        }

        if active.is_none() {
            if let Some((origin, _)) = configured.as_ref() {
                let expected_scope = self.origin_scope(origin);
                if let Some(secret) = self.load_remembered_secret() {
                    let hash = digest(&secret.token);
                    let valid_uid: Option<String> = sqlx::query_scalar(
                        "SELECT uid FROM remembered_sessions WHERE digest=? AND uid=? AND expires_at>?",
                    )
                    .bind(&hash)
                    .bind(&secret.local_uid)
                    .bind(timestamp())
                    .fetch_optional(&mut conn)
                    .await
                    .map_err(auth_db)?;

                    if let Some(uid) = valid_uid {
                        let cloud_row: Option<(String, String)> = sqlx::query_as(
                            "SELECT cloud_uid, scope FROM cloud_accounts WHERE local_uid=?",
                        )
                        .bind(&uid)
                        .fetch_optional(&mut conn)
                        .await
                        .map_err(auth_db)?;

                        if let Some((cloud_uid, scope)) = cloud_row {
                            let dir = self.root.join("workspaces").join(&uid);
                            match cloud_accounts::read_link(&dir, &uid) {
                                Ok(Some(link))
                                    if scope == expected_scope
                                        && link.cloud_user_id == cloud_uid =>
                                {
                                    if let Err(err) =
                                        verify_existing_workspace_db(&dir.join("workbench.db"))
                                            .await
                                    {
                                        return Ok(Bootstrap {
                                            configured: true,
                                            login: None,
                                            blocking_notice: Some(err),
                                            session_notice,
                                            pending_registration: None,
                                        });
                                    }
                                    let session = self.session(uid.clone(), Some(hash));
                                    session.connect().await?;
                                    sync.set_session(
                                        &self.root,
                                        origin,
                                        &uid,
                                        &cloud_uid,
                                        None,
                                        secret.refresh_token.clone(),
                                        0,
                                        true,
                                    )
                                    .await;
                                    *active = Some(session);
                                }
                                Ok(_) => {
                                    self.clear_remembered_secret();
                                }
                                Err(err) => {
                                    return Ok(Bootstrap {
                                        configured: true,
                                        login: None,
                                        blocking_notice: Some(err),
                                        session_notice,
                                        pending_registration: None,
                                    });
                                }
                            }
                        } else {
                            self.clear_remembered_secret();
                        }
                    } else {
                        self.clear_remembered_secret();
                    }
                }
            }
        }

        let login = match active.as_ref().filter(|s| !*s.ended.borrow()) {
            Some(session) => Some(login_info(&mut conn, session).await?),
            None => None,
        };
        let pending_registration = if login.is_none() {
            configured
                .as_ref()
                .and_then(|(origin, _)| self.load_pending_registration(origin))
                .map(|(meta, _)| PendingRegistrationInfo {
                    email: meta.email,
                    account_name: meta.account_name,
                    password_ready: meta.password_ready,
                })
        } else {
            None
        };

        Ok(Bootstrap {
            configured: configured.is_some(),
            login,
            blocking_notice: None,
            session_notice,
            pending_registration,
        })
    }

    async fn adopt_or_create_workspace(
        &self,
        origin: &Url,
        identity: &WorkspaceIdentity,
        email: &str,
    ) -> Result<String> {
        let mut conn = self.registry().await?;
        if self.legacy_pending(&mut conn).await? {
            return Err(UNMIGRATED_LEGACY_DB_NOTICE.into());
        }

        let cloud_uid = &identity.cloud_user_id;
        let expected_local_uid = &identity.local_user_id;
        if identity.legacy_approved {
            if Uuid::parse_str(expected_local_uid).is_err() {
                return Err("云端批准的本地工作空间标识无效，已暂停登录".into());
            }
        } else if expected_local_uid != cloud_uid {
            return Err("未获批准的工作空间映射不一致，已暂停登录以保护数据".into());
        }

        let (account_name, normalized_key) = cloud_accounts::normalize_account_name(
            &identity.account_name,
            identity.legacy_approved,
        )?;
        let scope = self.origin_scope(origin);

        // Scan workspaces on disk so we never create a duplicate workspace or ignore a conflicting sidecar.
        let workspaces_root = self.root.join("workspaces");
        if workspaces_root.exists() {
            let entries = fs::read_dir(&workspaces_root).map_err(|_| "无法检查本地工作空间目录")?;
            for entry in entries {
                let entry = entry.map_err(|_| "无法读取本地工作空间目录项")?;
                let file_type = entry.file_type().map_err(|_| "无法读取工作空间类型")?;
                if !file_type.is_dir() {
                    continue;
                }
                let dir_name = entry.file_name().to_string_lossy().into_owned();
                if dir_name.starts_with(".pending-") {
                    continue;
                }
                let link_file = entry.path().join(cloud_accounts::LINK_NAME);
                if let Some(link) = cloud_accounts::read_any_link(&link_file)? {
                    if link.local_user_id != dir_name {
                        return Err(
                            "检测到本地云端关联记录与目录不一致，已暂停登录以保护数据".into()
                        );
                    }
                    if link.cloud_user_id == *cloud_uid && link.local_user_id != *expected_local_uid
                    {
                        return Err(
                            "本地工作空间关联记录与云端映射不一致，已暂停登录以保护原有数据".into(),
                        );
                    }
                    if dir_name == *expected_local_uid && link.cloud_user_id != *cloud_uid {
                        return Err(
                            "目标本地工作空间已关联其他云端身份，已暂停登录以保护原有数据".into(),
                        );
                    }
                }
            }
        }

        if let Some((recorded_local, recorded_scope)) = sqlx::query_as::<_, (String, String)>(
            "SELECT local_uid, scope FROM cloud_accounts WHERE cloud_uid=?",
        )
        .bind(cloud_uid)
        .fetch_optional(&mut conn)
        .await
        .map_err(auth_db)?
        {
            if recorded_local != *expected_local_uid || recorded_scope != scope {
                return Err("本地账户映射记录与云端身份不一致，已暂停登录以保护数据".into());
            }
        }

        if let Some(recorded_cloud) = sqlx::query_scalar::<_, String>(
            "SELECT cloud_uid FROM cloud_accounts WHERE local_uid=?",
        )
        .bind(expected_local_uid)
        .fetch_optional(&mut conn)
        .await
        .map_err(auth_db)?
        {
            if recorded_cloud != *cloud_uid {
                return Err("目标本地工作空间已绑定其他云端账户，已暂停登录以保护数据".into());
            }
        }

        // Check for username_key collisions in `accounts`: never guess ownership or overwrite an unlinked legacy account.
        let conflicting_owner: Option<(String, i64)> = sqlx::query_as(
            "SELECT a.uid, EXISTS(SELECT 1 FROM cloud_accounts c WHERE c.local_uid = a.uid)
             FROM accounts a WHERE a.username_key = ? AND a.uid <> ?",
        )
        .bind(&normalized_key)
        .bind(expected_local_uid)
        .fetch_optional(&mut conn)
        .await
        .map_err(auth_db)?;

        if let Some((other_uid, is_cloud_managed)) = conflicting_owner {
            if is_cloud_managed == 0 {
                return Err(
                    "本机存在同名但尚未完成云端配对迁移的旧本地账户。为保护原有数据已暂停登录，不会用新库替代旧库；可回退旧版完成关联确认。".into(),
                );
            }
            // Another cloud-managed account on this PC previously cached this account_name before renaming elsewhere.
            let placeholder = format!("renamed-{}", &other_uid[..8]);
            sqlx::query(
                "UPDATE accounts SET username=?, username_key=?, display_name=? WHERE uid=?",
            )
            .bind(&placeholder)
            .bind(&placeholder)
            .bind(&placeholder)
            .bind(&other_uid)
            .execute(&mut conn)
            .await
            .map_err(auth_db)?;
        }

        let target_dir = workspaces_root.join(expected_local_uid);
        let workspace_exists = target_dir
            .try_exists()
            .map_err(|_| "无法检查目标工作空间目录")?;

        if workspace_exists {
            // Existing workspace on disk MUST carry a matching confirmed cloud-link-v1.json.
            let Some(existing_link) = cloud_accounts::read_link(&target_dir, expected_local_uid)?
            else {
                return Err(
                    "检测到本地工作空间尚未完成云端关联确认，已暂停打开以保护原有数据；请先使用旧版完成确认。".into(),
                );
            };
            if existing_link.cloud_user_id != *cloud_uid {
                return Err("目标本地工作空间已关联其他云端身份，已暂停登录以保护数据".into());
            }

            // Validate SQLite integrity & migrations before modifying registry records.
            verify_existing_workspace_db(&target_dir.join("workbench.db")).await?;

            let already_adopted: i64 =
                sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM cloud_accounts WHERE local_uid=?)")
                    .bind(expected_local_uid)
                    .fetch_one(&mut conn)
                    .await
                    .map_err(auth_db)?;

            if already_adopted == 0 {
                backup_accounts_registry(&self.root, expected_local_uid).await?;
            }

            let now = chrono::Utc::now().to_rfc3339();
            let mut tx = conn.begin_with("BEGIN IMMEDIATE").await.map_err(auth_db)?;
            let has_account: i64 =
                sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts WHERE uid=?)")
                    .bind(expected_local_uid)
                    .fetch_one(&mut *tx)
                    .await
                    .map_err(auth_db)?;
            if has_account == 1 {
                // Preserve password_hash and recovery_codes untouched for legacy rollback safety.
                sqlx::query(
                    "UPDATE accounts SET username=?, username_key=?, display_name=? WHERE uid=?",
                )
                .bind(&account_name)
                .bind(&normalized_key)
                .bind(&account_name)
                .bind(expected_local_uid)
                .execute(&mut *tx)
                .await
                .map_err(auth_db)?;
            } else {
                sqlx::query("INSERT INTO accounts VALUES(?,?,?,?,?,?)")
                    .bind(expected_local_uid)
                    .bind(&account_name)
                    .bind(&normalized_key)
                    .bind(&account_name)
                    .bind(CLOUD_PASSWORD_SENTINEL)
                    .bind(&now)
                    .execute(&mut *tx)
                    .await
                    .map_err(auth_db)?;
            }

            sqlx::query(
                "INSERT INTO cloud_accounts(cloud_uid, local_uid, email, scope, updated_at)
                 VALUES(?,?,?,?,?)
                 ON CONFLICT(cloud_uid) DO UPDATE SET
                   email=excluded.email, scope=excluded.scope, updated_at=excluded.updated_at",
            )
            .bind(cloud_uid)
            .bind(expected_local_uid)
            .bind(email)
            .bind(&scope)
            .bind(&now)
            .execute(&mut *tx)
            .await
            .map_err(auth_db)?;

            cloud_accounts::write_or_update_link(
                &target_dir,
                CloudLink {
                    local_user_id: expected_local_uid.clone(),
                    cloud_user_id: cloud_uid.clone(),
                    account_name: account_name.clone(),
                    linked_at: existing_link.linked_at,
                },
            )?;

            tx.commit().await.map_err(auth_db)?;
            return Ok(expected_local_uid.clone());
        }

        // Workspace folder does not exist on this PC yet: ensure no orphaned legacy account row claims this UID.
        let orphan_account: i64 =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts WHERE uid=?)")
                .bind(expected_local_uid)
                .fetch_one(&mut conn)
                .await
                .map_err(auth_db)?;
        if orphan_account != 0 {
            return Err(
                "检测到本地账户记录存在但工作空间目录缺失，已暂停登录以避免用新库替代原有数据"
                    .into(),
            );
        }

        let mut prepared = crate::workspace::prepare(&self.root, expected_local_uid, false).await?;
        let now = chrono::Utc::now().to_rfc3339();
        let mut tx = conn.begin_with("BEGIN IMMEDIATE").await.map_err(auth_db)?;
        sqlx::query("INSERT INTO accounts VALUES(?,?,?,?,?,?)")
            .bind(expected_local_uid)
            .bind(&account_name)
            .bind(&normalized_key)
            .bind(&account_name)
            .bind(CLOUD_PASSWORD_SENTINEL)
            .bind(&now)
            .execute(&mut *tx)
            .await
            .map_err(auth_db)?;
        sqlx::query(
            "INSERT INTO cloud_accounts(cloud_uid, local_uid, email, scope, updated_at)
             VALUES(?,?,?,?,?)",
        )
        .bind(cloud_uid)
        .bind(expected_local_uid)
        .bind(email)
        .bind(&scope)
        .bind(&now)
        .execute(&mut *tx)
        .await
        .map_err(auth_db)?;

        prepared.publish(&target_dir)?;
        if let Err(err) = cloud_accounts::write_or_update_link(
            &target_dir,
            CloudLink {
                local_user_id: expected_local_uid.clone(),
                cloud_user_id: cloud_uid.clone(),
                account_name: account_name.clone(),
                linked_at: now,
            },
        ) {
            let _ = fs::remove_file(target_dir.join(cloud_accounts::LINK_NAME));
            return Err(err);
        }
        tx.commit().await.map_err(auth_db)?;
        prepared.complete();
        Ok(expected_local_uid.clone())
    }

    async fn establish_cloud_login(
        &self,
        sync: &CloudSync,
        origin: &Url,
        cloud_session: CloudSession,
        identity: &WorkspaceIdentity,
        remember: bool,
    ) -> Result<Login> {
        let mut active = self.active.write().await;
        require_signed_out(&active)?;

        let email = cloud_session
            .user
            .email
            .clone()
            .ok_or("云端账户缺少已验证邮箱")?;
        let local_uid = self
            .adopt_or_create_workspace(origin, identity, &email)
            .await?;

        let mut session = self.session(local_uid.clone(), None);
        session.connect().await?;

        let mut conn = self.registry().await?;
        let mut tx = conn.begin_with("BEGIN IMMEDIATE").await.map_err(auth_db)?;
        sqlx::query("DELETE FROM remembered_sessions")
            .execute(&mut *tx)
            .await
            .map_err(auth_db)?;

        if remember {
            let remember_token = Zeroizing::new(random_token());
            let hash = digest(&remember_token);
            sqlx::query("INSERT INTO remembered_sessions VALUES(?,?,?)")
                .bind(&hash)
                .bind(&local_uid)
                .bind(timestamp() + REMEMBER_DAYS * 86400)
                .execute(&mut *tx)
                .await
                .map_err(auth_db)?;
            self.save_remembered_secret(&RememberedSecret {
                local_uid: local_uid.clone(),
                token: remember_token,
                refresh_token: cloud_session.refresh_token.clone(),
            })?;
            session.remember_digest = Some(hash);
        } else {
            self.clear_remembered_secret();
        }

        let login = login_info(&mut tx, &session).await?;
        tx.commit().await.map_err(auth_db)?;

        sync.set_session(
            &self.root,
            origin,
            &local_uid,
            &identity.cloud_user_id,
            Some(cloud_session.access_token),
            cloud_session.refresh_token,
            cloud_session.expires_in,
            remember,
        )
        .await;
        self.clear_pending_registration();
        *active = Some(session);
        Ok(login)
    }

    async fn complete_formal_session(
        &self,
        sync: &CloudSync,
        cloud: &Cloud,
        cloud_session: CloudSession,
        remember: bool,
    ) -> Result<AuthOutcome> {
        let uid = cloud_session.user.id.clone();
        let email = cloud_session
            .user
            .email
            .clone()
            .ok_or("云端账户缺少已验证邮箱")?;
        match cloud
            .workspace_identity(&cloud_session.access_token, &uid)
            .await?
        {
            Some(identity) => {
                let login = self
                    .establish_cloud_login(sync, cloud.origin(), cloud_session, &identity, remember)
                    .await?;
                Ok(AuthOutcome {
                    status: "authenticated",
                    login: Some(login),
                    email: None,
                })
            }
            None => {
                self.save_pending_registration(
                    cloud.origin(),
                    email.clone(),
                    uid,
                    None,
                    true,
                    &PendingRegistrationTokens {
                        access_token: cloud_session.access_token,
                        refresh_token: cloud_session.refresh_token,
                    },
                )?;
                Ok(AuthOutcome {
                    status: "needs_account_name",
                    login: None,
                    email: Some(email),
                })
            }
        }
    }

    async fn ensure_pending_access(
        &self,
        cloud: &Cloud,
    ) -> Result<(PendingRegistrationMeta, PendingRegistrationTokens)> {
        let (meta, mut tokens) = self
            .load_pending_registration(cloud.origin())
            .ok_or("邮箱验证已过期，请重新获取验证码")?;
        if cloud.user(&tokens.access_token).await.is_ok() {
            return Ok((meta, tokens));
        }
        match cloud.refresh_session(&tokens.refresh_token).await? {
            RefreshOutcome::Valid(refreshed) if refreshed.belongs_to(&meta.cloud_uid) => {
                tokens = PendingRegistrationTokens {
                    access_token: refreshed.access_token,
                    refresh_token: refreshed.refresh_token,
                };
                self.save_pending_registration(
                    cloud.origin(),
                    meta.email.clone(),
                    meta.cloud_uid.clone(),
                    meta.account_name.clone(),
                    meta.password_ready,
                    &tokens,
                )?;
                Ok((meta, tokens))
            }
            _ => {
                self.clear_pending_registration();
                Err("邮箱验证会话已过期，请重新发送验证码".into())
            }
        }
    }

    async fn ensure_signed_out_and_clean(&self) -> Result<()> {
        let active = self.active.read().await;
        require_signed_out(&active)?;
        drop(active);
        let mut conn = self.registry().await?;
        if self.legacy_pending(&mut conn).await? {
            return Err(UNMIGRATED_LEGACY_DB_NOTICE.into());
        }
        Ok(())
    }

    async fn logout(&self, app: &tauri::AppHandle, token: &str) -> Result<()> {
        let current = self.lease(token).await?;
        let uid = current.uid.clone();
        let sync = app.state::<CloudSync>();
        if let (Ok(cloud), Some(access)) =
            (Cloud::load(), sync.current_access_for_logout(&uid).await)
        {
            let _ = cloud
                .request(
                    reqwest::Method::POST,
                    "/auth/v1/logout?scope=local",
                    Some(&access),
                )
                .send()
                .await;
        }
        let mut conn = self.registry().await?;
        sqlx::query("DELETE FROM remembered_sessions WHERE uid=?")
            .bind(&uid)
            .execute(&mut conn)
            .await
            .map_err(auth_db)?;
        current.ended.send_replace(true);
        crate::assistant::voice::stop_all(&app.state());
        drop(current);
        let mut active = self.active.write().await;
        if active.as_ref().is_some_and(|s| s.token == token) {
            crate::assistant::voice::stop_all(&app.state());
            *active = None;
            self.clear_remembered_secret();
            if let Ok(legacy) = self.legacy_remember_entry() {
                let _ = legacy.delete_credential();
            }
        }
        sync.clear_session().await;
        Ok(())
    }
}

async fn verify_existing_workspace_db(db_path: &Path) -> Result<()> {
    if !db_path
        .try_exists()
        .map_err(|_| "无法检查本地工作空间数据库")?
    {
        return Err("本地工作空间数据库文件缺失，已暂停打开以保护数据".into());
    }
    let mut conn = crate::workspace::open(db_path, false, false).await?;
    // Create an automatic pre-upgrade backup before applying any pending SQLite migrations.
    let applied_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM sqlite_schema WHERE type='table' AND name='_sqlx_migrations'",
    )
    .fetch_one(&mut conn)
    .await
    .unwrap_or(0);
    let latest_applied: i64 = if applied_count > 0 {
        sqlx::query_scalar("SELECT coalesce(max(version), 0) FROM _sqlx_migrations WHERE success=1")
            .fetch_one(&mut conn)
            .await
            .unwrap_or(0)
    } else {
        0
    };
    let target_version = crate::workspace::MIGRATOR
        .iter()
        .map(|m| m.version)
        .max()
        .unwrap_or(0);
    if target_version > latest_applied {
        if let Some(dir) = db_path.parent() {
            let backups = dir.join("backups");
            if fs::create_dir_all(&backups).is_ok() {
                let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S");
                let backup_file =
                    backups.join(format!("before-migration-v{target_version}-{stamp}.db"));
                if !backup_file.exists() {
                    let _ = sqlx::query("VACUUM INTO ?")
                        .bind(backup_file.to_string_lossy().as_ref())
                        .execute(&mut conn)
                        .await;
                }
            }
        }
    }
    crate::workspace::MIGRATOR
        .run_direct(&mut conn)
        .await
        .map_err(|_| "本地工作空间数据库无法安全升级，原数据已完整保留")?;
    let integrity: Vec<String> = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_all(&mut conn)
        .await
        .map_err(|_| "本地工作空间数据库完整性检查失败")?;
    let fk = sqlx::query("PRAGMA foreign_key_check")
        .fetch_optional(&mut conn)
        .await
        .map_err(|_| "本地工作空间关联检查失败")?;
    conn.close().await.map_err(|_| "无法关闭工作空间校验连接")?;
    if integrity != ["ok"] || fk.is_some() {
        return Err("本地工作空间数据库存在完整性或外键错误，已暂停打开以保护数据".into());
    }
    Ok(())
}

async fn backup_accounts_registry(root: &Path, local_uid: &str) -> Result<PathBuf> {
    let backups = root.join("legacy-backups");
    fs::create_dir_all(&backups).map_err(|_| "无法建立账户迁移备份目录")?;
    let target = backups.join(format!("accounts-before-unified-{local_uid}.db"));
    if target.try_exists().map_err(|_| "无法检查账户备份文件")? {
        return Ok(target);
    }
    let temp = NamedTempFile::new_in(&backups).map_err(|_| "无法建立临时账户备份")?;
    let mut reader = crate::workspace::open(&root.join("accounts.db"), false, true).await?;
    sqlx::query("VACUUM INTO ?")
        .bind(temp.path().to_string_lossy().as_ref())
        .execute(&mut reader)
        .await
        .map_err(|_| "无法备份本地账户数据库，迁移已暂停")?;
    reader
        .close()
        .await
        .map_err(|_| "无法关闭本地账户备份连接")?;

    let mut copied = crate::workspace::open(temp.path(), false, true).await?;
    let integrity: Vec<String> = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_all(&mut copied)
        .await
        .map_err(|_| "账户数据库备份校验失败")?;
    copied.close().await.map_err(|_| "无法关闭账户备份校验")?;
    if integrity != ["ok"] {
        return Err("账户数据库备份完整性不一致，迁移已暂停".into());
    }
    temp.as_file()
        .sync_all()
        .map_err(|_| "无法同步账户数据库备份")?;
    match temp.persist_noclobber(&target) {
        Ok(_) => Ok(target),
        Err(err) if err.error.kind() == std::io::ErrorKind::AlreadyExists => Ok(target),
        Err(_) => Err("无法保存本地账户数据库备份，迁移已暂停".into()),
    }
}

pub(crate) async fn persist_rotated_refresh(
    app: &tauri::AppHandle,
    local_uid: &str,
    refresh_token: &Zeroizing<String>,
) -> Result<()> {
    let accounts = app.state::<Accounts>();
    let Some(mut existing) = accounts.load_remembered_secret() else {
        return Ok(());
    };
    if existing.local_uid == local_uid {
        existing.refresh_token = refresh_token.clone();
        accounts.save_remembered_secret(&existing)?;
    }
    Ok(())
}

pub(crate) async fn revoke_active_session(app: &tauri::AppHandle, local_uid: &str, reason: &str) {
    let accounts = app.state::<Accounts>();
    *accounts.session_notice.lock().await = Some(reason.to_owned());
    accounts.clear_remembered_secret();
    if let Ok(mut conn) = accounts.registry().await {
        let _ = sqlx::query("DELETE FROM remembered_sessions WHERE uid=?")
            .bind(local_uid)
            .execute(&mut conn)
            .await;
    }
    let mut active = accounts.active.write().await;
    if active.as_ref().is_some_and(|s| s.uid == local_uid) {
        if let Some(current) = active.take() {
            current.ended.send_replace(true);
        }
        crate::assistant::voice::stop_all(&app.state());
    }
    app.state::<CloudSync>().clear_session().await;
}

pub async fn lease(app: &tauri::AppHandle, token: &str) -> Result<Lease> {
    app.state::<Accounts>().lease(token).await
}

pub async fn legacy_owner(app: &tauri::AppHandle, uid: &str) -> Result<bool> {
    let mut conn = app.state::<Accounts>().registry().await?;
    let owns: i64 = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM legacy_import WHERE uid=?)")
        .bind(uid)
        .fetch_one(&mut conn)
        .await
        .map_err(auth_db)?;
    Ok(owns == 1)
}

fn require_signed_out(active: &Option<Session>) -> Result<()> {
    if active.is_some() {
        Err("请先退出当前账户".into())
    } else {
        Ok(())
    }
}

fn validate_password(password: &str) -> Result<()> {
    let count = password.chars().count();
    if !(10..=128).contains(&count) {
        return Err("密码需为 10–128 个字符".into());
    }
    Ok(())
}

pub fn digest(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))
}

fn random_token() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

fn timestamp() -> i64 {
    chrono::Utc::now().timestamp()
}

fn auth_db(_: sqlx::Error) -> String {
    "本地账户数据库操作失败，请稍后重试".into()
}

async fn profile(conn: &mut SqliteConnection, session: &Session) -> Result<Profile> {
    let row = sqlx::query(
        "SELECT a.username, a.created_at, c.cloud_uid, c.email
         FROM accounts a
         LEFT JOIN cloud_accounts c ON c.local_uid = a.uid
         WHERE a.uid = ?",
    )
    .bind(&session.uid)
    .fetch_one(conn)
    .await
    .map_err(auth_db)?;
    let username: String = row.get("username");
    let cloud_uid: Option<String> = row.get("cloud_uid");
    let email: Option<String> = row.get("email");
    Ok(Profile {
        uid: session.uid.clone(),
        cloud_uid: cloud_uid.unwrap_or_else(|| session.uid.clone()),
        email: email.unwrap_or_default(),
        display_name: username.clone(),
        username,
        created_at: row.get("created_at"),
        avatar: crate::workspace::avatar(&session.dir)?,
    })
}

async fn login_info(conn: &mut SqliteConnection, session: &Session) -> Result<Login> {
    Ok(Login {
        token: session.token.clone(),
        profile: profile(conn, session).await?,
    })
}

#[tauri::command]
pub async fn auth_bootstrap(app: tauri::AppHandle) -> Result<Bootstrap> {
    let accounts = app.state::<Accounts>();
    let sync = app.state::<CloudSync>();
    accounts.bootstrap(&sync).await
}

#[tauri::command]
pub async fn auth_revalidate(app: tauri::AppHandle, session: String) -> Result<Revalidation> {
    let account = lease(&app, &session).await?;
    let local_uid = account.uid.clone();
    let dir = account.dir.clone();
    let accounts = app.state::<Accounts>();
    let mut conn = accounts.registry().await?;
    let Some((cloud_uid, _)) = sqlx::query_as::<_, (String, String)>(
        "SELECT cloud_uid, email FROM cloud_accounts WHERE local_uid=?",
    )
    .bind(&local_uid)
    .fetch_optional(&mut conn)
    .await
    .map_err(auth_db)?
    else {
        drop(account);
        revoke_active_session(&app, &local_uid, SESSION_EXPIRED).await;
        return Ok(Revalidation {
            valid: false,
            profile: None,
            notice: Some(SESSION_EXPIRED.into()),
        });
    };

    let Ok(cloud) = Cloud::load() else {
        let current = profile(&mut conn, &account).await?;
        return Ok(Revalidation {
            valid: true,
            profile: Some(current),
            notice: None,
        });
    };

    let sync = app.state::<CloudSync>();
    let refreshed = match sync
        .force_refresh_session(&app, &account, &cloud, &cloud_uid)
        .await
    {
        Ok(RefreshOutcome::Valid(session)) => session,
        Ok(RefreshOutcome::Revoked) => {
            drop(account);
            revoke_active_session(
                &app,
                &local_uid,
                "登录状态已失效或已在其他设备更新密码，请重新登录",
            )
            .await;
            return Ok(Revalidation {
                valid: false,
                profile: None,
                notice: Some("登录状态已失效或已在其他设备更新密码，请重新登录".into()),
            });
        }
        Err(_) => {
            // Keep remembered offline session available when offline or during transient 5xx errors.
            let current = profile(&mut conn, &account).await?;
            return Ok(Revalidation {
                valid: true,
                profile: Some(current),
                notice: None,
            });
        }
    };

    match cloud
        .workspace_identity(&refreshed.access_token, &cloud_uid)
        .await
    {
        Ok(Some(identity)) if identity.local_user_id == local_uid => {
            if let Ok((name, key)) = cloud_accounts::normalize_account_name(
                &identity.account_name,
                identity.legacy_approved,
            ) {
                let email = refreshed.user.email.unwrap_or_default();
                let now = chrono::Utc::now().to_rfc3339();
                let _ = sqlx::query(
                    "UPDATE accounts SET username=?, username_key=?, display_name=? WHERE uid=?",
                )
                .bind(&name)
                .bind(&key)
                .bind(&name)
                .bind(&local_uid)
                .execute(&mut conn)
                .await;
                if !email.is_empty() {
                    let _ = sqlx::query(
                        "UPDATE cloud_accounts SET email=?, updated_at=? WHERE cloud_uid=?",
                    )
                    .bind(&email)
                    .bind(&now)
                    .bind(&cloud_uid)
                    .execute(&mut conn)
                    .await;
                }
                if let Ok(Some(existing_link)) = cloud_accounts::read_link(&dir, &local_uid) {
                    let _ = cloud_accounts::write_or_update_link(
                        &dir,
                        CloudLink {
                            account_name: name,
                            ..existing_link
                        },
                    );
                }
            }
            let updated = profile(&mut conn, &account).await?;
            Ok(Revalidation {
                valid: true,
                profile: Some(updated),
                notice: None,
            })
        }
        Ok(_) => {
            drop(account);
            revoke_active_session(&app, &local_uid, "云端工作空间归属状态已变更，请重新登录").await;
            Ok(Revalidation {
                valid: false,
                profile: None,
                notice: Some("云端工作空间归属状态已变更，请重新登录".into()),
            })
        }
        Err(_) => {
            let current = profile(&mut conn, &account).await?;
            Ok(Revalidation {
                valid: true,
                profile: Some(current),
                notice: None,
            })
        }
    }
}

#[tauri::command]
pub async fn auth_login(
    app: tauri::AppHandle,
    email: String,
    password: String,
    remember: bool,
    captcha_token: Option<String>,
) -> Result<AuthOutcome> {
    let accounts = app.state::<Accounts>();
    accounts.ensure_signed_out_and_clean().await?;
    let cloud = Cloud::load()?;
    let session = cloud
        .login_session(email, Zeroizing::new(password), captcha_token.as_deref())
        .await?;
    let sync = app.state::<CloudSync>();
    accounts
        .complete_formal_session(&sync, &cloud, session, remember)
        .await
}

#[tauri::command]
pub async fn auth_register_start(
    app: tauri::AppHandle,
    email: String,
    captcha_token: Option<String>,
) -> Result<String> {
    let accounts = app.state::<Accounts>();
    accounts.ensure_signed_out_and_clean().await?;
    let cloud = Cloud::load()?;
    let normalized = cloud.signup_start(&email, captcha_token.as_deref()).await?;
    accounts.clear_pending_registration();
    Ok(normalized)
}

#[tauri::command]
pub async fn auth_register_resend(
    app: tauri::AppHandle,
    email: String,
    captcha_token: Option<String>,
) -> Result<()> {
    let accounts = app.state::<Accounts>();
    accounts.ensure_signed_out_and_clean().await?;
    Cloud::load()?
        .signup_resend(&email, captcha_token.as_deref())
        .await
}

#[tauri::command]
pub async fn auth_register_verify(
    app: tauri::AppHandle,
    email: String,
    code: String,
) -> Result<PendingRegistrationInfo> {
    let accounts = app.state::<Accounts>();
    accounts.ensure_signed_out_and_clean().await?;
    let cloud = Cloud::load()?;
    let session = cloud.verify_otp(&email, &code, "signup").await?;
    let verified_email = session.user.email.clone().ok_or("邮箱验证未返回有效地址")?;
    accounts.save_pending_registration(
        cloud.origin(),
        verified_email,
        session.user.id,
        None,
        false,
        &PendingRegistrationTokens {
            access_token: session.access_token,
            refresh_token: session.refresh_token,
        },
    )
}

#[tauri::command]
pub async fn auth_register_set_name(
    app: tauri::AppHandle,
    account_name: String,
) -> Result<PendingRegistrationInfo> {
    let accounts = app.state::<Accounts>();
    accounts.ensure_signed_out_and_clean().await?;
    let cloud = Cloud::load()?;
    let (meta, tokens) = accounts.ensure_pending_access(&cloud).await?;
    let normalized = cloud
        .check_account_name(&tokens.access_token, &account_name)
        .await?;

    // Check for collision against any unlinked local legacy account on this machine right away.
    let mut conn = accounts.registry().await?;
    let (_, key) = cloud_accounts::normalize_account_name(&normalized, false)?;
    let unlinked_collision: i64 = sqlx::query_scalar(
        "SELECT EXISTS(
            SELECT 1 FROM accounts a
            WHERE a.username_key = ?
              AND NOT EXISTS(SELECT 1 FROM cloud_accounts c WHERE c.local_uid = a.uid)
        )",
    )
    .bind(&key)
    .fetch_one(&mut conn)
    .await
    .map_err(auth_db)?;
    if unlinked_collision != 0 {
        return Err(
            "本机存在同名的未迁移旧本地账户，请更换账户名称或先回退旧版完成迁移关联".into(),
        );
    }

    accounts.save_pending_registration(
        cloud.origin(),
        meta.email,
        meta.cloud_uid,
        Some(normalized),
        meta.password_ready,
        &tokens,
    )
}

#[tauri::command]
pub async fn auth_register_complete(
    app: tauri::AppHandle,
    account_name: String,
    password: String,
    remember: bool,
    captcha_token: Option<String>,
) -> Result<Login> {
    let password = Zeroizing::new(password);
    validate_password(&password)?;
    let accounts = app.state::<Accounts>();
    accounts.ensure_signed_out_and_clean().await?;
    let cloud = Cloud::load()?;
    let (meta, tokens) = accounts.ensure_pending_access(&cloud).await?;

    // 1. Set the user's chosen password on the verified account.
    cloud
        .update_user_password(&tokens.access_token, &password, true)
        .await?;

    // 2. Establish a formal password-authenticated session and revoke the OTP registration session.
    let formal = cloud
        .login_session(meta.email.clone(), password, captcha_token.as_deref())
        .await?;
    if formal.user.id != meta.cloud_uid {
        return Err("注册验证身份不一致，请重新注册".into());
    }
    cloud.logout_others(&formal.access_token).await?;

    // Persist formal session state before profile insert so a name race allows choosing another name cleanly.
    accounts.save_pending_registration(
        cloud.origin(),
        meta.email.clone(),
        meta.cloud_uid.clone(),
        Some(account_name.clone()),
        true,
        &PendingRegistrationTokens {
            access_token: formal.access_token.clone(),
            refresh_token: formal.refresh_token.clone(),
        },
    )?;

    // 3. Create profile and resolve authoritative workspace identity using the formal password session.
    cloud
        .create_or_get_profile(&formal.access_token, &meta.cloud_uid, &account_name)
        .await?;
    let identity = cloud
        .workspace_identity(&formal.access_token, &meta.cloud_uid)
        .await?
        .ok_or("未能初始化个人工作空间归属，请重试")?;

    let sync = app.state::<CloudSync>();
    accounts
        .establish_cloud_login(&sync, cloud.origin(), formal, &identity, remember)
        .await
}

#[tauri::command]
pub async fn auth_complete_profile(
    app: tauri::AppHandle,
    account_name: String,
    remember: bool,
) -> Result<Login> {
    let accounts = app.state::<Accounts>();
    accounts.ensure_signed_out_and_clean().await?;
    let cloud = Cloud::load()?;
    let (meta, tokens) = accounts.ensure_pending_access(&cloud).await?;
    if !meta.password_ready {
        return Err("请先设置登录密码".into());
    }
    cloud
        .create_or_get_profile(&tokens.access_token, &meta.cloud_uid, &account_name)
        .await?;
    let refreshed = match cloud.refresh_session(&tokens.refresh_token).await? {
        RefreshOutcome::Valid(session) => session,
        RefreshOutcome::Revoked => {
            accounts.clear_pending_registration();
            return Err("登录会话已过期，请重新登录".into());
        }
    };
    let identity = cloud
        .workspace_identity(&refreshed.access_token, &meta.cloud_uid)
        .await?
        .ok_or("未能读取工作空间归属，请重试")?;
    let sync = app.state::<CloudSync>();
    accounts
        .establish_cloud_login(&sync, cloud.origin(), refreshed, &identity, remember)
        .await
}

#[tauri::command]
pub async fn auth_register_cancel(app: tauri::AppHandle) -> Result<()> {
    let accounts = app.state::<Accounts>();
    accounts.clear_pending_registration();
    Ok(())
}

#[tauri::command]
pub async fn auth_password_reset_start(
    app: tauri::AppHandle,
    email: String,
    captcha_token: Option<String>,
) -> Result<String> {
    let accounts = app.state::<Accounts>();
    accounts.ensure_signed_out_and_clean().await?;
    *accounts.reset_proof.lock().await = None;
    Cloud::load()?
        .recover_start(&email, captcha_token.as_deref())
        .await
}

#[tauri::command]
pub async fn auth_password_reset_verify(
    app: tauri::AppHandle,
    email: String,
    code: String,
) -> Result<String> {
    let accounts = app.state::<Accounts>();
    accounts.ensure_signed_out_and_clean().await?;
    let cloud = Cloud::load()?;
    let recovery = cloud.verify_otp(&email, &code, "recovery").await?;
    let verified_email = recovery
        .user
        .email
        .clone()
        .ok_or("未能确认接收验证码的邮箱")?;
    let id = Uuid::new_v4().to_string();
    *accounts.reset_proof.lock().await = Some(ResetProof {
        id: id.clone(),
        email: verified_email,
        cloud_uid: recovery.user.id,
        access_token: recovery.access_token,
        expires: Instant::now() + RESET_PROOF_TTL,
    });
    Ok(id)
}

#[tauri::command]
pub async fn auth_password_reset_complete(
    app: tauri::AppHandle,
    reset_id: String,
    new_password: String,
    remember: bool,
    captcha_token: Option<String>,
) -> Result<AuthOutcome> {
    let new_password = Zeroizing::new(new_password);
    validate_password(&new_password)?;
    let accounts = app.state::<Accounts>();
    accounts.ensure_signed_out_and_clean().await?;

    let proof = {
        let mut slot = accounts.reset_proof.lock().await;
        if !slot
            .as_ref()
            .is_some_and(|p| p.id == reset_id && p.expires > Instant::now())
        {
            *slot = None;
            return Err("验证码验证状态已过期，请重新获取验证码".into());
        }
        slot.take().expect("checked reset proof")
    };

    let cloud = Cloud::load()?;
    cloud
        .update_user_password(&proof.access_token, &new_password, false)
        .await?;
    let formal = cloud
        .login_session(proof.email, new_password, captcha_token.as_deref())
        .await?;
    if formal.user.id != proof.cloud_uid {
        return Err("重置密码身份校验异常，请重新登录".into());
    }
    cloud.logout_others(&formal.access_token).await?;

    let sync = app.state::<CloudSync>();
    accounts
        .complete_formal_session(&sync, &cloud, formal, remember)
        .await
}

#[tauri::command]
pub async fn auth_logout(app: tauri::AppHandle, session: String) -> Result<()> {
    app.state::<Accounts>().logout(&app, &session).await
}

#[tauri::command]
pub async fn auth_update_profile(
    app: tauri::AppHandle,
    session: String,
    name: String,
) -> Result<Profile> {
    let account = lease(&app, &session).await?;
    let accounts = app.state::<Accounts>();
    let mut conn = accounts.registry().await?;
    let (cloud_uid, current_username): (String, String) = sqlx::query_as(
        "SELECT c.cloud_uid, a.username
         FROM accounts a
         JOIN cloud_accounts c ON c.local_uid = a.uid
         WHERE a.uid = ?",
    )
    .bind(&account.uid)
    .fetch_one(&mut conn)
    .await
    .map_err(|_| "当前账户未完成云端绑定，无法修改账户名称".to_owned())?;

    let allow_joucristian =
        account.uid != cloud_uid || current_username.eq_ignore_ascii_case("joucristian");
    let (_, candidate_key) = cloud_accounts::normalize_account_name(&name, allow_joucristian)?;

    let unlinked_collision: i64 = sqlx::query_scalar(
        "SELECT EXISTS(
            SELECT 1 FROM accounts a
            WHERE a.username_key = ? AND a.uid <> ?
              AND NOT EXISTS(SELECT 1 FROM cloud_accounts c WHERE c.local_uid = a.uid)
        )",
    )
    .bind(&candidate_key)
    .fetch_one(&mut conn)
    .await
    .map_err(auth_db)?;
    if unlinked_collision != 0 {
        return Err("本机存在同名的未迁移旧本地账户，请更换其他名称".into());
    }

    let cloud = Cloud::load()?;
    let sync = app.state::<CloudSync>();
    let token = match sync
        .ensure_access_token(&app, &account, &cloud, &cloud_uid)
        .await
    {
        Ok(token) => token,
        Err(err) => {
            let local_uid = account.uid.clone();
            drop(account);
            if err == SESSION_EXPIRED {
                revoke_active_session(
                    &app,
                    &local_uid,
                    "登录状态已失效或已在其他设备更新密码，请重新登录",
                )
                .await;
            }
            return Err(err);
        }
    };
    let confirmed_name = cloud
        .rename_profile(&token, &cloud_uid, &name, allow_joucristian)
        .await?;
    let (confirmed_name, confirmed_key) =
        cloud_accounts::normalize_account_name(&confirmed_name, allow_joucristian)?;

    // Disambiguate any stale cached cloud account row on this device before updating our row.
    if let Some(other_uid) = sqlx::query_scalar::<_, String>(
        "SELECT a.uid FROM accounts a
         JOIN cloud_accounts c ON c.local_uid = a.uid
         WHERE a.username_key = ? AND a.uid <> ?",
    )
    .bind(&confirmed_key)
    .bind(&account.uid)
    .fetch_optional(&mut conn)
    .await
    .map_err(auth_db)?
    {
        let placeholder = format!("renamed-{}", &other_uid[..8]);
        sqlx::query("UPDATE accounts SET username=?, username_key=?, display_name=? WHERE uid=?")
            .bind(&placeholder)
            .bind(&placeholder)
            .bind(&placeholder)
            .bind(&other_uid)
            .execute(&mut conn)
            .await
            .map_err(auth_db)?;
    }

    sqlx::query("UPDATE accounts SET username=?, username_key=?, display_name=? WHERE uid=?")
        .bind(&confirmed_name)
        .bind(&confirmed_key)
        .bind(&confirmed_name)
        .bind(&account.uid)
        .execute(&mut conn)
        .await
        .map_err(auth_db)?;

    if let Some(existing_link) = cloud_accounts::read_link(&account.dir, &account.uid)? {
        cloud_accounts::write_or_update_link(
            &account.dir,
            CloudLink {
                account_name: confirmed_name,
                ..existing_link
            },
        )?;
    }

    profile(&mut conn, &account).await
}

#[tauri::command]
pub async fn auth_change_password_start(
    app: tauri::AppHandle,
    session: String,
    captcha_token: Option<String>,
) -> Result<String> {
    let account = lease(&app, &session).await?;
    let accounts = app.state::<Accounts>();
    let _security = accounts.security.lock().await;
    let mut conn = accounts.registry().await?;
    let email: String = sqlx::query_scalar("SELECT email FROM cloud_accounts WHERE local_uid=?")
        .bind(&account.uid)
        .fetch_one(&mut conn)
        .await
        .map_err(|_| "未找到此账户的已验证邮箱".to_owned())?;
    Cloud::load()?
        .recover_start(&email, captcha_token.as_deref())
        .await
}

#[tauri::command]
pub async fn auth_change_password_complete(
    app: tauri::AppHandle,
    session: String,
    code: String,
    new_password: String,
    captcha_token: Option<String>,
) -> Result<()> {
    let account = lease(&app, &session).await?;
    let accounts = app.state::<Accounts>();
    let _security = accounts.security.lock().await;
    let new_password = Zeroizing::new(new_password);
    validate_password(&new_password)?;

    let mut conn = accounts.registry().await?;
    let (cloud_uid, email): (String, String) =
        sqlx::query_as("SELECT cloud_uid, email FROM cloud_accounts WHERE local_uid=?")
            .bind(&account.uid)
            .fetch_one(&mut conn)
            .await
            .map_err(|_| "未找到此账户的云端身份信息".to_owned())?;

    let cloud = Cloud::load()?;
    let recovery = cloud.verify_otp(&email, &code, "recovery").await?;
    if recovery.user.id != cloud_uid {
        return Err("验证码对应的账户与当前登录账户不一致".into());
    }
    cloud
        .update_user_password(&recovery.access_token, &new_password, false)
        .await?;
    let formal = cloud
        .login_session(email, new_password, captcha_token.as_deref())
        .await?;
    if formal.user.id != cloud_uid {
        return Err("新密码会话校验异常，请重新登录".into());
    }
    cloud.logout_others(&formal.access_token).await?;

    let remember = account.remember_digest.is_some();
    if remember {
        persist_rotated_refresh(&app, &account.uid, &formal.refresh_token).await?;
    }
    app.state::<CloudSync>()
        .set_session(
            &account.root,
            cloud.origin(),
            &account.uid,
            &cloud_uid,
            Some(formal.access_token),
            formal.refresh_token,
            formal.expires_in,
            remember,
        )
        .await;
    Ok(())
}

#[tauri::command]
pub async fn auth_delete_cloud_account(
    app: tauri::AppHandle,
    session: String,
    password: String,
    captcha_token: Option<String>,
) -> Result<()> {
    let account = lease(&app, &session).await?;
    let accounts = app.state::<Accounts>();
    let mut conn = accounts.registry().await?;
    let (cloud_uid, email): (String, String) =
        sqlx::query_as("SELECT cloud_uid, email FROM cloud_accounts WHERE local_uid=?")
            .bind(&account.uid)
            .fetch_one(&mut conn)
            .await
            .map_err(|_| "未找到当前账户的云端身份信息".to_owned())?;
    let cloud = Cloud::load()?;
    let fresh = cloud
        .login_session(email, Zeroizing::new(password), captcha_token.as_deref())
        .await?;
    if !fresh.belongs_to(&cloud_uid) {
        return Err("请重新验证当前账户后再试".into());
    }
    cloud
        .delete_cloud_account(&fresh.access_token, &cloud_uid)
        .await?;
    let local_uid = account.uid.clone();
    drop(account);
    revoke_active_session(
        &app,
        &local_uid,
        "云端账户已注销，此设备的工作空间文件保留。",
    )
    .await;
    Ok(())
}

async fn avatar_token(
    app: &tauri::AppHandle,
    account: &Session,
    cloud: &Cloud,
) -> Result<(String, Zeroizing<String>)> {
    let link =
        cloud_accounts::read_link(&account.dir, &account.uid)?.ok_or("未找到当前账户的云端身份")?;
    let token = app
        .state::<CloudSync>()
        .ensure_access_token(app, account, cloud, &link.cloud_user_id)
        .await?;
    Ok((link.cloud_user_id, token))
}

#[tauri::command]
pub async fn auth_avatar(
    app: tauri::AppHandle,
    session: String,
    data: Option<String>,
) -> Result<Profile> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let account = lease(&app, &session).await?;
    let accounts = app.state::<Accounts>();
    let mut cached = accounts.avatar_operation.lock().await;
    let bytes = tokio::task::spawn_blocking(move || {
        data.as_deref()
            .map(crate::workspace::normalize_avatar)
            .transpose()
    })
    .await
    .map_err(|_| "头像处理失败")??;
    let cloud = Cloud::load()?;
    let (uid, token) = avatar_token(&app, &account, &cloud).await?;
    let image = bytes
        .as_ref()
        .map(|bytes| format!("data:image/png;base64,{}", STANDARD.encode(bytes)));
    cloud.save_avatar(&token, &uid, image.as_deref()).await?;
    *cached = None;
    crate::workspace::write_avatar(&account.dir, bytes.as_deref())?;
    profile(&mut accounts.registry().await?, &account).await
}

#[tauri::command]
pub async fn auth_refresh_avatar(
    app: tauri::AppHandle,
    session: String,
) -> Result<Option<Profile>> {
    let account = lease(&app, &session).await?;
    let accounts = app.state::<Accounts>();
    let mut cached = accounts.avatar_operation.lock().await;
    let cloud = Cloud::load()?;
    let (uid, token) = avatar_token(&app, &account, &cloud).await?;
    let Some(tag) = cloud.read_avatar_tag(&token, &uid).await? else {
        // Accounts without a cloud avatar retain their original local image.
        return Ok(None);
    };
    if cached
        .as_ref()
        .is_some_and(|(owner, seen)| owner == &uid && seen == &tag)
    {
        return Ok(None);
    }
    let Some(remote) = cloud.read_avatar(&token, &uid, &tag).await? else {
        return Ok(None);
    };
    let before = crate::workspace::avatar(&account.dir)?;
    if remote == before {
        *cached = Some((uid, tag));
        return Ok(None);
    }
    let bytes = tokio::task::spawn_blocking(move || {
        remote
            .as_deref()
            .map(|image| {
                let (header, data) = image.split_once(',').ok_or("云端头像格式无效")?;
                if !matches!(header, "data:image/png;base64" | "data:image/jpeg;base64") {
                    return Err("云端头像格式无效".into());
                }
                crate::workspace::normalize_avatar(data)
            })
            .transpose()
    })
    .await
    .map_err(|_| "头像处理失败")??;
    crate::workspace::write_avatar(&account.dir, bytes.as_deref())?;
    let next = profile(&mut accounts.registry().await?, &account).await?;
    *cached = Some((uid, tag));
    Ok((next.avatar != before).then_some(next))
}

pub fn outside_data(root: &Path, path: &Path) -> Result<()> {
    let root = root.canonicalize().map_err(|_| "无法验证数据目录")?;
    let path = path.canonicalize().map_err(|_| "无法访问所选文件")?;
    #[cfg(windows)]
    let inside = {
        let root = root.to_string_lossy().to_lowercase();
        let path = path.to_string_lossy().to_lowercase();
        path == root || path.starts_with(&format!("{root}\\"))
    };
    #[cfg(not(windows))]
    let inside = path.starts_with(root);
    if inside {
        Err("请选择应用数据目录以外的文件".into())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::{open, MIGRATOR};
    use serde_json::json;

    fn sample_png_base64() -> String {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let mut bytes = Vec::new();
        image::DynamicImage::new_rgba8(8, 8)
            .write_to(
                &mut std::io::Cursor::new(&mut bytes),
                image::ImageFormat::Png,
            )
            .unwrap();
        STANDARD.encode(bytes)
    }

    fn test_origin() -> Url {
        Url::parse("https://lctptnppavcyuobfgkkt.supabase.co").unwrap()
    }

    async fn seed_paired_joucristian_fixture(
        root: &Path,
        local_uid: &str,
        cloud_uid: &str,
    ) -> serde_json::Value {
        let accounts = Accounts::at(root.to_owned());
        let mut reg = accounts.registry().await.unwrap();
        sqlx::query("INSERT INTO accounts VALUES(?,?,?,?,?,?)")
            .bind(local_uid)
            .bind("JouCristian")
            .bind("joucristian")
            .bind("旧显示名")
            .bind("$argon2id$v=19$m=19456,t=2,p=1$fixture$fixturehashpreserved")
            .bind("2026-11-20T00:00:00Z")
            .execute(&mut reg)
            .await
            .unwrap();
        sqlx::query("INSERT INTO recovery_codes VALUES(?,?)")
            .bind(digest("legacy-recovery-code"))
            .bind(local_uid)
            .execute(&mut reg)
            .await
            .unwrap();
        let legacy_backup = root.join("legacy-backups").join("before-v02.db");
        fs::create_dir_all(legacy_backup.parent().unwrap()).unwrap();
        fs::write(&legacy_backup, b"legacy backup marker").unwrap();
        sqlx::query("INSERT INTO legacy_import VALUES(1,?,?)")
            .bind(local_uid)
            .bind(legacy_backup.to_string_lossy().as_ref())
            .execute(&mut reg)
            .await
            .unwrap();
        reg.close().await.unwrap();

        let ws_dir = root.join("workspaces").join(local_uid);
        fs::create_dir_all(&ws_dir).unwrap();
        let mut db = open(&ws_dir.join("workbench.db"), true, false)
            .await
            .unwrap();
        MIGRATOR.run_direct(&mut db).await.unwrap();
        let sample: serde_json::Value =
            serde_json::from_str(include_str!("../../examples/generic.json")).unwrap();
        let mut tx = db.begin().await.unwrap();
        crate::replace_rows(&mut tx, &sample).await.unwrap();
        sqlx::query("INSERT INTO settings VALUES('theme','dark')")
            .execute(&mut *tx)
            .await
            .unwrap();
        sqlx::query("INSERT INTO assistant_conversations(id,title,created_at,updated_at) VALUES('jc-conv','保留对话','0','0')")
            .execute(&mut *tx)
            .await
            .unwrap();
        tx.commit().await.unwrap();
        let expected_doc = crate::assistant_operations::load(&mut db).await.unwrap();
        db.close().await.unwrap();

        crate::workspace::set_avatar(&ws_dir, Some(sample_png_base64())).unwrap();
        cloud_accounts::write_or_update_link(
            &ws_dir,
            CloudLink {
                local_user_id: local_uid.into(),
                cloud_user_id: cloud_uid.into(),
                account_name: "JouCristian".into(),
                linked_at: "2026-12-01T10:00:00Z".into(),
            },
        )
        .unwrap();

        let sync_scope =
            crate::cloud_sync::compute_scope(root, &test_origin(), local_uid, cloud_uid);
        fs::write(
            ws_dir.join("cloud-sync-v1.json"),
            serde_json::to_vec(&json!({
                "scope": sync_scope,
                "enabled": true,
                "saved": {
                    "revision": 4,
                    "write_id": "00000000-0000-4000-8000-000000000099",
                    "hash": "existing-hash",
                    "synced_at": "2026-12-01T12:00:00Z"
                },
                "pending": null
            }))
            .unwrap(),
        )
        .unwrap();

        expected_doc
    }

    #[tokio::test]
    async fn joucristian_legacy_workspace_adopts_seamlessly_with_backup_and_old_schema_compatibility(
    ) {
        let root = tempfile::tempdir().unwrap();
        let local_uid = Uuid::new_v4().to_string();
        let cloud_uid = Uuid::new_v4().to_string();
        let before = seed_paired_joucristian_fixture(root.path(), &local_uid, &cloud_uid).await;

        let accounts = Accounts::at(root.path().to_owned());
        let adopted_uid = accounts
            .adopt_or_create_workspace(
                &test_origin(),
                &WorkspaceIdentity {
                    cloud_user_id: cloud_uid.clone(),
                    local_user_id: local_uid.clone(),
                    account_name: "JouCristian".into(),
                    legacy_approved: true,
                },
                "joucristian@example.test",
            )
            .await
            .unwrap();
        assert_eq!(adopted_uid, local_uid);

        // Pre-migration accounts.db backup must exist and be valid SQLite.
        let backup_file = root
            .path()
            .join("legacy-backups")
            .join(format!("accounts-before-unified-{local_uid}.db"));
        assert!(backup_file.exists());
        let mut backup_conn = open(&backup_file, false, true).await.unwrap();
        let old_display: String =
            sqlx::query_scalar("SELECT display_name FROM accounts WHERE uid=?")
                .bind(&local_uid)
                .fetch_one(&mut backup_conn)
                .await
                .unwrap();
        assert_eq!(old_display, "旧显示名");
        backup_conn.close().await.unwrap();

        // Original business SQLite, settings, conversations, avatar, cloud-link, and sync cursor must be intact.
        let session = accounts.session(local_uid.clone(), None);
        let mut ws_conn = session.connect().await.unwrap();
        assert_eq!(
            crate::assistant_operations::load(&mut ws_conn)
                .await
                .unwrap(),
            before
        );
        let theme: String = sqlx::query_scalar("SELECT value FROM settings WHERE key='theme'")
            .fetch_one(&mut ws_conn)
            .await
            .unwrap();
        assert_eq!(theme, "dark");
        let conv: String = sqlx::query_scalar("SELECT title FROM assistant_conversations")
            .fetch_one(&mut ws_conn)
            .await
            .unwrap();
        assert_eq!(conv, "保留对话");
        ws_conn.close().await.unwrap();

        let mut reg = accounts.registry().await.unwrap();
        let loaded_profile = profile(&mut reg, &session).await.unwrap();
        assert_eq!(loaded_profile.uid, local_uid);
        assert_eq!(loaded_profile.cloud_uid, cloud_uid);
        assert_eq!(loaded_profile.username, "JouCristian");
        assert_eq!(loaded_profile.display_name, "JouCristian");
        assert_eq!(loaded_profile.email, "joucristian@example.test");
        assert!(loaded_profile.avatar.is_some());

        // Legacy Argon2 password_hash, recovery_codes, and 6-column INSERT compatibility preserved for rollback!
        let preserved_hash: String =
            sqlx::query_scalar("SELECT password_hash FROM accounts WHERE uid=?")
                .bind(&local_uid)
                .fetch_one(&mut reg)
                .await
                .unwrap();
        assert_eq!(
            preserved_hash,
            "$argon2id$v=19$m=19456,t=2,p=1$fixture$fixturehashpreserved"
        );
        let codes_count: i64 =
            sqlx::query_scalar("SELECT count(*) FROM recovery_codes WHERE uid=?")
                .bind(&local_uid)
                .fetch_one(&mut reg)
                .await
                .unwrap();
        assert_eq!(codes_count, 1);
        sqlx::query("INSERT INTO accounts VALUES(?,?,?,?,?,?)")
            .bind(Uuid::new_v4().to_string())
            .bind("RollbackCheck")
            .bind("rollbackcheck")
            .bind("RollbackCheck")
            .bind("hash")
            .bind("2026-12-02T00:00:00Z")
            .execute(&mut reg)
            .await
            .unwrap();

        let link = cloud_accounts::read_link(&session.dir, &local_uid)
            .unwrap()
            .unwrap();
        assert_eq!(link.linked_at, "2026-12-01T10:00:00Z");
        let sync_json: serde_json::Value =
            serde_json::from_slice(&fs::read(session.dir.join("cloud-sync-v1.json")).unwrap())
                .unwrap();
        assert_eq!(sync_json["saved"]["revision"], 4);
    }

    #[tokio::test]
    async fn unmigrated_legacy_db_or_mapping_conflicts_pause_and_roll_back_without_replacing_data()
    {
        // 1. Unmigrated v0.1 root workbench.db blocks new workspace creation.
        let unmigrated_root = tempfile::tempdir().unwrap();
        fs::write(
            unmigrated_root.path().join("workbench.db"),
            b"v01-sqlite-data",
        )
        .unwrap();
        let unmigrated_accounts = Accounts::at(unmigrated_root.path().to_owned());
        let newcomer_id = Uuid::new_v4().to_string();
        let err = unmigrated_accounts
            .adopt_or_create_workspace(
                &test_origin(),
                &WorkspaceIdentity {
                    cloud_user_id: newcomer_id.clone(),
                    local_user_id: newcomer_id,
                    account_name: "NewUser".into(),
                    legacy_approved: false,
                },
                "new@example.test",
            )
            .await
            .unwrap_err();
        assert!(err.contains("尚未完成迁移"));
        assert!(!unmigrated_root.path().join("workspaces").exists());

        // 2. Unlinked legacy account with same name blocks guessing or replacing its workspace.
        let root = tempfile::tempdir().unwrap();
        let old_local_uid = Uuid::new_v4().to_string();
        let accounts = Accounts::at(root.path().to_owned());
        let mut reg = accounts.registry().await.unwrap();
        sqlx::query("INSERT INTO accounts VALUES(?,?,?,?,?,?)")
            .bind(&old_local_uid)
            .bind("LegacyUser")
            .bind("legacyuser")
            .bind("LegacyUser")
            .bind("legacy-hash")
            .bind("2026-11-20T00:00:00Z")
            .execute(&mut reg)
            .await
            .unwrap();
        reg.close().await.unwrap();
        let old_ws = root.path().join("workspaces").join(&old_local_uid);
        fs::create_dir_all(&old_ws).unwrap();
        fs::write(old_ws.join("workbench.db"), b"precious-unlinked-data").unwrap();

        let cloud_same_name = Uuid::new_v4().to_string();
        assert!(accounts
            .adopt_or_create_workspace(
                &test_origin(),
                &WorkspaceIdentity {
                    cloud_user_id: cloud_same_name.clone(),
                    local_user_id: cloud_same_name.clone(),
                    account_name: "legacyUSER".into(),
                    legacy_approved: false,
                },
                "legacy@example.test",
            )
            .await
            .is_err());
        assert!(!root
            .path()
            .join("workspaces")
            .join(&cloud_same_name)
            .exists());
        assert_eq!(
            fs::read(old_ws.join("workbench.db")).unwrap(),
            b"precious-unlinked-data"
        );

        // 3. Approved pair pointing to an existing workspace that lacks cloud-link-v1.json pauses safely.
        assert!(accounts
            .adopt_or_create_workspace(
                &test_origin(),
                &WorkspaceIdentity {
                    cloud_user_id: cloud_same_name,
                    local_user_id: old_local_uid.clone(),
                    account_name: "LegacyUser".into(),
                    legacy_approved: true,
                },
                "legacy@example.test",
            )
            .await
            .is_err());

        // 4. Corrupted migration checksum rolls back without recording cloud_accounts.
        let corrupt_root = tempfile::tempdir().unwrap();
        let local_uid = Uuid::new_v4().to_string();
        let cloud_uid = Uuid::new_v4().to_string();
        seed_paired_joucristian_fixture(corrupt_root.path(), &local_uid, &cloud_uid).await;
        let mut ws_db = open(
            &corrupt_root
                .path()
                .join("workspaces")
                .join(&local_uid)
                .join("workbench.db"),
            false,
            false,
        )
        .await
        .unwrap();
        sqlx::query("UPDATE _sqlx_migrations SET checksum=? WHERE version=12")
            .bind(vec![9u8; 48])
            .execute(&mut ws_db)
            .await
            .unwrap();
        ws_db.close().await.unwrap();

        let corrupt_accounts = Accounts::at(corrupt_root.path().to_owned());
        assert!(corrupt_accounts
            .adopt_or_create_workspace(
                &test_origin(),
                &WorkspaceIdentity {
                    cloud_user_id: cloud_uid,
                    local_user_id: local_uid,
                    account_name: "JouCristian".into(),
                    legacy_approved: true,
                },
                "joucristian@example.test",
            )
            .await
            .is_err());
        let mut reg = corrupt_accounts.registry().await.unwrap();
        let adopted_count: i64 = sqlx::query_scalar("SELECT count(*) FROM cloud_accounts")
            .fetch_one(&mut reg)
            .await
            .unwrap();
        assert_eq!(adopted_count, 0);
    }

    #[tokio::test]
    async fn two_new_cloud_accounts_stay_isolated_by_immutable_cloud_uid() {
        let root = tempfile::tempdir().unwrap();
        let accounts = Accounts::at(root.path().to_owned());
        let uid_a = Uuid::new_v4().to_string();
        let uid_b = Uuid::new_v4().to_string();

        for (uid, name, email) in [
            (&uid_a, "AliceCloud", "alice@example.test"),
            (&uid_b, "BobCloud", "bob@example.test"),
        ] {
            let local_uid = accounts
                .adopt_or_create_workspace(
                    &test_origin(),
                    &WorkspaceIdentity {
                        cloud_user_id: uid.clone(),
                        local_user_id: uid.clone(),
                        account_name: name.into(),
                        legacy_approved: false,
                    },
                    email,
                )
                .await
                .unwrap();
            assert_eq!(&local_uid, uid);
        }

        let session_a = accounts.session(uid_a.clone(), None);
        let session_b = accounts.session(uid_b.clone(), None);
        let mut db_a = session_a.connect().await.unwrap();
        sqlx::query("INSERT INTO projects(id,title,created_at,updated_at) VALUES('p1','Alice Only','0','0')")
            .execute(&mut db_a)
            .await
            .unwrap();
        db_a.close().await.unwrap();

        let mut db_b = session_b.connect().await.unwrap();
        let b_projects: i64 = sqlx::query_scalar("SELECT count(*) FROM projects")
            .fetch_one(&mut db_b)
            .await
            .unwrap();
        assert_eq!(b_projects, 0);
    }

    #[tokio::test]
    async fn verify_existing_workspace_db_upgrades_pre_v2_database_with_backup() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("workbench.db");
        let mut conn = open(&db_path, true, false).await.unwrap();
        // Run migrations 001..012 only (simulating an existing V1 desktop database)
        let v1_migrations: Vec<_> = MIGRATOR
            .iter()
            .filter(|m| m.version <= 12)
            .cloned()
            .collect();
        let v1_migrator = sqlx::migrate::Migrator {
            migrations: std::borrow::Cow::Owned(v1_migrations),
            ..sqlx::migrate::Migrator::DEFAULT
        };
        v1_migrator.run_direct(&mut conn).await.unwrap();
        sqlx::query("INSERT INTO tasks(id,title,notes,priority,status,created_at,updated_at) VALUES('11111111-1111-4111-8111-111111111111','V1 Task','','medium','todo','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')")
            .execute(&mut conn)
            .await
            .unwrap();
        conn.close().await.unwrap();

        // Running verify_existing_workspace_db (now also called in Accounts::bootstrap) upgrades to 013!
        verify_existing_workspace_db(&db_path).await.unwrap();

        let mut upgraded = open(&db_path, false, true).await.unwrap();
        let tint: Option<String> = sqlx::query_scalar(
            "SELECT tint FROM tasks WHERE id='11111111-1111-4111-8111-111111111111'",
        )
        .fetch_one(&mut upgraded)
        .await
        .unwrap();
        assert!(tint.is_none());
        let focus_table: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM sqlite_schema WHERE type='table' AND name='focus_sessions'",
        )
        .fetch_one(&mut upgraded)
        .await
        .unwrap();
        assert_eq!(focus_table, 1);
        upgraded.close().await.unwrap();

        let backups_dir = dir.path().join("backups");
        let backup_count = fs::read_dir(&backups_dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .starts_with("before-migration-v13-")
            })
            .count();
        assert_eq!(backup_count, 1);
    }
}
