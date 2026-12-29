use crate::members;
use crate::pairing::Pairing;
use crate::spaces::{self, FileError, Spaces};
use axum::{
    body::Body,
    extract::{ConnectInfo, Request, State},
    http::{header, HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    Router,
};
use base64::Engine;
use futures_util::StreamExt;
use percent_encoding::{percent_decode_str, utf8_percent_encode, NON_ALPHANUMERIC};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::net::SocketAddr;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio_util::io::ReaderStream;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub dav_enabled: bool,
    pub smb_enabled: bool,
    pub smb_message: String,
    pub https_enabled: bool,
}

#[derive(Clone)]
pub struct DavState {
    pub pairing: Pairing,
}

fn db(settings: &crate::store::Settings) -> Option<Connection> {
    let conn = Connection::open_with_flags(
        settings.root.join(".Unispace/db.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_WRITE,
    )
    .ok()?;
    conn.busy_timeout(std::time::Duration::from_secs(2)).ok()?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS protocol_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
    )
    .ok()?;
    Some(conn)
}

fn get_value(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row(
        "SELECT value FROM protocol_config WHERE key=?1",
        [key],
        |row| row.get(0),
    )
    .optional()
    .ok()
    .flatten()
}

fn set_value(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO protocol_config (key,value) VALUES (?1,?2)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![key, value],
    )
    .map_err(|_| "无法保存对外服务设置。".to_string())?;
    Ok(())
}

pub fn get_setting(settings: &crate::store::Settings, key: &str) -> Option<String> {
    get_value(&db(settings)?, key)
}

pub fn set_setting(
    settings: &crate::store::Settings,
    key: &str,
    value: &str,
) -> Result<(), String> {
    let conn = db(settings).ok_or("无法读取主机设置。")?;
    set_value(&conn, key, value)
}

pub fn trash_retention_days(settings: &crate::store::Settings) -> u32 {
    get_setting(settings, "trash_retention_days")
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|value| matches!(*value, 0 | 7 | 30 | 90))
        .unwrap_or(30)
}

pub fn config(settings: &crate::store::Settings) -> Config {
    let Some(conn) = db(settings) else {
        return Config {
            dav_enabled: true,
            smb_enabled: false,
            smb_message: String::new(),
            https_enabled: false,
        };
    };
    Config {
        dav_enabled: get_value(&conn, "dav_enabled").as_deref() != Some("0"),
        smb_enabled: get_value(&conn, "smb_enabled").as_deref() == Some("1"),
        smb_message: get_value(&conn, "smb_message").unwrap_or_default(),
        https_enabled: get_value(&conn, "https_enabled").as_deref() == Some("1"),
    }
}

pub fn https_enabled(settings: &crate::store::Settings) -> bool {
    config(settings).https_enabled
}

pub fn set_https_enabled(settings: &crate::store::Settings, enabled: bool) -> Result<(), String> {
    ensure_certificate(settings)?;
    let conn = db(settings).ok_or("无法读取主机存储配置。")?;
    set_value(&conn, "https_enabled", if enabled { "1" } else { "0" })
}

pub fn ensure_certificate(settings: &crate::store::Settings) -> Result<(Vec<u8>, Vec<u8>), String> {
    let directory = settings.root.join(".Unispace").join("tls");
    fs::create_dir_all(&directory).map_err(|_| "无法创建证书目录。".to_string())?;
    let cert_path = directory.join("cert.der");
    let key_path = directory.join("key.der");
    if let (Ok(cert), Ok(key)) = (fs::read(&cert_path), fs::read(&key_path)) {
        if !cert.is_empty() && !key.is_empty() {
            return Ok((cert, key));
        }
    }
    let generated = rcgen::generate_simple_self_signed(vec![
        "Unispace.local".to_string(),
        "localhost".to_string(),
    ])
    .map_err(|_| "无法生成 HTTPS 证书。".to_string())?;
    let cert = generated.cert.der().to_vec();
    let key = generated.key_pair.serialize_der();
    fs::write(&cert_path, &cert).map_err(|_| "无法保存 HTTPS 证书。".to_string())?;
    fs::write(&key_path, &key).map_err(|_| "无法保存 HTTPS 证书。".to_string())?;
    Ok((cert, key))
}

pub fn certificate_fingerprint(settings: &crate::store::Settings) -> Option<String> {
    use sha2::{Digest, Sha256};
    let (cert, _) = ensure_certificate(settings).ok()?;
    let digest = Sha256::digest(cert);
    Some(
        digest
            .iter()
            .map(|byte| format!("{byte:02X}"))
            .collect::<Vec<_>>()
            .join(":"),
    )
}

pub fn tls_acceptor(settings: &crate::store::Settings) -> Result<tokio_rustls::TlsAcceptor, String> {
    use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
    let (cert, key) = ensure_certificate(settings)?;
    #[allow(deprecated)]
    let provider = std::sync::Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|_| "无法初始化 HTTPS。".to_string())?
        .with_no_client_auth()
        .with_single_cert(
            vec![CertificateDer::from(cert)],
            PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key)),
        )
        .map_err(|_| "无法加载 HTTPS 证书。".to_string())?;
    Ok(tokio_rustls::TlsAcceptor::from(std::sync::Arc::new(config)))
}

pub fn dav_enabled(settings: &crate::store::Settings) -> bool {
    config(settings).dav_enabled
}

pub fn set_dav_enabled(settings: &crate::store::Settings, enabled: bool) -> Result<(), String> {
    let conn = db(settings).ok_or("无法读取主机存储配置。")?;
    set_value(&conn, "dav_enabled", if enabled { "1" } else { "0" })
}

#[cfg(windows)]
fn current_user() -> Option<String> {
    use windows_sys::Win32::System::WindowsProgramming::GetUserNameW;
    let mut buffer = [0u16; 320];
    let mut size: u32 = buffer.len() as u32;
    let result = unsafe { GetUserNameW(buffer.as_mut_ptr(), &mut size) };
    if result == 0 {
        return None;
    }
    buffer
        .split(|unit| *unit == 0)
        .next()
        .map(|chars| String::from_utf16_lossy(chars))
}

#[cfg(not(windows))]
fn current_user() -> Option<String> {
    None
}

pub fn smb_supported() -> bool {
    static SUPPORTED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *SUPPORTED.get_or_init(|| {
        cfg!(windows)
            && std::process::Command::new("net")
                .arg("/?")
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .is_ok()
    })
}

pub fn set_smb_enabled(settings: &crate::store::Settings, enabled: bool) -> Result<Config, String> {
    if !smb_supported() {
        return Err("当前系统不支持自动配置 SMB 共享。".into());
    }
    let conn = db(settings).ok_or("无法读取主机存储配置。")?;
    let shared = settings.root.join("shared");
    fs::create_dir_all(&shared).map_err(|_| "无法创建共享空间目录。".to_string())?;
    let share = "Unispace";
    let result = if enabled {
        let path = share_path_for_net(&shared);
        let attempts: [Vec<String>; 3] = [
            current_user().map(|user| vec!["share".to_string(), format!("{share}={path}"), format!("/GRANT:{user}=FULL")]).unwrap_or_default(),
            vec!["share".to_string(), format!("{share}={path}"), "/GRANT:Everyone,READ".to_string()],
            vec!["share".to_string(), format!("{share}={path}")],
        ];
        let mut last = String::from("系统 SMB 共享配置失败。");
        let mut configured = false;
        for attempt in attempts {
            if attempt.is_empty() {
                continue;
            }
            let args: Vec<&str> = attempt.iter().map(String::as_str).collect();
            match run_net(&args) {
                Ok(()) => {
                    configured = true;
                    break;
                }
                Err(text) => last = text,
            }
        }
        if configured {
            Ok(())
        } else {
            Err(friendly_smb_error(&last))
        }
    } else {
        run_net(&["share", share, "/delete"]).or_else(|text| {
            if is_missing_share_error(&text) {
                Ok(())
            } else {
                Err(friendly_smb_error(&text))
            }
        })
    };
    let (state, message) = match result {
        Ok(()) => (
            enabled,
            if enabled {
                "系统 SMB 共享已开启。".to_string()
            } else {
                String::new()
            },
        ),
        Err(message) => {
            let _ = set_value(&conn, "smb_enabled", "0");
            let _ = set_value(&conn, "smb_message", &message);
            return Err(message);
        }
    };
    set_value(&conn, "smb_enabled", if state { "1" } else { "0" })?;
    set_value(&conn, "smb_message", &message)?;
    Ok(Config {
        dav_enabled: get_value(&conn, "dav_enabled").as_deref() != Some("0"),
        smb_enabled: state,
        smb_message: message,
        https_enabled: get_value(&conn, "https_enabled").as_deref() == Some("1"),
    })
}

fn share_path_for_net(shared: &Path) -> String {
    let text = shared.to_string_lossy().to_string();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        text
    }
}

/// net.exe 等系统工具输出使用控制台代码页（中文系统为 GBK），
/// 直接按 UTF-8 解码会产生乱码，这里按系统 ANSI 代码页转换。
#[cfg(windows)]
fn decode_console_output(bytes: &[u8]) -> String {
    use windows_sys::Win32::Globalization::{CP_ACP, MultiByteToWideChar, MB_ERR_INVALID_CHARS};
    let length = unsafe {
        MultiByteToWideChar(CP_ACP, MB_ERR_INVALID_CHARS, bytes.as_ptr(), bytes.len() as i32, std::ptr::null_mut(), 0)
    };
    if length <= 0 {
        return String::from_utf8_lossy(bytes).into_owned();
    }
    let mut buffer = vec![0u16; length as usize];
    let written = unsafe {
        MultiByteToWideChar(
            CP_ACP,
            MB_ERR_INVALID_CHARS,
            bytes.as_ptr(),
            bytes.len() as i32,
            buffer.as_mut_ptr(),
            length,
        )
    };
    if written <= 0 {
        return String::from_utf8_lossy(bytes).into_owned();
    }
    String::from_utf16_lossy(&buffer[..written as usize])
}

fn run_net(args: &[&str]) -> Result<(), String> {
    let mut command = std::process::Command::new("net");
    command.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let output = command
        .output()
        .map_err(|_| "无法调用系统 SMB 共享工具。".to_string())?;
    if output.status.success() {
        return Ok(());
    }
    #[cfg(windows)]
    let text = format!("{}{}", decode_console_output(&output.stdout), decode_console_output(&output.stderr));
    #[cfg(not(windows))]
    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    Err(text)
}

fn is_missing_share_error(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower.contains("系统错误 2")
        || lower.contains("system error 2")
        || lower.contains("not recognized")
        || lower.contains("找不到")
        || lower.contains("does not exist")
        || lower.contains("尚未共享")
        || lower.contains("没有启动服务器服务")
        || lower.contains("server service is not started")
}

fn friendly_smb_error(text: &str) -> String {
    let lower = text.to_lowercase();
    if lower.contains("拒绝访问")
        || lower.contains("access is denied")
        || lower.contains("系统错误 5")
        || lower.contains("system error 5")
        || lower.contains("elevation")
        || lower.contains("管理员权限")
    {
        "系统 SMB 共享需要管理员权限，请以管理员身份运行 UniSpace，或改用 WebDAV。".into()
    } else if lower.contains("已存在")
        || lower.contains("already exists")
        || lower.contains("同名")
    {
        "系统中已存在同名 SMB 共享，请先在 Windows 中移除后重试。".into()
    } else if lower.contains("系统错误 67") || lower.contains("system error 67") || lower.contains("网络名") || lower.contains("network name") {
        format!("系统 SMB 共享配置失败：共享路径无效或文件共享服务未启用。{text}")
    } else {
        format!("系统 SMB 共享配置失败，请确认以管理员身份运行 UniSpace 且系统已启用文件共享服务。{text}")
    }
}

pub fn router(pairing: Pairing) -> Router {
    Router::new().fallback(handle).with_state(DavState { pairing })
}

fn basic_unauthorized() -> Response {
    (
        StatusCode::UNAUTHORIZED,
        [(header::WWW_AUTHENTICATE, "Basic realm=\"Unispace\"")],
        "Unauthorized",
    )
        .into_response()
}

struct DavUser {
    id: String,
    admin: bool,
}

fn verified_dav_passwords() -> &'static Mutex<HashMap<String, (String, [u8; 32], Instant)>> {
    static CACHE: OnceLock<Mutex<HashMap<String, (String, [u8; 32], Instant)>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn authenticate(settings: &crate::store::Settings, headers: &HeaderMap) -> Option<DavUser> {
    let raw = headers
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Basic ")?;
    let decoded = String::from_utf8(base64::engine::general_purpose::STANDARD.decode(raw.trim()).ok()?).ok()?;
    let (username, password) = decoded.split_once(':')?;
    let conn = Connection::open_with_flags(
        settings.root.join(".Unispace/db.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .ok()?;
    let row: Option<(String, String, String, String)> = conn
        .query_row(
            "SELECT id,username,password_hash,role FROM users WHERE username=?1 AND status='active'",
            [username],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()
        .ok()?;
    let (id, username, hash, role) = row?;
    let _ = username;
    let digest: [u8; 32] = {
        use sha2::{Digest, Sha256};
        Sha256::digest(password.as_bytes()).into()
    };
    let now = Instant::now();
    if let Ok(cache) = verified_dav_passwords().lock() {
        if let Some((cached_hash, cached_digest, verified_at)) = cache.get(&id) {
            if cached_hash == &hash
                && cached_digest == &digest
                && now.duration_since(*verified_at) < Duration::from_secs(300)
            {
                return Some(DavUser {
                    id,
                    admin: role == "admin",
                });
            }
        }
    }
    if !members::verify_password(password, &hash) {
        return None;
    }
    if let Ok(mut cache) = verified_dav_passwords().lock() {
        if cache.len() >= 256 {
            cache.clear();
        }
        cache.insert(id.clone(), (hash, digest, now));
    }
    Some(DavUser {
        id,
        admin: role == "admin",
    })
}

pub(crate) fn file_error_response(error: FileError) -> Response {
    let status = error.status();
    let code = error.code();
    let message = error.message();
    (status, axum::Json(json!({"error": {"code": code, "message": message}}))).into_response()
}

fn xml_response(status: StatusCode, body: String) -> Response {
    (
        status,
        [(header::CONTENT_TYPE, "application/xml; charset=utf-8")],
        body,
    )
        .into_response()
}

fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn encode_segment(input: &str) -> String {
    utf8_percent_encode(input, NON_ALPHANUMERIC).to_string()
}

fn decode_path(path: &str) -> String {
    percent_decode_str(path).decode_utf8_lossy().into_owned()
}

fn http_date(modified: Option<SystemTime>) -> String {
    let time = modified.unwrap_or_else(SystemTime::now);
    let secs = time
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let days = (secs / 86_400) as i64;
    let seconds_of_day = secs % 86_400;
    let (hour, minute, second) = (
        seconds_of_day / 3600,
        (seconds_of_day % 3600) / 60,
        seconds_of_day % 60,
    );
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let mut year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = mp + if mp < 10 { 3 } else { -9 };
    if month <= 2 {
        year += 1;
    }
    const WEEKDAYS: [&str; 7] = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];
    const MONTHS: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    format!(
        "{}, {:02} {} {} {:02}:{:02}:{:02} GMT",
        WEEKDAYS[(days.rem_euclid(7)) as usize],
        day,
        MONTHS[(month - 1) as usize],
        year,
        hour,
        minute,
        second
    )
}

pub(crate) fn content_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "heic" => "image/heic",
        "mp4" => "video/mp4",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "pdf" => "application/pdf",
        "txt" | "md" | "log" | "csv" | "json" | "xml" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn response_prop(href: &str, name: &str, is_dir: bool, size: u64, modified: Option<SystemTime>) -> String {
    let resource = if is_dir {
        "<d:resourcetype><d:collection/></d:resourcetype>"
    } else {
        "<d:resourcetype/>"
    };
    let length = if is_dir {
        String::new()
    } else {
        format!("<d:getcontentlength>{size}</d:getcontentlength>")
    };
    format!(
        "<d:response><d:href>{}</d:href><d:propstat><d:prop><d:displayname>{}</d:displayname>{}{}<d:getlastmodified>{}</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>",
        xml_escape(href),
        xml_escape(name),
        resource,
        length,
        http_date(modified)
    )
}

fn multistatus(entries: Vec<String>) -> Response {
    xml_response(
        StatusCode::MULTI_STATUS,
        format!(
            "<?xml version=\"1.0\" encoding=\"utf-8\"?><d:multistatus xmlns:d=\"DAV:\">{}</d:multistatus>",
            entries.join("")
        ),
    )
}

enum Target {
    Root,
    Path {
        mount_id: String,
        mount_name: String,
        rel: String,
    },
}

fn resolve_target(spaces: &Spaces, raw_path: &str) -> Result<Target, Response> {
    let decoded = decode_path(raw_path);
    let trimmed = decoded
        .strip_prefix("/dav")
        .unwrap_or(&decoded)
        .trim_matches('/');
    if trimmed.is_empty() {
        return Ok(Target::Root);
    }
    let parts: Vec<&str> = trimmed.split('/').collect();
    match parts.first().copied() {
        Some("me") => Ok(Target::Path {
            mount_id: "personal".into(),
            mount_name: "me".into(),
            rel: parts[1..].join("/"),
        }),
        Some("shared") => Ok(Target::Path {
            mount_id: "shared".into(),
            mount_name: "shared".into(),
            rel: parts[1..].join("/"),
        }),
        Some("mounts") if parts.len() >= 2 => {
            let wanted = parts[1];
            let mounts = spaces.mounts().map_err(file_error_response)?;
            let mount = mounts
                .iter()
                .find(|mount| mount.id == wanted || mount.name == wanted)
                .ok_or_else(|| {
                    (StatusCode::NOT_FOUND, "找不到此共享目录。").into_response()
                })?;
            Ok(Target::Path {
                mount_id: mount.id.clone(),
                mount_name: mount.name.clone(),
                rel: parts[2..].join("/"),
            })
        }
        _ => Err((StatusCode::NOT_FOUND, "找不到此路径。").into_response()),
    }
}

fn target_href(target: &Target) -> String {
    match target {
        Target::Root => "/dav/".into(),
        Target::Path {
            mount_id,
            mount_name,
            rel,
        } => {
            let mut href = match mount_id.as_str() {
                "personal" => "/dav/me/".to_string(),
                "shared" => "/dav/shared/".to_string(),
                _ => format!("/dav/mounts/{}/", encode_segment(mount_name)),
            };
            if !rel.is_empty() {
                let encoded = rel
                    .split('/')
                    .map(encode_segment)
                    .collect::<Vec<_>>()
                    .join("/");
                href.push_str(&encoded);
            }
            href
        }
    }
}

fn href_for_child(base: &str, is_dir: bool) -> String {
    if is_dir {
        format!("{}/", base.trim_end_matches('/'))
    } else {
        base.to_string()
    }
}

fn propfind(state: &DavState, user: &DavUser, target: Target, depth: String) -> Response {
    let spaces = match Spaces::open(&state.pairing.settings, user.id.clone(), user.admin) {
        Ok(spaces) => spaces,
        Err(error) => return file_error_response(error),
    };
    match target {
        Target::Root => {
            let mut entries = vec![response_prop("/dav/", "dav", true, 0, None)];
            for mount in spaces.mounts().unwrap_or_default() {
                let href = match mount.id.as_str() {
                    "personal" => "/dav/me/".to_string(),
                    "shared" => "/dav/shared/".to_string(),
                    _ => format!("/dav/mounts/{}/", encode_segment(&mount.name)),
                };
                entries.push(response_prop(&href, &mount.name, true, 0, None));
            }
            multistatus(entries)
        }
        Target::Path {
            mount_id, rel, ..
        } => {
            let mount = match spaces.mount(&mount_id, false) {
                Ok(mount) => mount,
                Err(error) => return file_error_response(error),
            };
            let path = match spaces::existing(&mount.root, &rel) {
                Ok(path) => path,
                Err(error) => return file_error_response(error),
            };
            let meta = match fs::metadata(&path) {
                Ok(meta) => meta,
                Err(error) => return file_error_response(error.into()),
            };
            let base_href = target_href(&Target::Path {
                mount_id: mount_id.clone(),
                mount_name: if mount_id == "personal" {
                    "me".into()
                } else if mount_id == "shared" {
                    "shared".into()
                } else {
                    mount.name.clone()
                },
                rel: rel.clone(),
            });
            let name = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("root")
                .to_string();
            let mut entries = vec![response_prop(
                &base_href,
                &name,
                meta.is_dir(),
                meta.len(),
                meta.modified().ok(),
            )];
            if meta.is_dir() && depth != "0" {
                if let Ok(read) = fs::read_dir(&path) {
                    for entry in read.flatten() {
                        let Some(child_name) = entry.file_name().to_str().map(str::to_owned) else {
                            continue;
                        };
                        let Ok(child_meta) = entry.metadata() else {
                            continue;
                        };
                        let child_href = href_for_child(
                            &format!("{}/{}", base_href.trim_end_matches('/'), encode_segment(&child_name)),
                            child_meta.is_dir(),
                        );
                        entries.push(response_prop(
                            &child_href,
                            &child_name,
                            child_meta.is_dir(),
                            child_meta.len(),
                            child_meta.modified().ok(),
                        ));
                    }
                }
            }
            multistatus(entries)
        }
    }
}

async fn handle(State(state): State<DavState>, req: Request) -> Response {
    let settings = state.pairing.settings.clone();
    let method = req.method().clone();
    let raw_path = req.uri().path().to_string();
    let peer_ip = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|info| info.0.ip().to_string())
        .unwrap_or_else(|| "unknown".into());
    let audit_result = |user: &DavUser, action: &str, target: &str, result: &str, detail: &str| {
        members::audit(
            &settings,
            Some(&user.id),
            action,
            target,
            &peer_ip,
            result,
            detail,
        );
    };
    let user = match authenticate(&settings, req.headers()) {
        Some(user) => user,
        None => {
            members::audit(
                &settings,
                None,
                "dav.auth",
                &raw_path,
                &peer_ip,
                "denied",
                "认证失败",
            );
            return basic_unauthorized();
        }
    };
    if method == Method::OPTIONS {
        let response = Response::builder()
            .status(StatusCode::OK)
            .header("DAV", "1,2")
            .header("MS-Author-Via", "DAV")
            .header(
                "Allow",
                "OPTIONS, GET, HEAD, PUT, DELETE, MKCOL, COPY, MOVE, PROPFIND, PROPPATCH, LOCK, UNLOCK",
            )
            .body(Body::empty())
            .unwrap();
        return response;
    }
    let spaces = match Spaces::open(&settings, user.id.clone(), user.admin) {
        Ok(spaces) => spaces,
        Err(error) => return file_error_response(error),
    };
    let target = match resolve_target(&spaces, &raw_path) {
        Ok(target) => target,
        Err(response) => return response,
    };
    match method.as_str() {
        "PROPFIND" => {
            let depth = req
                .headers()
                .get("depth")
                .and_then(|value| value.to_str().ok())
                .unwrap_or("1")
                .to_string();
            let response = propfind(&state, &user, target, depth);
            audit_result(&user, "dav.propfind", &raw_path, "ok", "");
            response
        }
        "GET" | "HEAD" => {
            let Target::Path { mount_id, rel, .. } = target else {
                return (StatusCode::METHOD_NOT_ALLOWED, "无法直接下载目录。").into_response();
            };
            let mount = match spaces.mount(&mount_id, false) {
                Ok(mount) => mount,
                Err(error) => return file_error_response(error),
            };
            let path = match spaces::existing(&mount.root, &rel) {
                Ok(path) => path,
                Err(error) => return file_error_response(error),
            };
            let meta = match fs::metadata(&path) {
                Ok(meta) if meta.is_file() => meta,
                _ => return (StatusCode::NOT_FOUND, "文件不存在。").into_response(),
            };
            let length = meta.len();
            let range = req.headers().get(header::RANGE).and_then(|value| value.to_str().ok());
            let parsed = parse_range(range, length);
            let (status, start, end) = match parsed {
                RangeResult::None => (StatusCode::OK, 0, length.saturating_sub(1)),
                RangeResult::Partial(start, end) => (StatusCode::PARTIAL_CONTENT, start, end),
                RangeResult::Invalid => {
                    let mut response = (StatusCode::RANGE_NOT_SATISFIABLE, "").into_response();
                    response
                        .headers_mut()
                        .insert(header::CONTENT_RANGE, format!("bytes */{length}").parse().unwrap());
                    return response;
                }
            };
            let mut response_headers = HeaderMap::new();
            response_headers.insert(header::CONTENT_TYPE, content_type(&path).parse().unwrap());
            response_headers.insert(header::ACCEPT_RANGES, "bytes".parse().unwrap());
            response_headers.insert(header::CONTENT_LENGTH, (end + 1 - start).to_string().parse().unwrap());
            if status == StatusCode::PARTIAL_CONTENT {
                response_headers.insert(
                    header::CONTENT_RANGE,
                    format!("bytes {start}-{end}/{length}").parse().unwrap(),
                );
            }
            audit_result(&user, "dav.get", &raw_path, "ok", "");
            if method == Method::HEAD || length == 0 {
                let mut response = Response::builder().status(status).body(Body::empty()).unwrap();
                *response.headers_mut() = response_headers;
                return response;
            }
            let mut file = match tokio::fs::File::open(&path).await {
                Ok(file) => file,
                Err(error) => return file_error_response(error.into()),
            };
            if start > 0 {
                if let Err(error) = file.seek(std::io::SeekFrom::Start(start)).await {
                    return file_error_response(error.into());
                }
            }
            let limited = file.take(end + 1 - start);
            let stream = ReaderStream::new(limited);
            let mut response = Response::builder()
                .status(status)
                .body(Body::from_stream(stream))
                .unwrap();
            *response.headers_mut() = response_headers;
            response
        }
        "PUT" => {
            let Target::Path { mount_id, rel, .. } = target else {
                return (StatusCode::METHOD_NOT_ALLOWED, "不能写入根目录。").into_response();
            };
            let mount = match spaces.mount(&mount_id, true) {
                Ok(mount) => mount,
                Err(error) => {
                    audit_result(&user, "dav.put", &raw_path, "denied", &error.message());
                    return file_error_response(error);
                }
            };
            let (parent_rel, name) = match rel.rsplit_once('/') {
                Some((parent, name)) => (parent, name),
                None => ("", rel.as_str()),
            };
            if let Err(error) = spaces::segment(name) {
                return file_error_response(error);
            }
            let parent = match spaces::existing(&mount.root, parent_rel) {
                Ok(path) => path,
                Err(error) => return file_error_response(error),
            };
            if !parent.is_dir() {
                return (StatusCode::CONFLICT, "上级目录不存在。").into_response();
            }
            let destination = parent.join(name);
            let temporary = parent.join(format!(".Unispace-dav-{}.part", uuid::Uuid::new_v4()));
            let mut body = req.into_body().into_data_stream();
            let mut file = match tokio::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temporary)
                .await
            {
                Ok(file) => file,
                Err(error) => return file_error_response(error.into()),
            };
            let mut written: u64 = 0;
            const MAX_UPLOAD: u64 = 200 * 1024 * 1024 * 1024;
            while let Some(chunk) = body.next().await {
                let Ok(bytes) = chunk else {
                    let _ = tokio::fs::remove_file(&temporary).await;
                    return (StatusCode::BAD_REQUEST, "上传中断。").into_response();
                };
                written += bytes.len() as u64;
                if written > MAX_UPLOAD {
                    let _ = tokio::fs::remove_file(&temporary).await;
                    return (StatusCode::PAYLOAD_TOO_LARGE, "文件超出单文件上限。").into_response();
                }
                if let Err(error) = file.write_all(&bytes).await {
                    let _ = tokio::fs::remove_file(&temporary).await;
                    return file_error_response(error.into());
                }
            }
            let _ = file.flush().await;
            let _ = file.sync_all().await;
            drop(file);
            if destination.exists() {
                if let Ok(meta) = fs::metadata(&destination) {
                    if meta.is_dir() {
                        let _ = tokio::fs::remove_file(&temporary).await;
                        return (StatusCode::CONFLICT, "目标位置已经是文件夹。").into_response();
                    }
                }
                if let Err(error) = tokio::fs::remove_file(&destination).await {
                    let _ = tokio::fs::remove_file(&temporary).await;
                    return file_error_response(error.into());
                }
            }
            if let Err(error) = tokio::fs::rename(&temporary, &destination).await {
                let _ = tokio::fs::remove_file(&temporary).await;
                return file_error_response(error.into());
            }
            audit_result(&user, "dav.put", &raw_path, "ok", &format!("{written} bytes"));
            StatusCode::CREATED.into_response()
        }
        "DELETE" => {
            let Target::Path { mount_id, rel, .. } = target else {
                return (StatusCode::FORBIDDEN, "不能删除根目录。").into_response();
            };
            match spaces.trash_path(&mount_id, &rel) {
                Ok(_) => {
                    audit_result(&user, "dav.delete", &raw_path, "ok", "");
                    StatusCode::NO_CONTENT.into_response()
                }
                Err(error) => {
                    audit_result(&user, "dav.delete", &raw_path, "denied", &error.message());
                    file_error_response(error)
                }
            }
        }
        "MKCOL" => {
            let Target::Path { mount_id, rel, .. } = target else {
                return (StatusCode::METHOD_NOT_ALLOWED, "不能在此创建目录。").into_response();
            };
            let (parent_rel, name) = match rel.rsplit_once('/') {
                Some((parent, name)) => (parent, name),
                None => ("", rel.as_str()),
            };
            match spaces.mkdir_path(&mount_id, parent_rel, name) {
                Ok(_) => {
                    audit_result(&user, "dav.mkcol", &raw_path, "ok", "");
                    StatusCode::CREATED.into_response()
                }
                Err(error) => file_error_response(error),
            }
        }
        "MOVE" | "COPY" => {
            let mut response = (StatusCode::INTERNAL_SERVER_ERROR, "无法完成复制或移动。").into_response();
            if let Target::Path { mount_id, rel, .. } = &target {
                let Some(destination_header) = req
                    .headers()
                    .get("destination")
                    .and_then(|value| value.to_str().ok())
                else {
                    return (StatusCode::BAD_REQUEST, "缺少 Destination 头。").into_response();
                };
                let dest_path = destination_header
                    .find("/dav")
                    .map(|index| &destination_header[index..])
                    .unwrap_or(destination_header);
                let destination = match resolve_target(&spaces, dest_path) {
                    Ok(target) => target,
                    Err(response) => return response,
                };
                let Target::Path {
                    mount_id: dest_mount,
                    rel: dest_rel,
                    ..
                } = destination
                else {
                    return (StatusCode::FORBIDDEN, "目标路径无效。").into_response();
                };
                let overwrite = req
                    .headers()
                    .get("overwrite")
                    .and_then(|value| value.to_str().ok())
                    .map(|value| !value.eq_ignore_ascii_case("F"))
                    .unwrap_or(true);
                let source_mount = match spaces.mount(mount_id, method.as_str() == "MOVE") {
                    Ok(mount) => mount,
                    Err(error) => return file_error_response(error),
                };
                let dest_mount_info = match spaces.mount(&dest_mount, true) {
                    Ok(mount) => mount,
                    Err(error) => return file_error_response(error),
                };
                let source_path = match spaces::existing(&source_mount.root, rel) {
                    Ok(path) => path,
                    Err(error) => return file_error_response(error),
                };
                let (parent_rel, dest_name) = match dest_rel.rsplit_once('/') {
                    Some((parent, name)) => (parent, name),
                    None => ("", dest_rel.as_str()),
                };
                if let Err(error) = spaces::segment(dest_name) {
                    return file_error_response(error);
                }
                let dest_parent = match spaces::existing(&dest_mount_info.root, parent_rel) {
                    Ok(path) => path,
                    Err(error) => return file_error_response(error),
                };
                if !dest_parent.is_dir() {
                    return (StatusCode::CONFLICT, "目标上级目录不存在。").into_response();
                }
                let destination_path = dest_parent.join(dest_name);
                if destination_path == source_path {
                    return (StatusCode::FORBIDDEN, "源路径与目标路径相同。").into_response();
                }
                if destination_path.exists() {
                    if !overwrite {
                        return (StatusCode::PRECONDITION_FAILED, "目标已存在。").into_response();
                    }
                    if dest_mount == *mount_id {
                        let _ = spaces.trash_path(&dest_mount, &dest_rel);
                    } else {
                        let _ = spaces.trash_path(&dest_mount, &dest_rel);
                    }
                }
                let operation: Result<(), FileError> = if method.as_str() == "MOVE" {
                    if *mount_id == dest_mount {
                        fs::rename(&source_path, &destination_path).map_err(FileError::from)
                    } else {
                        let result = copy_recursive(&source_path, &destination_path);
                        if result.is_ok() {
                            let removed = fs::remove_file(&source_path)
                                .or_else(|_| fs::remove_dir_all(&source_path));
                            removed.map_err(FileError::from)
                        } else {
                            result
                        }
                    }
                } else {
                    copy_recursive(&source_path, &destination_path)
                };
                match operation {
                    Ok(()) => {
                        audit_result(
                            &user,
                            if method.as_str() == "MOVE" { "dav.move" } else { "dav.copy" },
                            &raw_path,
                            "ok",
                            &dest_rel,
                        );
                        response = StatusCode::CREATED.into_response();
                    }
                    Err(error) => response = file_error_response(error.into()),
                }
            }
            response
        }
        "LOCK" => {
            let token = format!("urn:uuid:{}", uuid::Uuid::new_v4());
            let body = format!(
                "<?xml version=\"1.0\" encoding=\"utf-8\"?><d:prop xmlns:d=\"DAV:\"><d:lockdiscovery><d:activelock><d:locktype><d:write/></d:locktype><d:lockscope><d:exclusive/></d:lockscope><d:locktoken><d:href>{token}</d:href></d:locktoken><d:lockroot><d:href>{}</d:href></d:lockroot></d:activelock></d:lockdiscovery></d:prop>",
                xml_escape(&raw_path)
            );
            Response::builder()
                .status(StatusCode::OK)
                .header("Lock-Token", format!("<{token}>"))
                .header(header::CONTENT_TYPE, "application/xml; charset=utf-8")
                .body(Body::from(body))
                .unwrap()
        }
        "UNLOCK" => StatusCode::NO_CONTENT.into_response(),
        "PROPPATCH" => multistatus(Vec::new()),
        _ => (StatusCode::METHOD_NOT_ALLOWED, "不支持的请求方法。").into_response(),
    }
}

enum RangeResult {
    None,
    Partial(u64, u64),
    Invalid,
}

fn parse_range(header: Option<&str>, length: u64) -> RangeResult {
    let Some(header) = header else {
        return RangeResult::None;
    };
    let Some(spec) = header.strip_prefix("bytes=") else {
        return RangeResult::Invalid;
    };
    if length == 0 {
        return RangeResult::Invalid;
    }
    let Some((start, end)) = spec.split_once('-') else {
        return RangeResult::Invalid;
    };
    let result = if start.is_empty() {
        let Ok(suffix) = end.parse::<u64>() else {
            return RangeResult::Invalid;
        };
        if suffix == 0 {
            return RangeResult::Invalid;
        }
        (length.saturating_sub(suffix), length - 1)
    } else {
        let Ok(start) = start.parse::<u64>() else {
            return RangeResult::Invalid;
        };
        if start >= length {
            return RangeResult::Invalid;
        }
        let end = if end.is_empty() {
            length - 1
        } else {
            let Ok(end) = end.parse::<u64>() else {
                return RangeResult::Invalid;
            };
            end.min(length - 1)
        };
        if end < start {
            return RangeResult::Invalid;
        }
        (start, end)
    };
    RangeResult::Partial(result.0, result.1)
}

fn copy_recursive(source: &Path, destination: &Path) -> Result<(), FileError> {
    let meta = fs::metadata(source)?;
    if meta.is_dir() {
        fs::create_dir(destination)?;
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            copy_recursive(&entry.path(), &destination.join(entry.file_name()))?;
        }
        Ok(())
    } else {
        fs::copy(source, destination)?;
        Ok(())
    }
}

pub fn system_info(settings: &crate::store::Settings, port: u16, name: &str) -> Value {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    let mut entries: Vec<Value> = disks
        .list()
        .iter()
        .filter(|disk| disk.total_space() > 0)
        .map(|disk| {
            json!({
                "path": disk.mount_point().to_string_lossy(),
                "total": disk.total_space(),
                "free": disk.available_space()
            })
        })
        .collect();
    entries.sort_by_key(|entry| {
        let path = entry["path"].as_str().unwrap_or_default();
        let root = settings.root.to_string_lossy();
        !root.starts_with(path.trim_end_matches(['\\', '/']))
    });
    let config = config(settings);
    let host = crate::service::lan_addresses()
        .into_iter()
        .find(|address| address.listening)
        .map(|address| address.ip.to_string())
        .unwrap_or_else(|| "127.0.0.1".to_string());
    json!({
        "serverId": settings.server_id,
        "name": name,
        "version": env!("CARGO_PKG_VERSION"),
        "port": port,
        "davPort": port + 1,
        "httpsPort": port + 2,
        "httpsDavPort": port + 3,
        "davEnabled": config.dav_enabled,
        "smbEnabled": config.smb_enabled,
        "httpsEnabled": config.https_enabled,
        "httpsFingerprint": if config.https_enabled { certificate_fingerprint(settings) } else { None },
        "httpsUrl": format!("https://{host}:{}/api/v1/", port + 2),
        "host": host,
        "disks": entries
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use argon2::{
        password_hash::{PasswordHasher, SaltString},
        Algorithm, Argon2, Params, Version,
    };
    use rand_core::OsRng;
    use std::io::{Read, Write};
    use std::net::TcpStream;

    fn request(port: u16, method: &str, path: &str, auth: &str, body: Option<&str>) -> (u16, String) {
        let body = body.unwrap_or_default();
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let text = format!(
            "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Basic {auth}\r\nDepth: 1\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(text.as_bytes()).unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        let status = response
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|code| code.parse().ok())
            .unwrap_or(0);
        let body = response
            .split_once("\r\n\r\n")
            .map(|(_, body)| body.to_string())
            .unwrap_or_default();
        (status, body)
    }

    #[test]
    fn webdav_serves_lists_writes_and_deletes_with_basic_auth() {
        let base = std::env::temp_dir().join(format!("Unispace-dav-{}", uuid::Uuid::new_v4()));
        let root = base.join("data");
        std::fs::create_dir_all(root.join(".Unispace")).unwrap();
        std::fs::create_dir_all(root.join("shared")).unwrap();
        std::fs::write(root.join("shared/hello.txt"), "hello dav").unwrap();
        let root = root.canonicalize().unwrap();
        let settings = crate::store::Settings {
            root: root.clone(),
            name: "Test PC".into(),
            username: "owner".into(),
            shared: None,
            autostart: false,
            server_id: uuid::Uuid::new_v4().to_string(),
        };
        let hash = Argon2::new(
            Algorithm::Argon2id,
            Version::V0x13,
            Params::new(64 * 1024, 3, 4, None).unwrap(),
        )
        .hash_password(b"password123", &SaltString::generate(&mut OsRng))
        .unwrap()
        .to_string();
        let db = Connection::open(root.join(".Unispace/db.sqlite")).unwrap();
        db.execute_batch(
            "CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, display_name TEXT, password_hash TEXT, role TEXT, quota_bytes INTEGER DEFAULT -1, used_bytes INTEGER DEFAULT 0, status TEXT, created_at INTEGER, updated_at INTEGER);
             INSERT INTO users VALUES ('00000000-0000-0000-0000-000000000001','owner','Owner','HASH','admin',-1,0,'active',1,1);",
        )
        .unwrap();
        assert!(crate::members::verify_password("password123", &hash));
        db.execute("UPDATE users SET password_hash=?1 WHERE username='owner'", [&hash])
            .unwrap();
        drop(db);
        let pairing = Pairing::new(settings.clone());
        let body = base64::engine::general_purpose::STANDARD.encode("owner:password123");
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();
        let (stop_tx, stop_rx) = tokio::sync::oneshot::channel::<()>();
        let server = std::thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            runtime.block_on(async {
                let listener = tokio::net::TcpListener::from_std(listener).unwrap();
                axum::serve(
                    listener,
                    router(pairing).into_make_service_with_connect_info::<SocketAddr>(),
                )
                .with_graceful_shutdown(async {
                    let _ = stop_rx.await;
                })
                .await
                .unwrap();
            });
        });

        let (status, list) = request(port, "PROPFIND", "/dav/", &body, None);
        assert_eq!(status, 207, "body={list}");
        assert!(list.contains("/dav/shared/"));

        let (status, content) = request(port, "GET", "/dav/shared/hello.txt", &body, None);
        assert_eq!(status, 200);
        assert_eq!(content, "hello dav");

        let (status, _) = request(port, "PUT", "/dav/me/note.txt", &body, Some("new note"));
        assert_eq!(status, 201);
        let personal = root.join("users/00000000-0000-0000-0000-000000000001/note.txt");
        assert_eq!(std::fs::read_to_string(&personal).unwrap(), "new note");

        let (status, listed) = request(port, "PROPFIND", "/dav/me/", &body, None);
        assert_eq!(status, 207);
        assert!(listed.contains("note.txt"));

        let (status, _) = request(port, "DELETE", "/dav/me/note.txt", &body, None);
        assert_eq!(status, 204);
        assert!(!personal.exists());

        let (status, _) = request(port, "GET", "/dav/shared/hello.txt", "invalid", None);
        assert_eq!(status, 401);

        let _ = stop_tx.send(());
        server.join().unwrap();
        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn https_certificate_is_stable_and_acceptor_initializes() {
        let base = std::env::temp_dir().join(format!("Unispace-tls-{}", uuid::Uuid::new_v4()));
        let root = base.join("data");
        std::fs::create_dir_all(root.join(".Unispace")).unwrap();
        drop(Connection::open(root.join(".Unispace/db.sqlite")).unwrap());
        let settings = crate::store::Settings {
            root: root.canonicalize().unwrap(),
            name: "Test PC".into(),
            username: "owner".into(),
            shared: None,
            autostart: false,
            server_id: uuid::Uuid::new_v4().to_string(),
        };
        let first = certificate_fingerprint(&settings).unwrap();
        assert_eq!(first.len(), 95);
        assert_eq!(Some(first), certificate_fingerprint(&settings));
        assert!(tls_acceptor(&settings).is_ok());
        set_https_enabled(&settings, true).unwrap();
        assert!(https_enabled(&settings));
        let info = connection_info(&settings, 8787);
        assert_eq!(info["httpsEnabled"], true);
        assert!(info["httpsUrl"].as_str().unwrap().ends_with(":8789/api/v1/"));
        assert!(info["httpsDavUrl"].as_str().unwrap().ends_with(":8790/dav/"));
        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn smb_messages_are_user_friendly() {
        assert!(friendly_smb_error("发生系统错误 5。\r\n拒绝访问。").contains("管理员权限"));
        assert!(friendly_smb_error("Access is denied.").contains("管理员权限"));
        assert!(friendly_smb_error("发生系统错误 2114。\r\n没有启动服务器服务。").contains("配置失败"));
        assert!(friendly_smb_error("The share name already exists.").contains("同名"));
        assert!(!friendly_smb_error("net share Unispace /delete").contains("sharename"));
        assert!(friendly_smb_error("发生系统错误 67。\r\n找不到网络名称。").contains("共享路径无效"));
        assert!(friendly_smb_error("发生系统错误 67。\r\n找不到网络名称。").contains("找不到网络名称"));
        assert!(friendly_smb_error("System error 67 has occurred.").contains("共享路径无效"));
        assert_eq!(share_path_for_net(std::path::Path::new(r"\\?\C:\Users\me")), r"C:\Users\me");
        assert_eq!(share_path_for_net(std::path::Path::new(r"\\?\UNC\server\share")), r"\\server\share");
        assert_eq!(share_path_for_net(std::path::Path::new("D:/data")), "D:/data");
        assert!(is_missing_share_error("发生系统错误 2。\r\n系统找不到指定的文件。"));
        assert!(is_missing_share_error("The name specified is not recognized."));
        assert!(!is_missing_share_error("拒绝访问。"));
    }
}

pub fn connection_info(settings: &crate::store::Settings, port: u16) -> Value {
    let addresses = crate::service::lan_addresses();
    let host = addresses
        .iter()
        .find(|address| address.listening)
        .map(|address| address.ip.to_string())
        .unwrap_or_else(|| "127.0.0.1".to_string());
    let config = config(settings);
    let fingerprint = if config.https_enabled { certificate_fingerprint(settings) } else { None };
    json!({
        "davEnabled": config.dav_enabled,
        "smbEnabled": config.smb_enabled,
        "smbMessage": config.smb_message,
        "smbSupported": smb_supported(),
        "httpsEnabled": config.https_enabled,
        "httpsFingerprint": fingerprint,
        "httpsUrl": format!("https://{host}:{}/api/v1/", port + 2),
        "httpsDavUrl": format!("https://{host}:{}/dav/", port + 3),
        "davUrl": format!("http://{host}:{}/dav/", port + 1),
        "smbUrl": format!("\\\\{host}\\Unispace"),
        "addresses": addresses.into_iter().map(|a| json!({"name":a.name,"ip":a.ip.to_string(),"listening":a.listening})).collect::<Vec<_>>()
    })
}
