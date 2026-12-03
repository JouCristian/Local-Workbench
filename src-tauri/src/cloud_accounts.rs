use crate::accounts::Result;
use reqwest::{Client, Method, RequestBuilder, Response, StatusCode, Url};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::{io::Write, path::Path, time::Duration};
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;
use zeroize::Zeroizing;

pub(crate) const LINK_NAME: &str = "cloud-link-v1.json";

const RESERVED_NAMES: &[&str] = &[
    "admin",
    "administrator",
    "root",
    "support",
    "system",
    "workbench",
    "localworkbench",
];

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct CloudLink {
    pub(crate) local_user_id: String,
    pub(crate) cloud_user_id: String,
    pub(crate) account_name: String,
    pub(crate) linked_at: String,
}

#[derive(Clone, Debug, Deserialize)]
pub(crate) struct WorkspaceIdentity {
    pub(crate) cloud_user_id: String,
    pub(crate) local_user_id: String,
    pub(crate) account_name: String,
    pub(crate) legacy_approved: bool,
}

pub(crate) struct Cloud {
    url: Url,
    key: String,
    client: Client,
}

#[derive(Clone, Deserialize)]
pub(crate) struct CloudUser {
    pub(crate) id: String,
    pub(crate) email: Option<String>,
    pub(crate) email_confirmed_at: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct CloudSession {
    #[serde(deserialize_with = "secret_string")]
    pub(crate) access_token: Zeroizing<String>,
    #[serde(deserialize_with = "secret_string")]
    pub(crate) refresh_token: Zeroizing<String>,
    pub(crate) expires_in: u64,
    pub(crate) user: CloudUser,
}

pub(crate) enum RefreshOutcome {
    Valid(CloudSession),
    Revoked,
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

#[derive(Deserialize)]
struct SignupResponse {
    identities: Option<Vec<Value>>,
    session: Option<Value>,
}

pub(crate) fn normalize_email(input: &str) -> Result<String> {
    let trimmed = input.trim();
    if trimmed.is_empty()
        || trimmed.len() > 254
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("请输入有效的邮箱地址".into());
    }
    let Some((local, domain)) = trimmed.split_once('@') else {
        return Err("请输入有效的邮箱地址".into());
    };
    if local.is_empty()
        || domain.len() < 3
        || domain.contains('@')
        || domain.starts_with('.')
        || domain.ends_with('.')
        || !domain.contains('.')
    {
        return Err("请输入有效的邮箱地址".into());
    }
    Ok(trimmed.to_ascii_lowercase())
}

pub(crate) fn validate_otp(code: &str) -> Result<String> {
    let trimmed = code.trim();
    if trimmed.len() != 6 || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return Err("请输入收到的 6 位数字验证码".into());
    }
    Ok(trimmed.to_owned())
}

pub(crate) fn normalize_account_name(
    input: &str,
    allow_joucristian: bool,
) -> Result<(String, String)> {
    let name: String = input.trim().nfkc().collect();
    let mut chars = name.chars();
    let Some(first) = chars.next() else {
        return Err(
            "账户名称需为 3–32 位英文字母、数字、连字符或下划线，并以字母或数字开头".into(),
        );
    };
    let len = name.chars().count();
    if !(3..=32).contains(&len)
        || !first.is_ascii_alphanumeric()
        || !chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err(
            "账户名称需为 3–32 位英文字母、数字、连字符或下划线，并以字母或数字开头".into(),
        );
    }
    let key = name.to_ascii_lowercase();
    if RESERVED_NAMES.contains(&key.as_str()) || (!allow_joucristian && key == "joucristian") {
        return Err("此账户名称已保留，请更换".into());
    }
    Ok((name, key))
}

pub(crate) fn config() -> Option<(Url, String)> {
    #[cfg(debug_assertions)]
    if std::env::var_os("WORKBENCH_TEST_DATA_DIR").is_some() {
        if let (Ok(origin), Ok(key)) = (
            std::env::var("WORKBENCH_TEST_SUPABASE_URL"),
            std::env::var("WORKBENCH_TEST_SUPABASE_PUBLISHABLE_KEY"),
        ) {
            return checked_test_config(&origin, &key);
        }
    }
    checked_config(
        option_env!("WORKBENCH_SUPABASE_URL")?,
        option_env!("WORKBENCH_SUPABASE_PUBLISHABLE_KEY")?,
    )
}

fn valid_publishable_key(key: &str) -> bool {
    key.strip_prefix("sb_publishable_").is_some_and(|value| {
        !value.is_empty()
            && value
                .bytes()
                .all(|v| v.is_ascii_alphanumeric() || v == b'_' || v == b'-')
    })
}

fn with_captcha(mut body: Value, token: Option<&str>) -> Value {
    if let Some(token) = token.filter(|token| !token.is_empty() && token.len() <= 2048) {
        body["gotrue_meta_security"] = json!({ "captcha_token": token });
    }
    body
}

fn checked_config(origin: &str, key: &str) -> Option<(Url, String)> {
    let url = Url::parse(origin.trim()).ok()?;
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
        || !valid_publishable_key(key.trim())
    {
        return None;
    }
    Some((url, key.trim().to_owned()))
}

#[cfg(debug_assertions)]
fn checked_test_config(origin: &str, key: &str) -> Option<(Url, String)> {
    let url = Url::parse(origin.trim()).ok()?;
    let host = url.host_str()?;
    if url.scheme() != "http"
        || !matches!(host, "127.0.0.1" | "localhost")
        || url.port().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
        || !valid_publishable_key(key.trim())
    {
        return None;
    }
    Some((url, key.trim().to_owned()))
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

    pub(crate) fn origin(&self) -> &Url {
        &self.url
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
            .header("apikey", &self.key);
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        request
    }

    pub(crate) async fn signup_start(
        &self,
        raw_email: &str,
        captcha_token: Option<&str>,
    ) -> Result<String> {
        let email = normalize_email(raw_email)?;
        let bootstrap_secret = Zeroizing::new(format!(
            "Wb!{}{}",
            Uuid::new_v4().simple(),
            Uuid::new_v4().simple()
        ));
        let response = send(
            self.request(reqwest::Method::POST, "/auth/v1/signup", None)
                .json(&with_captcha(
                    json!({
                        "email": email,
                        "password": bootstrap_secret.as_str(),
                    }),
                    captcha_token,
                )),
        )
        .await?;
        let status = response.status();
        if !status.is_success() {
            let error = response.json::<Value>().await.unwrap_or_default();
            return Err(auth_error_message(status, &error, AuthContext::Signup));
        }
        let body: SignupResponse = response
            .json()
            .await
            .map_err(|_| "无法读取云端注册响应".to_owned())?;
        if body
            .identities
            .as_ref()
            .is_some_and(|identities| identities.is_empty())
        {
            return Err("该邮箱已注册账户，请直接登录或使用忘记密码".into());
        }
        if body.session.is_some() {
            return Err("云端未启用邮箱验证码确认，请检查认证配置".into());
        }
        Ok(email)
    }

    pub(crate) async fn signup_resend(
        &self,
        raw_email: &str,
        captcha_token: Option<&str>,
    ) -> Result<()> {
        let email = normalize_email(raw_email)?;
        let response = send(
            self.request(reqwest::Method::POST, "/auth/v1/resend", None)
                .json(&with_captcha(
                    json!({
                        "type": "signup",
                        "email": email,
                    }),
                    captcha_token,
                )),
        )
        .await?;
        let status = response.status();
        if !status.is_success() {
            let error = response.json::<Value>().await.unwrap_or_default();
            return Err(auth_error_message(status, &error, AuthContext::OtpSend));
        }
        Ok(())
    }

    pub(crate) async fn recover_start(
        &self,
        raw_email: &str,
        captcha_token: Option<&str>,
    ) -> Result<String> {
        let email = normalize_email(raw_email)?;
        let response = send(
            self.request(reqwest::Method::POST, "/auth/v1/recover", None)
                .json(&with_captcha(json!({ "email": email }), captcha_token)),
        )
        .await?;
        let status = response.status();
        if !status.is_success() {
            let error = response.json::<Value>().await.unwrap_or_default();
            return Err(auth_error_message(status, &error, AuthContext::OtpSend));
        }
        Ok(email)
    }

    pub(crate) async fn verify_otp(
        &self,
        raw_email: &str,
        raw_code: &str,
        kind: &str,
    ) -> Result<CloudSession> {
        let email = normalize_email(raw_email)?;
        let code = validate_otp(raw_code)?;
        let response = send(
            self.request(reqwest::Method::POST, "/auth/v1/verify", None)
                .json(&json!({
                    "type": kind,
                    "email": email,
                    "token": code,
                })),
        )
        .await?;
        let status = response.status();
        if !status.is_success() {
            let error = response.json::<Value>().await.unwrap_or_default();
            return Err(auth_error_message(status, &error, AuthContext::OtpVerify));
        }
        let session: CloudSession = response
            .json()
            .await
            .map_err(|_| "无法读取邮箱验证响应".to_owned())?;
        if Uuid::parse_str(&session.user.id).is_err()
            || session.user.email.is_none()
            || session.user.email_confirmed_at.is_none()
        {
            return Err("邮箱尚未完成验证，请重试".into());
        }
        Ok(session)
    }

    pub(crate) async fn check_account_name(&self, token: &str, candidate: &str) -> Result<String> {
        let (normalized, _) = normalize_account_name(candidate, false)?;
        let response = send(
            self.request(
                reqwest::Method::POST,
                "/rest/v1/rpc/workbench_check_account_name",
                Some(token),
            )
            .json(&json!({ "candidate": normalized })),
        )
        .await?;
        let status = response.status();
        if !status.is_success() {
            let error = response.json::<Value>().await.unwrap_or_default();
            return Err(profile_error_message(status, &error));
        }
        response
            .json::<String>()
            .await
            .map_err(|_| "无法读取账户名称校验结果".into())
    }

    pub(crate) async fn update_user_password(
        &self,
        token: &str,
        password: &str,
        allow_same: bool,
    ) -> Result<()> {
        let response = send(
            self.request(reqwest::Method::PUT, "/auth/v1/user", Some(token))
                .json(&json!({ "password": password })),
        )
        .await?;
        let status = response.status();
        if !status.is_success() {
            let error = response.json::<Value>().await.unwrap_or_default();
            if allow_same
                && error.get("error_code").and_then(|v| v.as_str()) == Some("same_password")
            {
                return Ok(());
            }
            return Err(auth_error_message(
                status,
                &error,
                AuthContext::PasswordUpdate,
            ));
        }
        Ok(())
    }

    pub(crate) async fn logout_others(&self, token: &str) -> Result<()> {
        let response = send(self.request(
            reqwest::Method::POST,
            "/auth/v1/logout?scope=others",
            Some(token),
        ))
        .await?;
        if !response.status().is_success() {
            return Err("密码已更新，但未能撤销其他设备的登录状态，请重试".into());
        }
        Ok(())
    }

    pub(crate) async fn login_session(
        &self,
        email: String,
        password: Zeroizing<String>,
        captcha_token: Option<&str>,
    ) -> Result<CloudSession> {
        let email = normalize_email(&email)?;
        if password.is_empty() || password.len() > 256 {
            return Err("邮箱或密码不正确".into());
        }
        let response = send(
            self.request(
                reqwest::Method::POST,
                "/auth/v1/token?grant_type=password",
                None,
            )
            .json(&with_captcha(
                json!({ "email": email, "password": password.as_str() }),
                captcha_token,
            )),
        )
        .await?;
        if !response.status().is_success() {
            let status = response.status();
            let error = response.json::<Value>().await.unwrap_or_default();
            return Err(auth_error_message(status, &error, AuthContext::Login));
        }
        let session: CloudSession = read(response).await?;
        if Uuid::parse_str(&session.user.id).is_err()
            || session.user.email.is_none()
            || session.user.email_confirmed_at.is_none()
        {
            return Err("请先验证邮箱后再登录".into());
        }
        Ok(session)
    }

    pub(crate) async fn refresh_session(&self, refresh_token: &str) -> Result<RefreshOutcome> {
        let response = send(
            self.request(
                reqwest::Method::POST,
                "/auth/v1/token?grant_type=refresh_token",
                None,
            )
            .json(&json!({ "refresh_token": refresh_token })),
        )
        .await?;
        if matches!(
            response.status(),
            StatusCode::BAD_REQUEST | StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN
        ) {
            return Ok(RefreshOutcome::Revoked);
        }
        read(response).await.map(RefreshOutcome::Valid)
    }

    pub(crate) async fn delete_cloud_account(&self, token: &str, uid: &str) -> Result<()> {
        let response = send(
            self.request(
                reqwest::Method::POST,
                "/functions/v1/workbench-delete-account",
                Some(token),
            )
            .json(&json!({"confirm": "delete-cloud-account", "expectedUid": uid})),
        )
        .await?;
        if response.status() == StatusCode::NO_CONTENT {
            return Ok(());
        }
        let body: Value = response.json().await.unwrap_or_default();
        Err(match body.get("code").and_then(Value::as_str) {
            Some("paired_account_requires_manual_review") => {
                "此账户已关联旧版工作空间，请通过隐私联系渠道申请注销"
            }
            Some("password_reauthentication_required" | "login_required") => {
                "请重新验证当前账户后再试"
            }
            _ => "云端账户删除未完成，请稍后重试或通过隐私联系渠道处理",
        }
        .into())
    }

    pub(crate) async fn user(&self, token: &str) -> Result<CloudUser> {
        let response =
            send(self.request(reqwest::Method::GET, "/auth/v1/user", Some(token))).await?;
        if matches!(
            response.status(),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN
        ) {
            return Err(crate::accounts::SESSION_EXPIRED.into());
        }
        let user: CloudUser = read(response).await?;
        if Uuid::parse_str(&user.id).is_err()
            || user.email_confirmed_at.is_none()
            || user.email.is_none()
        {
            return Err("云端邮箱尚未验证".into());
        }
        Ok(user)
    }

    pub(crate) async fn workspace_identity(
        &self,
        token: &str,
        uid: &str,
    ) -> Result<Option<WorkspaceIdentity>> {
        let response = send(
            self.request(
                reqwest::Method::POST,
                "/rest/v1/rpc/workbench_workspace_identity",
                Some(token),
            )
            .json(&json!({})),
        )
        .await?;
        if response.status() == StatusCode::NOT_FOUND {
            return self.fallback_workspace_identity(token, uid).await;
        }
        if !response.status().is_success() {
            let status = response.status();
            let error = response.json::<Value>().await.unwrap_or_default();
            if error.get("code").and_then(|v| v.as_str()) == Some("PGRST202") {
                return self.fallback_workspace_identity(token, uid).await;
            }
            return Err(
                if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) {
                    "当前会话无权读取工作空间归属，请使用密码重新登录".into()
                } else if error.get("message").and_then(|v| v.as_str())
                    == Some("workbench_workspace_mapping_conflict")
                {
                    "云端工作空间归属与历史快照不一致，已暂停登录以保护数据".into()
                } else {
                    "云端服务未能读取账户配置，请稍后重试".into()
                },
            );
        }
        let rows: Vec<WorkspaceIdentity> = response
            .json()
            .await
            .map_err(|_| "无法读取工作空间身份响应".to_owned())?;
        match rows.as_slice() {
            [] => Ok(None),
            [item] if item.cloud_user_id == uid && Uuid::parse_str(&item.local_user_id).is_ok() => {
                Ok(Some(item.clone()))
            }
            _ => Err("云端返回了不一致的工作空间身份，已暂停登录".into()),
        }
    }

    async fn fallback_workspace_identity(
        &self,
        token: &str,
        uid: &str,
    ) -> Result<Option<WorkspaceIdentity>> {
        let Some(profile) = self.find_profile(token, uid).await? else {
            return Ok(None);
        };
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
        let (local_user_id, legacy_approved) = match approvals.as_slice() {
            [] => (uid.to_owned(), false),
            [pair] if pair.cloud_user_id == uid && Uuid::parse_str(&pair.local_user_id).is_ok() => {
                (pair.local_user_id.clone(), true)
            }
            _ => return Err("云端身份批准记录存在冲突，请联系管理员".into()),
        };
        Ok(Some(WorkspaceIdentity {
            cloud_user_id: uid.to_owned(),
            local_user_id,
            account_name: profile.account_name,
            legacy_approved,
        }))
    }

    pub(crate) async fn read_avatar_tag(&self, token: &str, uid: &str) -> Result<Option<String>> {
        #[derive(Deserialize)]
        struct AvatarTag {
            image_etag: String,
        }
        let response = send(
            self.request(
                Method::GET,
                "/rest/v1/workbench_profile_avatars",
                Some(token),
            )
            .query(&[
                ("owner_id", format!("eq.{uid}")),
                ("select", "image_etag".into()),
            ]),
        )
        .await?;
        let rows: Vec<AvatarTag> = read(response).await?;
        Ok(rows.into_iter().next().map(|row| row.image_etag))
    }

    pub(crate) async fn read_avatar(
        &self,
        token: &str,
        uid: &str,
        tag: &str,
    ) -> Result<Option<Option<String>>> {
        #[derive(Deserialize)]
        struct Avatar {
            image: Option<String>,
        }
        let response = send(
            self.request(
                Method::GET,
                "/rest/v1/workbench_profile_avatars",
                Some(token),
            )
            .query(&[
                ("owner_id", format!("eq.{uid}")),
                ("image_etag", format!("eq.{tag}")),
                ("select", "image".into()),
            ]),
        )
        .await?;
        let rows: Vec<Avatar> = read(response).await?;
        Ok(rows.into_iter().next().map(|row| row.image))
    }

    pub(crate) async fn save_avatar(
        &self,
        token: &str,
        uid: &str,
        image: Option<&str>,
    ) -> Result<()> {
        let response = send(
            self.request(
                Method::POST,
                "/rest/v1/workbench_profile_avatars",
                Some(token),
            )
            .query(&[("on_conflict", "owner_id")])
            .header("Prefer", "resolution=merge-duplicates,return=minimal")
            .json(&json!({"owner_id":uid,"image":image})),
        )
        .await?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err("云端未能保存头像，请检查网络和头像同步服务后重试".into())
        }
    }

    async fn find_profile(&self, token: &str, uid: &str) -> Result<Option<CloudProfile>> {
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
        Ok(rows.into_iter().find(|row| row.id == uid))
    }

    pub(crate) async fn create_or_get_profile(
        &self,
        token: &str,
        uid: &str,
        raw_name: &str,
    ) -> Result<String> {
        let (name, _) = normalize_account_name(raw_name, false)?;
        let response = send(
            self.request(
                reqwest::Method::POST,
                "/rest/v1/workbench_profiles",
                Some(token),
            )
            .header("Prefer", "return=representation")
            .query(&[("select", "id,account_name")])
            .json(&json!({
                "id": uid,
                "account_name": name,
                "display_name": name,
            })),
        )
        .await?;
        let status = response.status();
        if status.is_success() {
            let rows: Vec<CloudProfile> = response
                .json()
                .await
                .map_err(|_| "无法读取云端资料响应".to_owned())?;
            return rows
                .into_iter()
                .find(|row| row.id == uid)
                .map(|row| row.account_name)
                .ok_or_else(|| "云端未返回创建的资料记录".into());
        }
        let error = response.json::<Value>().await.unwrap_or_default();
        if error.get("code").and_then(|v| v.as_str()) == Some("23505") {
            if let Some(existing) = self.find_profile(token, uid).await? {
                return Ok(existing.account_name);
            }
        }
        Err(profile_error_message(status, &error))
    }

    pub(crate) async fn rename_profile(
        &self,
        token: &str,
        uid: &str,
        raw_name: &str,
        allow_joucristian: bool,
    ) -> Result<String> {
        let (name, _) = normalize_account_name(raw_name, allow_joucristian)?;
        let filter = format!("eq.{uid}");
        let response = send(
            self.request(
                reqwest::Method::PATCH,
                "/rest/v1/workbench_profiles",
                Some(token),
            )
            .header("Prefer", "return=representation")
            .query(&[("id", filter.as_str()), ("select", "id,account_name")])
            .json(&json!({
                "account_name": name,
                "display_name": name,
            })),
        )
        .await?;
        let status = response.status();
        if !status.is_success() {
            let error = response.json::<Value>().await.unwrap_or_default();
            return Err(profile_error_message(status, &error));
        }
        let rows: Vec<CloudProfile> = response
            .json()
            .await
            .map_err(|_| "无法读取云端资料更新结果".to_owned())?;
        rows.into_iter()
            .find(|row| row.id == uid)
            .map(|row| row.account_name)
            .ok_or_else(|| "云端未能更新账户名称，请重新登录后重试".into())
    }
}

#[derive(Copy, Clone)]
enum AuthContext {
    Login,
    Signup,
    OtpSend,
    OtpVerify,
    PasswordUpdate,
}

fn auth_error_message(status: StatusCode, error: &Value, context: AuthContext) -> String {
    let code = error
        .get("error_code")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let msg = error
        .get("msg")
        .or_else(|| error.get("message"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if status == StatusCode::TOO_MANY_REQUESTS || code == "over_email_send_rate_limit" {
        return match context {
            AuthContext::OtpSend | AuthContext::Signup => "验证码发送过于频繁，请稍后再试",
            AuthContext::OtpVerify => "验证尝试过于频繁，请稍后重试",
            _ => "请求过于频繁，请稍后重试",
        }
        .into();
    }
    if status.is_server_error() {
        return "云端认证服务暂不可用，请稍后重试".into();
    }
    match code {
        "signup_disabled" => "当前暂未开放邮箱注册".into(),
        "captcha_failed" => "人机验证失败，请重新验证后重试".into(),
        "email_not_confirmed" => "请先通过邮箱验证码完成验证，再登录".into(),
        "user_already_exists" | "email_exists" => {
            "该邮箱已注册账户，请直接登录或使用忘记密码".into()
        }
        "otp_expired" | "otp_disabled" | "flow_state_expired" => {
            "验证码错误或已过期，请核对后重试或重新发送".into()
        }
        "same_password" => "请输入与当前密码不同的新密码".into(),
        "weak_password" => "密码不符合安全要求，请使用至少 10 位更复杂的密码".into(),
        _ if msg.contains("workbench_signup_restricted") => "此邮箱尚未获准参与注册测试".into(),
        _ if msg.to_ascii_lowercase().contains("already registered") => {
            "该邮箱已注册账户，请直接登录或使用忘记密码".into()
        }
        _ => match context {
            AuthContext::Login => "邮箱或密码不正确".into(),
            AuthContext::Signup => "无法发起邮箱注册，请检查邮箱地址后重试".into(),
            AuthContext::OtpSend => "无法发送邮箱验证码，请稍后重试".into(),
            AuthContext::OtpVerify => "验证码错误或已过期，请核对后重试或重新发送".into(),
            AuthContext::PasswordUpdate => {
                if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) {
                    "邮箱验证已过期，请重新获取验证码".into()
                } else {
                    "无法更新密码，请检查密码格式后重试".into()
                }
            }
        },
    }
}

fn profile_error_message(status: StatusCode, error: &Value) -> String {
    match error.get("code").and_then(|v| v.as_str()) {
        Some("23505") => "该账户名称已被使用，请更换".into(),
        Some("23514") => "此账户名称不可用或已保留，请更换".into(),
        Some("42501") => "验证状态已过期或无权执行此操作，请重新验证".into(),
        _ if status == StatusCode::TOO_MANY_REQUESTS => "请求过于频繁，请稍后重试".into(),
        _ if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) => {
            "验证状态已过期，请重新登录或重新验证邮箱".into()
        }
        _ => "云端资料操作未完成，请稍后重试".into(),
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
                "云端验证已过期或无权访问，请重新登录"
            }
            _ => "云端服务未能完成操作，请核对部署配置或稍后重试",
        })?;
    response
        .json()
        .await
        .map_err(|_| "无法读取云端账户响应".into())
}

pub(crate) fn read_any_link(file: &Path) -> Result<Option<CloudLink>> {
    let bytes = match std::fs::read(file) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("无法读取本地云端关联".into()),
    };
    let link: CloudLink = serde_json::from_slice(&bytes).map_err(|_| "本地云端关联记录无法读取")?;
    if Uuid::parse_str(&link.local_user_id).is_err()
        || Uuid::parse_str(&link.cloud_user_id).is_err()
    {
        return Err("本地云端关联记录格式无效，已暂停打开以保护数据".into());
    }
    Ok(Some(link))
}

pub(crate) fn read_link(dir: &Path, local_uid: &str) -> Result<Option<CloudLink>> {
    let Some(link) = read_any_link(&dir.join(LINK_NAME))? else {
        return Ok(None);
    };
    if link.local_user_id != local_uid {
        return Err("本地云端关联记录与账户目录不符，已暂停打开以保护数据".into());
    }
    Ok(Some(link))
}

pub(crate) fn write_or_update_link(dir: &Path, link: CloudLink) -> Result<CloudLink> {
    if let Some(existing) = read_link(dir, &link.local_user_id)? {
        if existing.cloud_user_id != link.cloud_user_id {
            return Err("本地工作空间已关联其他云端身份，已暂停操作以保护数据".into());
        }
        if existing.account_name == link.account_name {
            return Ok(existing);
        }
        let updated = CloudLink {
            account_name: link.account_name,
            linked_at: existing.linked_at,
            ..existing
        };
        return persist_link_atomic(dir, updated, true);
    }
    persist_link_atomic(dir, link, false)
}

fn persist_link_atomic(
    dir: &Path,
    link: CloudLink,
    allow_replace_same_pair: bool,
) -> Result<CloudLink> {
    let message = "无法保存本机工作空间关联记录，请检查本机存储后重试";
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|_| message)?;
    serde_json::to_writer(&mut file, &link).map_err(|_| message)?;
    file.flush().map_err(|_| message)?;
    file.as_file().sync_all().map_err(|_| message)?;
    let target = dir.join(LINK_NAME);
    if allow_replace_same_pair {
        if let Some(existing) = read_link(dir, &link.local_user_id)? {
            if existing.cloud_user_id != link.cloud_user_id {
                return Err("本地工作空间已关联其他云端身份，已暂停操作以保护数据".into());
            }
        }
        file.persist(target).map_err(|_| message)?;
        return Ok(link);
    }
    match file.persist_noclobber(&target) {
        Ok(_) => Ok(link),
        Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
            let existing =
                read_link(dir, &link.local_user_id)?.ok_or_else(|| message.to_owned())?;
            if existing.cloud_user_id != link.cloud_user_id {
                return Err("本地工作空间已关联其他云端身份，已暂停操作以保护数据".into());
            }
            Ok(existing)
        }
        Err(_) => Err(message.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn email_code_requires_six_ascii_digits() {
        assert_eq!(validate_otp(" 001234 ").unwrap(), "001234");
        for invalid in [
            "",
            "12345",
            "1234567",
            "12345678",
            "１２３４５６",
            "12 345",
            "123a56",
        ] {
            assert!(validate_otp(invalid).is_err());
        }
    }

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
    fn account_name_normalization_enforces_rules_and_reservations() {
        assert_eq!(
            normalize_account_name("  Ａlice_01  ", false).unwrap(),
            ("Alice_01".into(), "alice_01".into())
        );
        assert!(normalize_account_name("Admin", false).is_err());
        assert!(normalize_account_name("JouCristian", false).is_err());
        assert_eq!(
            normalize_account_name("JouCristian", true).unwrap().0,
            "JouCristian"
        );
        assert!(normalize_account_name("_leading", false).is_err());
        assert!(normalize_account_name("ab", false).is_err());
        assert!(normalize_account_name("has.dot", false).is_err());
    }

    #[test]
    fn sidecar_is_idempotent_updates_rename_safely_and_never_overwrites_a_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let local_uid = Uuid::new_v4().to_string();
        let cloud_uid = Uuid::new_v4().to_string();
        let marker = dir.path().join("workbench.db");
        std::fs::write(&marker, b"business database unchanged").unwrap();
        assert!(read_link(dir.path(), &local_uid).unwrap().is_none());
        let first = CloudLink {
            local_user_id: local_uid.clone(),
            cloud_user_id: cloud_uid.clone(),
            account_name: "TestAccount".into(),
            linked_at: "original".into(),
        };
        write_or_update_link(dir.path(), first.clone()).unwrap();
        let second = CloudLink {
            linked_at: "retry".into(),
            ..first.clone()
        };
        assert_eq!(
            write_or_update_link(dir.path(), second).unwrap().linked_at,
            "original"
        );
        let renamed = CloudLink {
            account_name: "RenamedAccount".into(),
            linked_at: "later".into(),
            ..first.clone()
        };
        let after_rename = write_or_update_link(dir.path(), renamed).unwrap();
        assert_eq!(after_rename.account_name, "RenamedAccount");
        assert_eq!(after_rename.linked_at, "original");
        assert_eq!(after_rename.local_user_id, local_uid);
        assert_eq!(after_rename.cloud_user_id, cloud_uid);

        let conflict = CloudLink {
            cloud_user_id: Uuid::new_v4().to_string(),
            ..first
        };
        assert!(write_or_update_link(dir.path(), conflict).is_err());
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
}
