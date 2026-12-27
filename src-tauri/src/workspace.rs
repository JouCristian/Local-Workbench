use crate::accounts::{lease, outside_data, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{ImageFormat, ImageReader};
use serde_json::{json, Map, Value};
use sqlx::{
    sqlite::{SqliteConnectOptions, SqliteRow},
    Column, ConnectOptions, Connection, Row, SqliteConnection, TypeInfo, ValueRef,
};
use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{Cursor, Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use tempfile::{NamedTempFile, TempDir};

pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");
const MAX_IMAGE: usize = 5 * 1024 * 1024;
const MAX_BACKUP: u64 = 30 * 1024 * 1024;

pub async fn open(path: &Path, create: bool, read_only: bool) -> Result<SqliteConnection> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(create)
        .read_only(read_only)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(6))
        .disable_statement_logging();
    SqliteConnection::connect_with(&options)
        .await
        .map_err(|_| "无法打开本地 SQLite 数据库".into())
}

pub struct Prepared {
    stage: TempDir,
    pub backup: Option<PathBuf>,
    published: Option<PathBuf>,
    // Holds the legacy writer lock through the registry commit.
    _legacy_lock: Option<SqliteConnection>,
}

impl Prepared {
    pub fn publish(&mut self, workspace: &Path) -> Result<()> {
        if workspace.exists() {
            return Err("工作空间 UUID 已存在".into());
        }
        fs::rename(self.stage.path(), workspace).map_err(|_| "无法提交账户工作空间")?;
        self.published = Some(workspace.into());
        Ok(())
    }

    pub fn complete(&mut self) {
        self.published = None;
    }
}

impl Drop for Prepared {
    fn drop(&mut self) {
        if let Some(workspace) = &self.published {
            for name in [
                "workbench.db",
                "workbench.db-wal",
                "workbench.db-shm",
                "workbench.db-journal",
            ] {
                let _ = fs::remove_file(workspace.join(name));
            }
            let _ = fs::remove_dir(workspace);
        }
    }
}

pub async fn prepare(root: &Path, uid: &str, from_legacy: bool) -> Result<Prepared> {
    let workspaces = root.join("workspaces");
    fs::create_dir_all(&workspaces).map_err(|_| "无法建立工作空间目录")?;
    let stage = tempfile::Builder::new()
        .prefix(".pending-")
        .tempdir_in(&workspaces)
        .map_err(|_| "无法建立临时工作空间")?;
    let target = stage.path().join("workbench.db");
    let mut backup = None;
    let mut legacy_lock = None;
    let legacy_counts = if from_legacy {
        let source_path = root.join("workbench.db");
        let mut guard = open(&source_path, false, false).await?;
        sqlx::query("BEGIN IMMEDIATE")
            .execute(&mut guard)
            .await
            .map_err(|_| "旧版数据库正在写入，请关闭旧版工作台后重试")?;
        let counts = inspect(&mut guard).await?;
        let backups = root.join("legacy-backups");
        fs::create_dir_all(&backups).map_err(|_| "无法建立旧库备份目录")?;
        let temporary = NamedTempFile::new_in(&backups).map_err(|_| "无法建立备份文件")?;
        let mut reader = open(&source_path, false, true).await?;
        sqlx::query("VACUUM INTO ?")
            .bind(temporary.path().to_string_lossy().as_ref())
            .execute(&mut reader)
            .await
            .map_err(|_| "无法备份旧库，迁移已暂停")?;
        reader.close().await.map_err(|_| "无法关闭旧库备份连接")?;
        let mut copied = open(temporary.path(), false, true).await?;
        if inspect(&mut copied).await? != counts {
            return Err("备份与旧库的记录数量或结构不一致，迁移已暂停".into());
        }
        // Compare complete column values, including links, without logging record contents.
        for table in counts.keys() {
            if !same_rows(&mut guard, &mut copied, table).await? {
                return Err("旧库备份的记录内容校验失败，迁移已暂停".into());
            }
        }
        copied.close().await.map_err(|_| "无法关闭旧库备份")?;
        temporary
            .as_file()
            .sync_all()
            .map_err(|_| "无法同步旧库备份")?;
        let path = backups.join(format!("workbench-before-accounts-{uid}.db"));
        temporary
            .persist_noclobber(&path)
            .map_err(|_| "无法保存旧库备份")?;
        fs::copy(&path, &target).map_err(|_| "无法复制旧库备份至临时工作空间")?;
        backup = Some(path);
        legacy_lock = Some(guard);
        Some(counts)
    } else {
        None
    };
    let mut conn = open(&target, !from_legacy, false).await?;
    MIGRATOR
        .run_direct(&mut conn)
        .await
        .map_err(|_| "数据库版本无法安全升级，旧数据仍保留")?;
    let counts = inspect(&mut conn).await?;
    if let Some(legacy) = legacy_counts {
        if legacy
            .iter()
            .any(|(name, count)| name != "_sqlx_migrations" && counts.get(name) != Some(count))
        {
            return Err("迁移后的记录数量与旧库不一致，迁移已暂停".into());
        }
        let mut original = open(backup.as_ref().unwrap(), false, true).await?;
        for table in legacy
            .keys()
            .filter(|table| table.as_str() != "_sqlx_migrations")
        {
            if !same_rows(&mut original, &mut conn, table).await? {
                return Err("升级会更改旧库记录内容，迁移已暂停".into());
            }
        }
        original.close().await.map_err(|_| "无法关闭旧库备份")?;
    }
    conn.close().await.map_err(|_| "无法关闭临时数据库")?;
    fs::OpenOptions::new()
        .write(true)
        .open(&target)
        .and_then(|file| file.sync_all())
        .map_err(|_| "无法同步工作空间")?;
    Ok(Prepared {
        stage,
        backup,
        published: None,
        _legacy_lock: legacy_lock,
    })
}

async fn inspect(conn: &mut SqliteConnection) -> Result<BTreeMap<String, i64>> {
    let integrity: Vec<String> = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_all(&mut *conn)
        .await
        .map_err(|_| "SQLite 完整性检查失败")?;
    let fk = sqlx::query("PRAGMA foreign_key_check")
        .fetch_optional(&mut *conn)
        .await
        .map_err(|_| "SQLite 关联检查失败")?;
    if integrity != ["ok"] || fk.is_some() {
        return Err("数据库存在完整性或关联错误，迁移已暂停".into());
    }
    let names: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    ).fetch_all(&mut *conn).await.map_err(|_| "无法读取数据库结构")?;
    if names
        .iter()
        .any(|name| !name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_'))
    {
        return Err("旧库包含无法识别的表名，迁移已暂停".into());
    }
    let mut counts = BTreeMap::new();
    for name in names {
        let count = sqlx::query_scalar(&format!("SELECT count(*) FROM \"{name}\""))
            .fetch_one(&mut *conn)
            .await
            .map_err(|_| "无法核对数据数量")?;
        counts.insert(name, count);
    }
    Ok(counts)
}

async fn same_rows(
    left: &mut SqliteConnection,
    right: &mut SqliteConnection,
    table: &str,
) -> Result<bool> {
    let fields: Vec<String> =
        sqlx::query_scalar("SELECT name FROM pragma_table_info(?) ORDER BY cid")
            .bind(table)
            .fetch_all(&mut *left)
            .await
            .map_err(|_| "无法核对数据库字段")?;
    let fields: Vec<String> = fields
        .iter()
        .map(|f| format!("\"{}\"", f.replace('"', "\"\"")))
        .collect();
    let columns = fields.join(",");
    let sql = format!("SELECT {columns} FROM \"{table}\" ORDER BY {columns}");
    let mut a = sqlx::query(&sql).fetch(&mut *left);
    let mut b = sqlx::query(&sql).fetch(&mut *right);
    use futures_util::TryStreamExt;
    loop {
        let a = a.try_next().await.map_err(|_| "无法读取旧库记录")?;
        let b = b.try_next().await.map_err(|_| "无法读取待验证记录")?;
        match (a, b) {
            (None, None) => return Ok(true),
            (Some(a), Some(b)) if row_json(&a)? == row_json(&b)? => (),
            _ => return Ok(false),
        }
    }
}

fn row_json(row: &SqliteRow) -> Result<Value> {
    let mut object = Map::new();
    for column in row.columns() {
        let i = column.ordinal();
        let raw = row.try_get_raw(i).map_err(|_| "无法读取记录字段")?;
        let value =
            if raw.is_null() {
                Value::Null
            } else {
                match raw.type_info().name() {
                    "TEXT" => json!(row.try_get::<String, _>(i).map_err(|_| "文本无效")?),
                    "INTEGER" => json!(row.try_get::<i64, _>(i).map_err(|_| "整数无效")?),
                    "REAL" => json!(row.try_get::<f64, _>(i).map_err(|_| "数值无效")?),
                    "BLOB" => json!(STANDARD
                        .encode(row.try_get::<Vec<u8>, _>(i).map_err(|_| "二进制记录无效")?)),
                    _ => return Err("数据库包含无法安全验证的字段类型".into()),
                }
            };
        object.insert(column.name().into(), value);
    }
    Ok(Value::Object(object))
}

pub fn avatar(dir: &Path) -> Result<Option<String>> {
    let mut bytes = Vec::new();
    if File::open(dir.join("avatar.png"))
        .and_then(|file| file.take(MAX_IMAGE as u64 + 1).read_to_end(&mut bytes))
        .is_ok()
        && bytes.len() <= MAX_IMAGE
        && bytes.starts_with(b"\x89PNG\r\n\x1a\n")
    {
        return Ok(Some(format!(
            "data:image/png;base64,{}",
            STANDARD.encode(bytes)
        )));
    }
    Ok(None)
}

pub fn normalize_avatar(data: &str) -> Result<Vec<u8>> {
    if data.len() > MAX_IMAGE.div_ceil(3) * 4 {
        return Err("头像文件须在 5 MB 以内".into());
    }
    let bytes = STANDARD.decode(data).map_err(|_| "头像内容无效")?;
    if bytes.len() > MAX_IMAGE {
        return Err("头像文件须在 5 MB 以内".into());
    }
    let format = image::guess_format(&bytes).map_err(|_| "头像只支持 PNG、JPG 和 WebP")?;
    if !matches!(
        format,
        ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP
    ) {
        return Err("头像只支持 PNG、JPG 和 WebP".into());
    }
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(96 * 1024 * 1024);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|_| "无法解码头像，图片边长须在 4096 像素以内")?;
    let mut bytes = Cursor::new(Vec::new());
    image
        .resize_to_fill(256, 256, image::imageops::FilterType::Lanczos3)
        .write_to(&mut bytes, ImageFormat::Png)
        .map_err(|_| "保存头像失败")?;
    Ok(bytes.into_inner())
}

#[cfg(test)]
pub fn set_avatar(dir: &Path, data: Option<String>) -> Result<()> {
    let bytes = data.as_deref().map(normalize_avatar).transpose()?;
    write_avatar(dir, bytes.as_deref())
}

pub fn write_avatar(dir: &Path, bytes: Option<&[u8]>) -> Result<()> {
    let path = dir.join("avatar.png");
    let Some(bytes) = bytes else {
        return match fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err("无法恢复默认头像".into()),
        };
    };
    if fs::metadata(&path).is_ok_and(|existing| existing.len() == bytes.len() as u64)
        && fs::read(&path).is_ok_and(|current| current == bytes)
    {
        return Ok(());
    }
    let mut file = NamedTempFile::new_in(dir).map_err(|_| "无法准备头像文件")?;
    file.write_all(bytes).map_err(|_| "保存头像失败")?;
    file.as_file().sync_all().map_err(|_| "保存头像失败")?;
    file.persist(path).map_err(|_| "保存头像失败")?;
    Ok(())
}

#[tauri::command]
pub async fn workspace_read(
    app: tauri::AppHandle,
    session: String,
    operation: String,
    values: Vec<Value>,
) -> Result<Vec<Value>> {
    let account = lease(&app, &session).await?;
    let sql = match operation.as_str() {
        "projects" | "stages" | "tasks" | "schedules" | "events" =>
            format!("SELECT * FROM {operation} ORDER BY created_at,id"),
        "preferences" => "SELECT key,value FROM settings WHERE key IN ('accent','dashboard-layout')".into(),
        "theme" => "SELECT value FROM settings WHERE key='theme'".into(),
        "font_scale" => "SELECT value FROM settings WHERE key='font-scale'".into(),
        "conversations" => "SELECT * FROM assistant_conversations ORDER BY pinned_at IS NOT NULL DESC,pinned_at DESC,created_at DESC,id DESC".into(),
        "messages" => "SELECT * FROM assistant_messages WHERE conversation_id=? ORDER BY created_at,rowid".into(),
        _ => return Err("不支持的工作空间读取操作".into()),
    };
    let mut conn = account.connect().await?;
    let rows = bind(&sql, &values)?
        .fetch_all(&mut conn)
        .await
        .map_err(|e| e.to_string())?;
    let mut out = rows.iter().map(row_json).collect::<Result<Vec<_>>>()?;
    if operation == "schedules" {
        for row in &mut out {
            if let Some(obj) = row.as_object_mut() {
                if obj.get("end_date").is_some_and(Value::is_null) {
                    obj.remove("end_date");
                }
                for key in ["place", "address"] {
                    if obj.get(key).is_some_and(Value::is_null) {
                        obj.insert(key.into(), Value::String(String::new()));
                    }
                }
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn workspace_write(
    app: tauri::AppHandle,
    session: String,
    operation: String,
    values: Vec<Value>,
) -> Result<u64> {
    let account = lease(&app, &session).await?;
    let sql = match operation.as_str() {
        "accent" => "INSERT INTO settings(key,value) VALUES ('accent',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        "dashboard_layout" => "INSERT INTO settings(key,value) VALUES ('dashboard-layout',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        "font_scale" => "INSERT INTO settings(key,value) VALUES ('font-scale',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        "theme" => "INSERT INTO settings(key,value) VALUES ('theme',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        "create_conversation" => "INSERT INTO assistant_conversations(id,title,created_at,updated_at) VALUES (?,?,?,?)",
        "rename_conversation" => "UPDATE assistant_conversations SET title=?,updated_at=?,title_manual=CASE WHEN ?=1 THEN 1 ELSE title_manual END WHERE id=? AND (?=1 OR title_manual=0)",
        "pin_conversation" => "UPDATE assistant_conversations SET pinned_at=? WHERE id=?",
        "save_message" => "INSERT INTO assistant_messages(id,conversation_id,role,text,attachments,proposals,draft_state,created_at,draft_revision,response_status,notice,related_draft_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET text=excluded.text,proposals=excluded.proposals WHERE assistant_messages.draft_state IN ('none','pending') AND assistant_messages.draft_revision=excluded.draft_revision",
        "touch_conversation" => "UPDATE assistant_conversations SET updated_at=? WHERE id=?",
        "update_draft" => "UPDATE assistant_messages SET proposals=?,draft_revision=draft_revision+1 WHERE id=? AND draft_state='pending' AND draft_revision=?",
        "cancel_draft" => "UPDATE assistant_messages SET draft_state='cancelled',draft_revision=draft_revision+1 WHERE id=? AND draft_state='pending' AND (? IS NULL OR draft_revision=?)",
        "delete_conversation" => "DELETE FROM assistant_conversations WHERE id=?",
        _ => return Err("不支持的工作空间写入操作".into()),
    };
    let mut conn = account.connect().await?;
    Ok(bind(sql, &values)?
        .execute(&mut conn)
        .await
        .map_err(|e| e.to_string())?
        .rows_affected())
}

fn bind<'q>(
    sql: &'q str,
    values: &'q [Value],
) -> Result<sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments<'q>>> {
    let mut query = sqlx::query(sql);
    for value in values {
        query = match value {
            Value::String(s) => query.bind(s),
            Value::Null => query.bind(Option::<String>::None),
            Value::Number(n) if n.is_i64() => query.bind(n.as_i64()),
            _ => return Err("无效的工作空间参数".into()),
        };
    }
    Ok(query)
}

#[tauri::command]
pub async fn workspace_save(
    app: tauri::AppHandle,
    session: String,
    table: String,
    record: Value,
) -> Result<()> {
    let account = lease(&app, &session).await?;
    let fields = crate::assistant_operations::columns(&table)?;
    let mut conn = account.connect().await?;
    let mut tx = conn
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(|e| e.to_string())?;
    let data = crate::assistant_operations::load(&mut tx).await?;
    crate::assistant_operations::validate_workspace(&table, &record, &data)?;
    let updates = fields
        .iter()
        .filter(|field| **field != "id")
        .map(|f| format!("{f}=excluded.{f}"))
        .collect::<Vec<_>>()
        .join(",");
    let sql = format!(
        "INSERT INTO {table} ({}) VALUES ({}) ON CONFLICT(id) DO UPDATE SET {updates}",
        fields.join(","),
        vec!["?"; fields.len()].join(",")
    );
    let values: Vec<Value> = fields
        .iter()
        .map(|field| {
            if table == "schedules" && matches!(*field, "place" | "address") {
                Value::String(record[*field].as_str().unwrap_or("").to_owned())
            } else {
                record[*field].clone()
            }
        })
        .collect();
    bind(&sql, &values)?
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn workspace_delete(
    app: tauri::AppHandle,
    session: String,
    table: String,
    id: String,
) -> Result<()> {
    let account = lease(&app, &session).await?;
    crate::assistant_operations::columns(&table)?;
    sqlx::query(&format!("DELETE FROM {table} WHERE id=?"))
        .bind(id)
        .execute(&mut account.connect().await?)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn canonical_backup_path(path: &str) -> Result<PathBuf> {
    let path = PathBuf::from(path);
    if !path.is_absolute()
        || !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
    {
        return Err("请选择 JSON 文件".into());
    }
    let name = path.file_name().ok_or("无效的文件名")?;
    let parent = path
        .parent()
        .ok_or("无效的文件目录")?
        .canonicalize()
        .map_err(|_| "无法访问文件目录")?;
    Ok(parent.join(name))
}

fn is_in_backup_folder(path: &Path, folder: &Path) -> bool {
    folder.canonicalize().ok().as_deref() == path.parent()
}

#[tauri::command]
pub async fn workspace_read_backup(
    app: tauri::AppHandle,
    session: String,
    path: String,
) -> Result<String> {
    let account = lease(&app, &session).await?;
    let path = canonical_backup_path(&path)?
        .canonicalize()
        .map_err(|_| "无法访问备份文件")?;
    if outside_data(&account.root, &path).is_err()
        && !is_in_backup_folder(&path, &account.dir.join("backups"))
        && !(is_in_backup_folder(&path, &account.root.join("backups"))
            && crate::accounts::legacy_owner(&app, &account.uid).await?)
    {
        return Err("不能读取其他工作空间的备份".into());
    }
    let mut text = String::new();
    File::open(path)
        .map_err(|_| "无法打开备份")?
        .take(MAX_BACKUP + 1)
        .read_to_string(&mut text)
        .map_err(|_| "无法读取 UTF-8 备份文件")?;
    if text.len() as u64 > MAX_BACKUP {
        return Err("文件超过 30 MB".into());
    }
    Ok(text)
}

#[tauri::command]
pub async fn workspace_write_backup(
    app: tauri::AppHandle,
    session: String,
    path: String,
) -> Result<()> {
    let account = lease(&app, &session).await?;
    let mut conn = account.connect().await?;
    let mut tx = conn.begin().await.map_err(|e| e.to_string())?;
    let mut snapshot = crate::assistant_operations::load(&mut tx).await?;
    let focus_sessions = crate::v2_store::load_focus_rows(&mut tx).await?;
    let growth = crate::v2_store::load_growth_bundle(&mut tx).await?;
    let reminder_marks = crate::v2_store::load_reminder_marks(&mut tx).await?;
    let assistant_memories = crate::v2_store::load_memories(&mut tx).await?;
    let mut safe_settings = serde_json::Map::new();
    for key in crate::v2_store::SAFE_SETTING_KEYS {
        if let Some(val) = sqlx::query_scalar::<_, String>("SELECT value FROM settings WHERE key=?")
            .bind(*key)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| e.to_string())?
        {
            safe_settings.insert((*key).into(), Value::String(val));
        }
    }
    tx.commit().await.map_err(|e| e.to_string())?;
    if let Some(schedules) = snapshot["schedules"].as_array_mut() {
        for s in schedules {
            if let Some(obj) = s.as_object_mut() {
                if obj.get("end_date").is_some_and(Value::is_null) {
                    obj.remove("end_date");
                }
            }
        }
    }
    snapshot["format"] = json!("local-workbench");
    snapshot["version"] = json!(2);
    snapshot["exported_at"] = json!(crate::assistant_operations::stamp());
    snapshot["focus_sessions"] = Value::Array(focus_sessions);
    snapshot["growth"] = growth;
    snapshot["reminder_marks"] = reminder_marks;
    snapshot["assistant_memories"] = Value::Array(assistant_memories);
    snapshot["settings"] = Value::Object(safe_settings);
    let path = canonical_backup_path(&path)?;
    let parent = path.parent().ok_or("无效的文件目录")?;
    outside_data(&account.root, parent)?;
    if path.exists() {
        outside_data(&account.root, &path)?;
    }
    let mut file = NamedTempFile::new_in(parent).map_err(|_| "无法创建备份文件")?;
    file.write_all(&serde_json::to_vec_pretty(&snapshot).map_err(|_| "备份编码失败")?)
        .and_then(|_| file.as_file().sync_all())
        .map_err(|_| "无法写入备份文件")?;
    file.persist(path).map_err(|_| "无法保存备份文件")?;
    Ok(())
}
