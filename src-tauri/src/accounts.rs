use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::{Connection, Row, SqliteConnection};
use std::{
    ops::Deref,
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::Manager;
use tokio::sync::{watch, Mutex, OwnedRwLockReadGuard, RwLock};
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;
use zeroize::Zeroizing;

pub type Result<T> = std::result::Result<T, String>;
pub const SESSION_EXPIRED: &str = "登录会话已失效，请重新登录";
const REMEMBER_DAYS: i64 = 30;
const MAX_FAILURES: i64 = 5;
const LOCK_SECONDS: i64 = 15 * 60;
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
);";

#[derive(Clone, Serialize)]
pub struct Profile {
    pub uid: String,
    pub username: String,
    pub display_name: String,
    pub created_at: String,
    pub avatar: Option<String>,
}

#[derive(Serialize)]
pub struct Login {
    token: String,
    profile: Profile,
}

#[derive(Serialize)]
pub struct Registration {
    login: Login,
    recovery_codes: Vec<String>,
    migration_backup: Option<String>,
}

#[derive(Serialize)]
pub struct Bootstrap {
    login: Option<Login>,
    legacy_pending: bool,
    setup_username: Option<String>,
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
    use_legacy_key: bool,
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
            return Ok(Self::at(path, false));
        }
        Ok(Self::at(root, true))
    }

    pub fn at(root: PathBuf, use_legacy_key: bool) -> Self {
        let vault = format!(
            "org.localworkbench.desktop/{}",
            digest(&root.to_string_lossy())
        );
        Self {
            root,
            active: Arc::new(RwLock::new(None)),
            vault,
            security: Mutex::new(()),
            use_legacy_key,
        }
    }

    async fn registry(&self) -> Result<SqliteConnection> {
        std::fs::create_dir_all(&self.root).map_err(|_| "无法建立本地账户目录")?;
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
        keyring::Entry::new(&self.vault, "remembered-session")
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

    fn setup_username(&self) -> Result<Option<String>> {
        match std::fs::read_to_string(self.root.join("initial-username.txt")) {
            Ok(value) => username(&value).map(|(name, _)| Some(name)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err("无法读取指定的首次迁移账户".into()),
        }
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

    async fn bootstrap(&self) -> Result<Bootstrap> {
        let mut active = self.active.write().await;
        let mut conn = self.registry().await?;
        let pending = self.legacy_pending(&mut conn).await?;
        if active.is_none() {
            let remembered = match self.remember_entry()?.get_password() {
                Ok(token) => Some(token),
                Err(keyring::Error::NoEntry | keyring::Error::NoStorageAccess(_)) => None,
                Err(_) => None,
            };
            if let Some(token) = remembered {
                let hash = digest(&token);
                let uid: Option<String> = sqlx::query_scalar(
                    "SELECT uid FROM remembered_sessions WHERE digest=? AND expires_at>?",
                )
                .bind(&hash)
                .bind(timestamp())
                .fetch_optional(&mut conn)
                .await
                .map_err(auth_db)?;
                if let Some(uid) = uid {
                    let session = self.session(uid, Some(hash));
                    session.connect().await?;
                    *active = Some(session);
                }
            }
        }
        let login = match active.as_ref().filter(|s| !*s.ended.borrow()) {
            Some(session) => Some(login_info(&mut conn, session).await?),
            None => None,
        };
        let setup_username = if pending {
            self.setup_username()?
        } else {
            None
        };
        Ok(Bootstrap {
            login,
            legacy_pending: pending,
            setup_username,
        })
    }

    async fn register(&self, name: String, password: String) -> Result<Registration> {
        let password = Zeroizing::new(password);
        let (name, normalized) = username(&name)?;
        validate_password(&password)?;
        let mut active = self.active.write().await;
        require_signed_out(&active)?;
        let mut conn = self.registry().await?;
        let mut tx = conn.begin_with("BEGIN IMMEDIATE").await.map_err(auth_db)?;
        if identity(&mut tx, &normalized).await?.is_some() {
            return Err("该用户名已被使用".into());
        }
        let pending = self.legacy_pending(&mut tx).await?;
        if pending {
            let accounts: i64 = sqlx::query_scalar("SELECT count(*) FROM accounts")
                .fetch_one(&mut *tx)
                .await
                .map_err(auth_db)?;
            if accounts != 0 {
                return Err("旧数据的账户归属需要人工确认，迁移已暂停".into());
            }
            if let Some(value) = self.setup_username()? {
                if username(&value)?.1 != normalized {
                    return Err("请使用首次迁移指定的账户名称".into());
                }
            }
        }
        let hash = hash_password(password).await?;
        let uid = Uuid::new_v4().to_string();
        let session = self.session(uid.clone(), None);
        let mut prepared = crate::workspace::prepare(&self.root, &uid, pending).await?;
        let created = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO accounts VALUES(?,?,?,?,?,?)")
            .bind(&uid)
            .bind(&name)
            .bind(&normalized)
            .bind(&name)
            .bind(hash)
            .bind(&created)
            .execute(&mut *tx)
            .await
            .map_err(auth_db)?;
        if let Some(backup) = prepared.backup.as_ref() {
            sqlx::query("INSERT INTO legacy_import VALUES(1,?,?)")
                .bind(&uid)
                .bind(backup.to_string_lossy().as_ref())
                .execute(&mut *tx)
                .await
                .map_err(auth_db)?;
        }
        let codes = rotate_codes(&mut tx, &uid).await?;
        prepared.publish(&session.dir)?;
        if pending && self.use_legacy_key {
            crate::assistant::copy_legacy_key(&uid)?;
        }
        let login = login_info(&mut tx, &session).await?;
        tx.commit().await.map_err(auth_db)?;
        prepared.complete();
        *active = Some(session);
        Ok(Registration {
            login,
            recovery_codes: codes,
            migration_backup: prepared
                .backup
                .take()
                .map(|path| path.to_string_lossy().into_owned()),
        })
    }

    async fn login(&self, name: String, password: String, remember: bool) -> Result<Login> {
        let password = Zeroizing::new(password);
        let (_, normalized) = username(&name).map_err(|_| "账户名称或密码不正确")?;
        let mut active = self.active.write().await;
        require_signed_out(&active)?;
        let mut conn = self.registry().await?;
        let subject = format!("login:{normalized}");
        check_attempts(&mut conn, &subject).await?;
        let record = identity(&mut conn, &normalized).await?;
        let valid = verify_password(password, record.as_ref().map(|r| r.1.clone())).await?;
        let Some((uid, _)) = record.filter(|_| valid) else {
            record_failure(&mut conn, &subject).await?;
            return Err("账户名称或密码不正确".into());
        };
        let mut session = self.session(uid, None);
        session.connect().await?;
        let result = login_info(&mut conn, &session).await?;
        let mut tx = conn.begin_with("BEGIN IMMEDIATE").await.map_err(auth_db)?;
        clear_attempts(&mut tx, &subject).await?;
        sqlx::query("DELETE FROM remembered_sessions")
            .execute(&mut *tx)
            .await
            .map_err(auth_db)?;
        if remember {
            let token = Zeroizing::new(random_token());
            let hash = digest(&token);
            sqlx::query("INSERT INTO remembered_sessions VALUES(?,?,?)")
                .bind(&hash)
                .bind(&session.uid)
                .bind(timestamp() + REMEMBER_DAYS * 86400)
                .execute(&mut *tx)
                .await
                .map_err(auth_db)?;
            self.remember_entry()?
                .set_password(&token)
                .map_err(|_| "无法保存登录状态，请取消勾选后重试")?;
            session.remember_digest = Some(hash);
        }
        tx.commit().await.map_err(auth_db)?;
        *active = Some(session);
        Ok(result)
    }

    async fn logout(&self, app: &tauri::AppHandle, token: &str) -> Result<()> {
        let current = self.lease(token).await?;
        let uid = current.uid.clone();
        let mut conn = self.registry().await?;
        sqlx::query("DELETE FROM remembered_sessions WHERE uid=? AND digest=?")
            .bind(uid)
            .bind(&current.remember_digest)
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
            if let Ok(entry) = self.remember_entry() {
                let _ = entry.delete_credential();
            }
        }
        Ok(())
    }

    async fn recover(&self, name: String, code: String, password: String) -> Result<Vec<String>> {
        let password = Zeroizing::new(password);
        let code = Zeroizing::new(code);
        let (_, normalized) = username(&name).map_err(|_| "账户名称或恢复码不正确")?;
        validate_password(&password)?;
        let active = self.active.write().await;
        require_signed_out(&active)?;
        let mut conn = self.registry().await?;
        let subject = format!("recover:{normalized}");
        check_attempts(&mut conn, &subject).await?;
        let record = identity(&mut conn, &normalized).await?;
        let mut tx = conn.begin_with("BEGIN IMMEDIATE").await.map_err(auth_db)?;
        let uid = record.map(|r| r.0).unwrap_or_default();
        let hash = Uuid::parse_str(code.trim())
            .ok()
            .map(|value| digest(&value.to_string()));
        let used = sqlx::query("DELETE FROM recovery_codes WHERE uid=? AND digest=?")
            .bind(&uid)
            .bind(hash)
            .execute(&mut *tx)
            .await
            .map_err(auth_db)?;
        if used.rows_affected() != 1 {
            tx.rollback().await.map_err(auth_db)?;
            record_failure(&mut conn, &subject).await?;
            return Err("账户名称或恢复码不正确".into());
        }
        save_password(&mut tx, &uid, hash_password(password).await?).await?;
        let codes = rotate_codes(&mut tx, &uid).await?;
        clear_attempts(&mut tx, &subject).await?;
        sqlx::query("DELETE FROM auth_failures WHERE subject=?")
            .bind(format!("login:{normalized}"))
            .execute(&mut *tx)
            .await
            .map_err(auth_db)?;
        tx.commit().await.map_err(auth_db)?;
        Ok(codes)
    }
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

fn username(input: &str) -> Result<(String, String)> {
    let name: String = input.trim().nfkc().collect();
    if !(3..=32).contains(&name.chars().count())
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || "._-".contains(c))
    {
        return Err("账户名称需为 3–32 个字，可使用字母、数字、点、下划线和短横线".into());
    }
    let key = name.to_lowercase();
    Ok((name, key))
}

fn validate_password(password: &str) -> Result<()> {
    if password.chars().count() < 10 || password.len() > 256 {
        return Err("密码至少 10 个字符，且不能超过 256 字节".into());
    }
    Ok(())
}

async fn hash_password(password: Zeroizing<String>) -> Result<String> {
    tokio::task::spawn_blocking(move || {
        let salt =
            SaltString::encode_b64(Uuid::new_v4().as_bytes()).map_err(|_| "无法生成密码盐")?;
        Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map(|hash| hash.to_string())
            .map_err(|_| "无法安全处理密码".into())
    })
    .await
    .map_err(|_| "密码服务暂不可用")?
}

async fn verify_password(password: Zeroizing<String>, hash: Option<String>) -> Result<bool> {
    if password.len() > 256 {
        return Ok(false);
    }
    tokio::task::spawn_blocking(move || {
        let Some(hash) = hash else {
            let salt = SaltString::encode_b64(&[0; 16]).map_err(|_| "密码服务异常")?;
            let _ = Argon2::default().hash_password(password.as_bytes(), &salt);
            return Ok(false);
        };
        let parsed = PasswordHash::new(&hash).map_err(|_| "账户密码记录无效")?;
        Ok(Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok())
    })
    .await
    .map_err(|_| "密码服务暂不可用")?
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

async fn identity(conn: &mut SqliteConnection, key: &str) -> Result<Option<(String, String)>> {
    sqlx::query_as("SELECT uid,password_hash FROM accounts WHERE username_key=?")
        .bind(key)
        .fetch_optional(conn)
        .await
        .map_err(auth_db)
}

async fn profile(conn: &mut SqliteConnection, session: &Session) -> Result<Profile> {
    let row = sqlx::query("SELECT username,display_name,created_at FROM accounts WHERE uid=?")
        .bind(&session.uid)
        .fetch_one(conn)
        .await
        .map_err(auth_db)?;
    Ok(Profile {
        uid: session.uid.clone(),
        username: row.get("username"),
        display_name: row.get("display_name"),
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

async fn check_attempts(conn: &mut SqliteConnection, subject: &str) -> Result<()> {
    let blocked: i64 = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM auth_failures WHERE expires_at>? AND
         ((subject=? AND attempts>=?) OR (subject='device' AND attempts>=30)))",
    )
    .bind(timestamp())
    .bind(subject)
    .bind(MAX_FAILURES)
    .fetch_one(conn)
    .await
    .map_err(auth_db)?;
    if blocked != 0 {
        Err("尝试次数过多，请 15 分钟后重试".into())
    } else {
        Ok(())
    }
}

async fn record_failure(conn: &mut SqliteConnection, subject: &str) -> Result<()> {
    let now = timestamp();
    let mut tx = conn.begin().await.map_err(auth_db)?;
    sqlx::query("DELETE FROM auth_failures WHERE expires_at<=?")
        .bind(now)
        .execute(&mut *tx)
        .await
        .map_err(auth_db)?;
    for key in [subject, "device"] {
        sqlx::query(
            "INSERT INTO auth_failures VALUES(?,1,?) ON CONFLICT(subject)
                     DO UPDATE SET attempts=attempts+1,expires_at=excluded.expires_at",
        )
        .bind(key)
        .bind(now + LOCK_SECONDS)
        .execute(&mut *tx)
        .await
        .map_err(auth_db)?;
    }
    tx.commit().await.map_err(auth_db)
}

async fn clear_attempts(conn: &mut SqliteConnection, subject: &str) -> Result<()> {
    sqlx::query("DELETE FROM auth_failures WHERE subject=?")
        .bind(subject)
        .execute(conn)
        .await
        .map_err(auth_db)?;
    Ok(())
}

async fn rotate_codes(conn: &mut SqliteConnection, uid: &str) -> Result<Vec<String>> {
    sqlx::query("DELETE FROM recovery_codes WHERE uid=?")
        .bind(uid)
        .execute(&mut *conn)
        .await
        .map_err(auth_db)?;
    let mut codes = Vec::new();
    for _ in 0..8 {
        let code = Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO recovery_codes VALUES(?,?)")
            .bind(digest(&code))
            .bind(uid)
            .execute(&mut *conn)
            .await
            .map_err(auth_db)?;
        codes.push(code);
    }
    Ok(codes)
}

async fn save_password(conn: &mut SqliteConnection, uid: &str, hash: String) -> Result<()> {
    sqlx::query("UPDATE accounts SET password_hash=? WHERE uid=?")
        .bind(hash)
        .bind(uid)
        .execute(&mut *conn)
        .await
        .map_err(auth_db)?;
    sqlx::query("DELETE FROM remembered_sessions WHERE uid=?")
        .bind(uid)
        .execute(&mut *conn)
        .await
        .map_err(auth_db)?;
    Ok(())
}

async fn confirm_password(conn: &mut SqliteConnection, uid: &str, password: String) -> Result<()> {
    let password = Zeroizing::new(password);
    let subject = format!("security:{uid}");
    check_attempts(conn, &subject).await?;
    let hash = sqlx::query_scalar("SELECT password_hash FROM accounts WHERE uid=?")
        .bind(uid)
        .fetch_one(&mut *conn)
        .await
        .map_err(auth_db)?;
    if !verify_password(password, Some(hash)).await? {
        record_failure(conn, &subject).await?;
        return Err("当前密码不正确".into());
    }
    clear_attempts(conn, &subject).await
}

pub(crate) async fn verify_for_cloud_link(
    app: &tauri::AppHandle,
    account: &Session,
    password: String,
) -> Result<()> {
    let accounts = app.state::<Accounts>();
    let _security = accounts.security.lock().await;
    confirm_password(&mut accounts.registry().await?, &account.uid, password).await
}

pub(crate) async fn cloud_link_display_name(
    app: &tauri::AppHandle,
    account: &Session,
) -> Result<String> {
    let mut conn = app.state::<Accounts>().registry().await?;
    sqlx::query_scalar("SELECT display_name FROM accounts WHERE uid=?")
        .bind(&account.uid)
        .fetch_one(&mut conn)
        .await
        .map_err(auth_db)
}

#[tauri::command]
pub async fn auth_bootstrap(app: tauri::AppHandle) -> Result<Bootstrap> {
    app.state::<Accounts>().bootstrap().await
}
#[tauri::command]
pub async fn auth_register(
    app: tauri::AppHandle,
    username: String,
    password: String,
) -> Result<Registration> {
    app.state::<Accounts>().register(username, password).await
}
#[tauri::command]
pub async fn auth_login(
    app: tauri::AppHandle,
    username: String,
    password: String,
    remember: bool,
) -> Result<Login> {
    app.state::<Accounts>()
        .login(username, password, remember)
        .await
}
#[tauri::command]
pub async fn auth_logout(app: tauri::AppHandle, session: String) -> Result<()> {
    app.state::<Accounts>().logout(&app, &session).await?;
    app.state::<crate::cloud_sync::CloudSync>()
        .clear_session()
        .await;
    Ok(())
}
#[tauri::command]
pub async fn auth_recover(
    app: tauri::AppHandle,
    username: String,
    code: String,
    password: String,
) -> Result<Vec<String>> {
    app.state::<Accounts>()
        .recover(username, code, password)
        .await
}

#[tauri::command]
pub async fn auth_update_profile(
    app: tauri::AppHandle,
    session: String,
    name: String,
    display_name: String,
) -> Result<Profile> {
    let account = lease(&app, &session).await?;
    let (name, key) = username(&name)?;
    let display_name = display_name.trim();
    if display_name.is_empty()
        || display_name.chars().count() > 48
        || display_name.chars().any(char::is_control)
    {
        return Err("显示名称需为 1–48 个字符".into());
    }
    let mut conn = app.state::<Accounts>().registry().await?;
    sqlx::query("UPDATE accounts SET username=?,username_key=?,display_name=? WHERE uid=?")
        .bind(name)
        .bind(key)
        .bind(display_name)
        .bind(&account.uid)
        .execute(&mut conn)
        .await
        .map_err(|e| {
            if e.as_database_error()
                .is_some_and(|e| e.is_unique_violation())
            {
                "该用户名已被使用".into()
            } else {
                auth_db(e)
            }
        })?;
    profile(&mut conn, &account).await
}

#[tauri::command]
pub async fn auth_change_password(
    app: tauri::AppHandle,
    session: String,
    old_password: String,
    new_password: String,
) -> Result<()> {
    let account = lease(&app, &session).await?;
    let accounts = app.state::<Accounts>();
    let _security = accounts.security.lock().await;
    let new_password = Zeroizing::new(new_password);
    validate_password(&new_password)?;
    let mut conn = accounts.registry().await?;
    confirm_password(&mut conn, &account.uid, old_password).await?;
    let hash = hash_password(new_password).await?;
    let mut tx = conn.begin_with("BEGIN IMMEDIATE").await.map_err(auth_db)?;
    save_password(&mut tx, &account.uid, hash).await?;
    tx.commit().await.map_err(auth_db)
}

#[tauri::command]
pub async fn auth_rotate_codes(
    app: tauri::AppHandle,
    session: String,
    password: String,
) -> Result<Vec<String>> {
    let account = lease(&app, &session).await?;
    let accounts = app.state::<Accounts>();
    let _security = accounts.security.lock().await;
    let mut conn = accounts.registry().await?;
    confirm_password(&mut conn, &account.uid, password).await?;
    let mut tx = conn.begin_with("BEGIN IMMEDIATE").await.map_err(auth_db)?;
    let codes = rotate_codes(&mut tx, &account.uid).await?;
    tx.commit().await.map_err(auth_db)?;
    Ok(codes)
}

#[tauri::command]
pub async fn auth_avatar(
    app: tauri::AppHandle,
    session: String,
    data: Option<String>,
) -> Result<Profile> {
    let account = lease(&app, &session).await?;
    let dir = account.dir.clone();
    tokio::task::spawn_blocking(move || crate::workspace::set_avatar(&dir, data))
        .await
        .map_err(|_| "头像处理失败")??;
    profile(&mut app.state::<Accounts>().registry().await?, &account).await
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

    async fn seed_legacy(root: &Path) -> SqliteConnection {
        let mut db = open(&root.join("workbench.db"), true, false).await.unwrap();
        MIGRATOR.run(&mut db).await.unwrap();
        let sample = serde_json::from_str(include_str!("../../examples/generic.json")).unwrap();
        let mut tx = db.begin().await.unwrap();
        crate::replace_rows(&mut tx, &sample).await.unwrap();
        sqlx::query("INSERT INTO settings VALUES('theme','dark')")
            .execute(&mut *tx)
            .await
            .unwrap();
        sqlx::query("INSERT INTO assistant_conversations(id,title,created_at,updated_at) VALUES('fixture','Fixture','0','0')")
            .execute(&mut *tx).await.unwrap();
        tx.commit().await.unwrap();
        db
    }

    #[tokio::test]
    async fn initial_owner_migrates_without_touching_source_and_other_account_is_empty() {
        let root = tempfile::tempdir().unwrap();
        let mut legacy = seed_legacy(root.path()).await;
        let before = crate::assistant_operations::load(&mut legacy)
            .await
            .unwrap();
        let accounts = Accounts::at(root.path().to_owned(), false);
        std::fs::write(root.path().join("initial-username.txt"), "LegacyOwner").unwrap();
        assert!(accounts
            .register("DifferentName".into(), "fixture-secret-one".into())
            .await
            .is_err());
        let registration = accounts
            .register("LegacyOwner".into(), "fixture-secret-one".into())
            .await
            .unwrap();
        assert_eq!(registration.recovery_codes.len(), 8);
        let token = registration.login.token;
        let uid = registration.login.profile.uid;
        let account = accounts.lease(&token).await.unwrap();
        let mut db = account.connect().await.unwrap();
        assert_eq!(
            crate::assistant_operations::load(&mut db).await.unwrap(),
            before
        );
        for (sql, expected) in [
            ("SELECT value FROM settings WHERE key='theme'", "dark"),
            ("SELECT title FROM assistant_conversations", "Fixture"),
        ] {
            let value: String = sqlx::query_scalar(sql).fetch_one(&mut db).await.unwrap();
            assert_eq!(value, expected);
        }
        let mut backup = open(
            Path::new(&registration.migration_backup.unwrap()),
            false,
            true,
        )
        .await
        .unwrap();
        assert_eq!(
            crate::assistant_operations::load(&mut backup)
                .await
                .unwrap(),
            before
        );
        assert_eq!(
            crate::assistant_operations::load(&mut legacy)
                .await
                .unwrap(),
            before
        );
        drop(account);
        *accounts.active.write().await = None;
        let second = accounts
            .register("SecondOwner".into(), "fixture-secret-two".into())
            .await
            .unwrap();
        assert_ne!(uid, second.login.profile.uid);
        assert!(accounts.lease(&token).await.is_err());
        let second = accounts.lease(&second.login.token).await.unwrap();
        let mut other = second.connect().await.unwrap();
        let n: i64 = sqlx::query_scalar("SELECT (SELECT count(*) FROM tasks)+(SELECT count(*) FROM settings)+(SELECT count(*) FROM assistant_conversations)")
            .fetch_one(&mut other).await.unwrap();
        assert_eq!(n, 0);
        assert!(sqlx::query("SELECT * FROM accounts")
            .fetch_all(&mut other)
            .await
            .is_err());
    }

    #[tokio::test]
    async fn incompatible_legacy_migration_has_no_published_workspace_or_account() {
        let root = tempfile::tempdir().unwrap();
        let mut legacy = seed_legacy(root.path()).await;
        sqlx::query("UPDATE _sqlx_migrations SET checksum=? WHERE version=12")
            .bind(vec![1u8; 48])
            .execute(&mut legacy)
            .await
            .unwrap();
        let before = crate::assistant_operations::load(&mut legacy)
            .await
            .unwrap();
        let accounts = Accounts::at(root.path().to_owned(), false);
        assert!(accounts
            .register("LegacyOwner".into(), "fixture-secret-one".into())
            .await
            .is_err());
        let mut db = accounts.registry().await.unwrap();
        let total: i64 = sqlx::query_scalar("SELECT count(*) FROM accounts")
            .fetch_one(&mut db)
            .await
            .unwrap();
        assert_eq!(total, 0);
        assert!(accounts.legacy_pending(&mut db).await.unwrap());
        assert_eq!(
            std::fs::read_dir(root.path().join("workspaces"))
                .unwrap()
                .count(),
            0
        );
        assert_eq!(
            std::fs::read_dir(root.path().join("legacy-backups"))
                .unwrap()
                .count(),
            1
        );
        assert_eq!(
            crate::assistant_operations::load(&mut legacy)
                .await
                .unwrap(),
            before
        );
    }

    #[tokio::test]
    #[ignore = "Set WORKBENCH_LEGACY_PREFLIGHT to an authorized source; the source is opened read-only"]
    async fn verify_private_legacy_copy() {
        let source = PathBuf::from(std::env::var_os("WORKBENCH_LEGACY_PREFLIGHT").unwrap());
        let sandbox = tempfile::tempdir().unwrap();
        let mut reader = open(&source, false, true).await.unwrap();
        sqlx::query("VACUUM INTO ?")
            .bind(
                sandbox
                    .path()
                    .join("workbench.db")
                    .to_string_lossy()
                    .as_ref(),
            )
            .execute(&mut reader)
            .await
            .unwrap();
        reader.close().await.unwrap();
        let candidate =
            crate::workspace::prepare(sandbox.path(), &Uuid::new_v4().to_string(), true)
                .await
                .unwrap();
        assert!(candidate.backup.is_some());
    }
}
