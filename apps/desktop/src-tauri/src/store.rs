use argon2::{
    password_hash::{PasswordHasher, SaltString},
    Algorithm, Argon2, Params, Version,
};
use rand_core::OsRng;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub root: PathBuf,
    #[serde(default = "default_name")]
    pub name: String,
    pub username: String,
    pub shared: Option<PathBuf>,
    pub autostart: bool,
    pub server_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupInput {
    pub root: PathBuf,
    pub name: String,
    pub username: String,
    pub password: String,
    pub shared: Option<PathBuf>,
    pub autostart: bool,
}

pub fn default_name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_else(|_| "家庭电脑".into())
}

pub fn validate_device_name(raw: &str) -> Result<String, String> {
    let name = raw.trim();
    if name.is_empty()
        || name.chars().count() > 32
        || name.chars().any(char::is_control)
    {
        return Err("设备名称须为 1 到 32 个字符。".into());
    }
    Ok(name.to_owned())
}

pub fn load(app_data: &Path) -> Result<Option<Settings>, String> {
    match fs::read(app_data.join("host.json")) {
        Ok(contents) => {
            serde_json::from_slice(&contents).map_err(|e| format!("无法读取主机配置：{e}"))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("无法读取主机配置：{e}")),
    }
}

pub fn save(app_data: &Path, root: &Path, input: SetupInput) -> Result<Settings, String> {
    let name = validate_device_name(&input.name)?;
    let username = input.username.trim();
    if username.is_empty()
        || username.chars().count() > 32
        || username.chars().any(char::is_whitespace)
    {
        return Err("用户名须为 1 到 32 个字符，不含空白。".into());
    }
    if input.password.chars().count() < 8 || input.password.len() > 1024 {
        return Err("密码至少需要 8 个字符。".into());
    }
    let shared = input.shared.map(|path| canonical_dir(&path)).transpose()?;
    if shared
        .as_ref()
        .is_some_and(|path| path.starts_with(root) || root.starts_with(path))
    {
        return Err("请选择数据目录之外的共享文件夹。".into());
    }
    let settings = Settings {
        root: root.to_owned(),
        name,
        username: username.into(),
        shared,
        autostart: input.autostart,
        server_id: Uuid::new_v4().to_string(),
    };
    let dir = root.join(".Unispace");
    let database = dir.join("db.sqlite");
    if database.exists() {
        return Err("此目录已经包含 UniSpace 数据。请选择另一个目录。".into());
    }
    let metadata = dir.parent().and_then(|parent| fs::metadata(parent).ok());
    if !metadata.is_some_and(|meta| meta.is_dir()) {
        return Err("数据目录不可用。".into());
    }
    let password_hash = Argon2::new(
        Algorithm::Argon2id,
        Version::V0x13,
        Params::new(64 * 1024, 3, 4, None).map_err(|e| e.to_string())?,
    )
    .hash_password(input.password.as_bytes(), &SaltString::generate(&mut OsRng))
    .map_err(|_| "无法保护管理员密码。")?
    .to_string();
    fs::create_dir_all(app_data).map_err(|e| e.to_string())?;
    fs::create_dir(&dir).map_err(|e| format!("无法创建数据目录：{e}"))?;
    let temp = app_data.join("host.json.tmp");
    let result = (|| {
        let mut conn = Connection::open(&database).map_err(|e| e.to_string())?;
        conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;")
            .map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute_batch("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL, quota_bytes INTEGER NOT NULL DEFAULT -1, used_bytes INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);")
            .map_err(|e| e.to_string())?;
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        tx.execute("INSERT INTO users (id, username, display_name, password_hash, role, created_at, updated_at) VALUES (?1, ?2, ?2, ?3, 'admin', ?4, ?4)", params![Uuid::new_v4().to_string(), username, password_hash, timestamp]).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        drop(conn);
        fs::write(
            &temp,
            serde_json::to_vec_pretty(&settings).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        fs::rename(&temp, app_data.join("host.json")).map_err(|e| e.to_string())?;
        Ok(settings)
    })();
    if result.is_err() {
        for file in [
            &temp,
            &database,
            &dir.join("db.sqlite-wal"),
            &dir.join("db.sqlite-shm"),
        ] {
            let _ = fs::remove_file(file);
        }
        let _ = fs::remove_dir(dir);
    }
    result
}

pub fn persist(app_data: &Path, settings: &Settings) -> Result<(), String> {
    fs::create_dir_all(app_data).map_err(|e| e.to_string())?;
    let temp = app_data.join("host.json.tmp");
    fs::write(&temp, serde_json::to_vec_pretty(settings).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    fs::rename(&temp, app_data.join("host.json")).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn canonical_dir(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err("请选择电脑上的绝对目录路径。".into());
    }
    let canonical = path.canonicalize().map_err(|_| "目录不存在或无法读取。")?;
    if !canonical.is_dir() {
        return Err("请选择文件夹。".into());
    }
    if canonical.to_string_lossy().starts_with(r"\\?\UNC\") {
        return Err("请选择本机磁盘上的文件夹。".into());
    }
    Ok(canonical)
}
