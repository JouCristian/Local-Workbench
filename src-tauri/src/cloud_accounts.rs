use crate::accounts::{self, Result, Session};
use reqwest::{Client, RequestBuilder, Response, StatusCode, Url};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::json;
use std::{
    io::Write,
    path::Path,
    time::{Duration, Instant},
};
use tauri::Manager;
use tokio::sync::Mutex;
use uuid::Uuid;
use zeroize::Zeroizing;

const LINK_NAME: &str = "cloud-link-v1.json";
const PROOF_TTL: Duration = Duration::from_secs(180);

#[derive(Clone, Deserialize, Serialize)]
pub struct CloudLink {
    pub(crate) local_user_id: String,
    pub(crate) cloud_user_id: String,
    account_name: String,
    linked_at: String,
}

#[derive(Serialize)]
pub struct CloudStatus {
    configured: bool,
    link: Option<CloudLink>,
}

#[derive(Serialize)]
pub struct LinkPreview {
    cloud_user_id: String,
    account_name: String,
    email: String,
    local_display_name: String,
    confirmation: Option<String>,
}

#[derive(Default)]
pub struct PendingLink(Mutex<Option<Proof>>);

struct Proof {
    key: String,
    local_uid: String,
    session_digest: String,
    cloud_uid: String,
    cloud_email: String,
    cloud_account_name: String,
    display_name: String,
    expires: Instant,
    token: Zeroizing<String>,
}

pub(crate) struct Cloud {
    url: Url,
    key: &'static str,
    client: Client,
}

#[derive(Deserialize)]
pub(crate) struct CloudUser {
    pub(crate) id: String,
    email: Option<String>,
    email_confirmed_at: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct CloudSession {
    #[serde(deserialize_with = "secret_string")]
    pub(crate) access_token: Zeroizing<String>,
    #[serde(deserialize_with = "secret_string")]
    pub(crate) refresh_token: Zeroizing<String>,
    pub(crate) expires_in: u64,
    user: CloudUser,
}

impl CloudSession {
    pub(crate) fn belongs_to(&self, uid: &str) -> bool {
        self.user.id == uid && self.user.email.is_some() && self.user.email_confirmed_at.is_some()
    }
}

fn secret_string<'de, D: serde::Deserializer<'de>>(
    value: D,
) -> std::result::Result<Zeroizing<String>, D::Error> {
    String::deserialize(value).map(Zeroizing::new)
}

#[derive(Deserialize)]
struct CloudProfile {
    id: String,
    account_name: String,
}

#[derive(Deserialize)]
struct Approval {
    local_user_id: String,
    cloud_user_id: String,
}

pub(crate) fn config() -> Option<(Url, &'static str)> {
    checked_config(
        option_env!("WORKBENCH_SUPABASE_URL")?,
        option_env!("WORKBENCH_SUPABASE_PUBLISHABLE_KEY")?,
    )
}

fn checked_config(origin: &str, key: &'static str) -> Option<(Url, &'static str)> {
    let url = Url::parse(origin).ok()?;
    let project = url.host_str()?.strip_suffix(".supabase.co")?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
        || project.is_empty()
        || !project
            .bytes()
            .all(|v| v.is_ascii_lowercase() || v.is_ascii_digit() || v == b'-')
        || !key.strip_prefix("sb_publishable_").is_some_and(|value| {
            !value.is_empty()
                && value
                    .bytes()
                    .all(|v| v.is_ascii_alphanumeric() || v == b'_' || v == b'-')
        })
    {
        return None;
    }
    Some((url, key))
}

impl Cloud {
    pub(crate) fn load() -> Result<Self> {
        let (url, key) = config().ok_or("当前桌面版本尚未配置云端账户")?;
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(12))
            .build()
            .map_err(|_| "无法初始化云端连接")?;
        Ok(Self { url, key, client })
    }

    pub(crate) fn request(
        &self,
        method: reqwest::Method,
        path: &str,
        token: Option<&str>,
    ) -> RequestBuilder {
        let mut request = self
            .client
            .request(method, self.url.join(path).expect("static Supabase path"))
            .header("apikey", self.key);
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        request
    }

    async fn login(&self, email: String, password: Zeroizing<String>) -> Result<Zeroizing<String>> {
        Ok(self.login_session(email, password).await?.access_token)
    }

    pub(crate) async fn login_session(
        &self,
        email: String,
        password: Zeroizing<String>,
    ) -> Result<CloudSession> {
        if email.len() > 320 || password.len() > 512 {
            return Err("请核对邮箱或云端密码".into());
        }
        let response = send(
            self.request(
                reqwest::Method::POST,
                "/auth/v1/token?grant_type=password",
                None,
            )
            .json(&json!({"email": email.trim(), "password": password.as_str()})),
        )
        .await?;
        if !response.status().is_success() {
            let status = response.status();
            let error = response
                .json::<serde_json::Value>()
                .await
                .unwrap_or_default();
            return Err(if error.get("error_code").and_then(|code| code.as_str())
                == Some("email_not_confirmed")
            {
                "请先在邮箱中确认云端身份"
            } else if status == StatusCode::TOO_MANY_REQUESTS {
                "请求过于频繁，请稍后重试"
            } else if status.is_server_error() {
                "云端认证服务暂不可用"
            } else {
                "云端邮箱或密码不正确"
            }
            .into());
        }
        read(response).await
    }

    pub(crate) async fn refresh_session(
        &self,
        refresh_token: &str,
    ) -> Result<Option<CloudSession>> {
        let response = send(
            self.request(
                reqwest::Method::POST,
                "/auth/v1/token?grant_type=refresh_token",
                None,
            )
            .json(&json!({"refresh_token": refresh_token})),
        )
        .await?;
        if matches!(
            response.status(),
            StatusCode::BAD_REQUEST | StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN
        ) {
            return Ok(None);
        }
        read(response).await.map(Some)
    }

    pub(crate) async fn user(&self, token: &str) -> Result<CloudUser> {
        let user: CloudUser =
            read(send(self.request(reqwest::Method::GET, "/auth/v1/user", Some(token))).await?)
                .await?;
        if Uuid::parse_str(&user.id).is_err()
            || user.email_confirmed_at.is_none()
            || user.email.is_none()
        {
            return Err("云端邮箱尚未验证".into());
        }
        Ok(user)
    }

    async fn profile(&self, token: &str, uid: &str) -> Result<CloudProfile> {
        let filter = format!("eq.{uid}");
        let rows: Vec<CloudProfile> = read(
            send(
                self.request(
                    reqwest::Method::GET,
                    "/rest/v1/workbench_profiles",
                    Some(token),
                )
                .query(&[("id", filter.as_str()), ("select", "id,account_name")]),
            )
            .await?,
        )
        .await?;
        rows.into_iter()
            .find(|row| row.id == uid)
            .ok_or_else(|| "请先在移动端完成云端资料登记".into())
    }

    pub(crate) async fn approval(
        &self,
        token: &str,
        local_uid: &str,
        cloud_uid: &str,
    ) -> Result<bool> {
        let approvals: Vec<Approval> = read(
            send(
                self.request(
                    reqwest::Method::POST,
                    "/rest/v1/rpc/workbench_link_approval",
                    Some(token),
                )
                .json(&json!({})),
            )
            .await?,
        )
        .await?;
        approved_pair(&approvals, local_uid, cloud_uid)
    }

    async fn confirm_profile(
        &self,
        token: &str,
        local_uid: &str,
        cloud_uid: &str,
        account_name: &str,
        display_name: &str,
    ) -> Result<()> {
        let rows: Vec<Approval> = read(send(self.request(reqwest::Method::POST, "/rest/v1/rpc/workbench_confirm_link", Some(token))
            .json(&json!({"expected_local_id": local_uid, "expected_name": account_name, "new_display_name": display_name}))).await?).await?;
        if !approved_pair(&rows, local_uid, cloud_uid)? {
            return Err("云端批准已变化，请重新验证身份".into());
        }
        Ok(())
    }
}

fn approved_pair(approvals: &[Approval], local_uid: &str, cloud_uid: &str) -> Result<bool> {
    match approvals {
        [] => Ok(false),
        [pair] if pair.local_user_id == local_uid && pair.cloud_user_id == cloud_uid => Ok(true),
        _ => Err("云端身份已批准给其他本地账户，请联系管理员".into()),
    }
}

pub(crate) async fn send(request: RequestBuilder) -> Result<Response> {
    request
        .send()
        .await
        .map_err(|_| "无法连接云端，请检查网络后重试".into())
}

pub(crate) async fn read<T: DeserializeOwned>(response: Response) -> Result<T> {
    let response = response
        .error_for_status()
        .map_err(|error| match error.status() {
            Some(StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) => {
                "云端验证已过期或无权关联，请重新验证"
            }
            _ => "云端服务未能完成操作，请核对部署配置或稍后重试",
        })?;
    response
        .json()
        .await
        .map_err(|_| "无法读取云端账户响应".into())
}

pub(crate) fn read_link(dir: &Path, local_uid: &str) -> Result<Option<CloudLink>> {
    let bytes = match std::fs::read(dir.join(LINK_NAME)) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("无法读取本地云端关联".into()),
    };
    let link: CloudLink = serde_json::from_slice(&bytes).map_err(|_| "本地云端关联记录无法读取")?;
    if link.local_user_id != local_uid || Uuid::parse_str(&link.cloud_user_id).is_err() {
        return Err("本地云端关联记录与账户不符，已暂停关联".into());
    }
    Ok(Some(link))
}

fn matching_link(dir: &Path, local_uid: &str, cloud_uid: &str) -> Result<Option<CloudLink>> {
    let existing = read_link(dir, local_uid)?;
    if existing
        .as_ref()
        .is_some_and(|v| v.cloud_user_id != cloud_uid)
    {
        return Err("本地账户已关联其他云端身份".into());
    }
    Ok(existing)
}

fn write_link(dir: &Path, link: CloudLink) -> Result<CloudLink> {
    if let Some(link) = matching_link(dir, &link.local_user_id, &link.cloud_user_id)? {
        return Ok(link);
    }
    let message = "云端资料已确认，但无法保存本机关联。可检查本机存储后重试";
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|_| message)?;
    serde_json::to_writer(&mut file, &link).map_err(|_| message)?;
    file.flush().map_err(|_| message)?;
    file.as_file().sync_all().map_err(|_| message)?;
    match file.persist_noclobber(dir.join(LINK_NAME)) {
        Ok(_) => Ok(link),
        Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
            matching_link(dir, &link.local_user_id, &link.cloud_user_id)?
                .ok_or_else(|| message.into())
        }
        Err(_) => Err(message.into()),
    }
}

#[tauri::command]
pub async fn cloud_link_status(app: tauri::AppHandle, session: String) -> Result<CloudStatus> {
    let account = accounts::lease(&app, &session).await?;
    Ok(CloudStatus {
        configured: config().is_some(),
        link: read_link(&account.dir, &account.uid)?,
    })
}

#[tauri::command]
pub async fn cloud_link_preview(
    app: tauri::AppHandle,
    session: String,
    local_password: String,
    email: String,
    cloud_password: String,
) -> Result<LinkPreview> {
    let cloud_password = Zeroizing::new(cloud_password);
    let cloud = Cloud::load()?;
    let account = accounts::lease(&app, &session).await?;
    let pending = app.state::<PendingLink>();
    let mut slot = pending.0.lock().await;
    *slot = None;
    accounts::verify_for_cloud_link(&app, &account, local_password).await?;
    let token = cloud.login(email, cloud_password).await?;
    let user = cloud.user(&token).await?;
    matching_link(&account.dir, &account.uid, &user.id)?;
    let profile = cloud.profile(&token, &user.id).await?;
    let approved = cloud.approval(&token, &account.uid, &user.id).await?;
    let display_name = accounts::cloud_link_display_name(&app, &account).await?;
    let email = user.email.unwrap_or_default();
    let confirmation = if approved {
        let key = Uuid::new_v4().to_string();
        *slot = Some(Proof {
            key: key.clone(),
            local_uid: account.uid.clone(),
            session_digest: accounts::digest(&session),
            cloud_uid: user.id.clone(),
            cloud_email: email.clone(),
            cloud_account_name: profile.account_name.clone(),
            display_name: display_name.clone(),
            expires: Instant::now() + PROOF_TTL,
            token,
        });
        let cleanup = app.clone();
        let expires_key = key.clone();
        tokio::spawn(async move {
            tokio::time::sleep(PROOF_TTL).await;
            let pending = cleanup.state::<PendingLink>();
            let mut slot = pending.0.lock().await;
            if slot.as_ref().is_some_and(|proof| proof.key == expires_key) {
                *slot = None;
            }
        });
        Some(key)
    } else {
        None
    };
    Ok(LinkPreview {
        cloud_user_id: user.id,
        account_name: profile.account_name,
        email,
        local_display_name: display_name,
        confirmation,
    })
}

fn belongs(proof: &Proof, account: &Session, session: &str) -> bool {
    proof.local_uid == account.uid && proof.session_digest == accounts::digest(session)
}

#[tauri::command]
pub async fn cloud_link_cancel(app: tauri::AppHandle, session: String) -> Result<()> {
    let account = accounts::lease(&app, &session).await?;
    let pending = app.state::<PendingLink>();
    let mut slot = pending.0.lock().await;
    if slot
        .as_ref()
        .is_some_and(|proof| belongs(proof, &account, &session))
    {
        *slot = None;
    }
    Ok(())
}

#[tauri::command]
pub async fn cloud_link_confirm(
    app: tauri::AppHandle,
    session: String,
    confirmation: String,
) -> Result<CloudLink> {
    let account = accounts::lease(&app, &session).await?;
    let pending = app.state::<PendingLink>();
    let mut slot = pending.0.lock().await;
    if !slot
        .as_ref()
        .is_some_and(|proof| proof.key == confirmation && belongs(proof, &account, &session))
    {
        return Err("关联确认已失效，请重新验证身份".into());
    }
    let proof = slot.take().expect("checked pending proof");
    if proof.expires <= Instant::now() {
        return Err("关联确认已过期，请重新验证身份".into());
    }
    let cloud = Cloud::load()?;
    let user = cloud.user(&proof.token).await?;
    if user.id != proof.cloud_uid
        || user.email.as_deref() != Some(proof.cloud_email.as_str())
        || !cloud.approval(&proof.token, &account.uid, &user.id).await?
    {
        return Err("云端关联批准已变化，请联系管理员".into());
    }
    let profile = cloud.profile(&proof.token, &user.id).await?;
    if profile.account_name != proof.cloud_account_name {
        return Err("云端账户名称已变化，请重新检查关联预览".into());
    }
    if let Some(link) = matching_link(&account.dir, &account.uid, &proof.cloud_uid)? {
        return Ok(link);
    }
    let display_name = accounts::cloud_link_display_name(&app, &account).await?;
    if display_name != proof.display_name {
        return Err("本地显示名称已变化，请重新检查关联预览".into());
    }
    cloud
        .confirm_profile(
            &proof.token,
            &account.uid,
            &user.id,
            &profile.account_name,
            &display_name,
        )
        .await?;
    write_link(
        &account.dir,
        CloudLink {
            local_user_id: account.uid.clone(),
            cloud_user_id: user.id,
            account_name: profile.account_name,
            linked_at: chrono::Utc::now().to_rfc3339(),
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_rejects_secret_keys_redirects_and_untrusted_hosts() {
        assert!(checked_config("https://fixture.supabase.co", "sb_publishable_fixture").is_some());
        assert!(checked_config("https://fixture.supabase.co", "sb_secret_fixture").is_none());
        assert!(checked_config(
            "https://fixture.supabase.co.example.net",
            "sb_publishable_fixture"
        )
        .is_none());
        assert!(checked_config(
            "https://fixture.supabase.co/redirect",
            "sb_publishable_fixture"
        )
        .is_none());
    }

    #[test]
    fn sidecar_is_idempotent_and_never_overwrites_a_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let local_uid = Uuid::new_v4().to_string();
        let cloud_uid = Uuid::new_v4().to_string();
        let marker = dir.path().join("workbench.db");
        std::fs::write(&marker, b"business database unchanged").unwrap();
        assert!(read_link(dir.path(), &local_uid).unwrap().is_none());
        let first = CloudLink {
            local_user_id: local_uid.clone(),
            cloud_user_id: cloud_uid.clone(),
            account_name: "test-account".into(),
            linked_at: "original".into(),
        };
        write_link(dir.path(), first.clone()).unwrap();
        let second = CloudLink {
            linked_at: "retry".into(),
            ..first.clone()
        };
        assert_eq!(
            write_link(dir.path(), second).unwrap().linked_at,
            "original"
        );
        let conflict = CloudLink {
            cloud_user_id: Uuid::new_v4().to_string(),
            ..first
        };
        assert!(write_link(dir.path(), conflict).is_err());
        assert!(read_link(dir.path(), &Uuid::new_v4().to_string()).is_err());
        assert_eq!(
            read_link(dir.path(), &local_uid)
                .unwrap()
                .unwrap()
                .cloud_user_id,
            cloud_uid
        );
        assert_eq!(
            std::fs::read(marker).unwrap(),
            b"business database unchanged"
        );
    }

    #[test]
    fn only_the_approved_pair_is_usable() {
        let approval = Approval {
            local_user_id: "local-a".into(),
            cloud_user_id: "cloud-a".into(),
        };
        assert!(!approved_pair(&[], "local-a", "cloud-a").unwrap());
        assert!(approved_pair(&[approval], "local-a", "cloud-a").unwrap());
        let conflict = Approval {
            local_user_id: "local-b".into(),
            cloud_user_id: "cloud-a".into(),
        };
        assert!(approved_pair(&[conflict], "local-a", "cloud-a").is_err());
    }
}
