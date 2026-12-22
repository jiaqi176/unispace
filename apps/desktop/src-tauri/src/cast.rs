use axum::{
    extract::{ConnectInfo, Path, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json, Router,
};
use rusqlite::{Connection, OpenFlags};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    net::{Ipv4Addr, SocketAddr, UdpSocket},
    path::PathBuf,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;
use uuid::Uuid;

use crate::{
    pairing::Pairing,
    protocol::{content_type, file_error_response},
    spaces::{self, FileError, Spaces},
    store::Settings,
};

const TOKEN_TTL: Duration = Duration::from_secs(6 * 60 * 60);

#[derive(Clone)]
struct CastTarget {
    owner: Option<(String, String)>,
    receiver: Option<Ipv4Addr>,
    mount_id: String,
    rel: String,
    expires_at: Instant,
}

fn store() -> &'static Mutex<HashMap<String, CastTarget>> {
    static STORE: OnceLock<Mutex<HashMap<String, CastTarget>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn resolve_admin(settings: &Settings) -> Result<(String, PathBuf), String> {
    let db = Connection::open_with_flags(
        settings.root.join(".Unispace/db.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .map_err(|_| "无法读取主机账号。".to_string())?;
    let user_id: String = db
        .query_row(
            "SELECT id FROM users WHERE role='admin' AND status='active' AND username=?1",
            [&settings.username],
            |row| row.get::<_, String>(0),
        )
        .map_err(|_| "无法读取主机账号。".to_string())?;
    Ok((user_id, settings.root.clone()))
}

pub fn mint(pairing: &Pairing, port: u16, mount_id: &str, path: &str) -> Result<(String, String), String> {
    let settings = pairing.settings.clone();
    let (user_id, _root) = resolve_admin(&settings)?;
    let spaces = Spaces::open(&settings, user_id, true).map_err(|error| error.message())?;
    let mount = spaces.mount(mount_id, false).map_err(|error| error.message())?;
    let absolute = spaces::existing(&mount.root, path).map_err(|error| error.message())?;
    let meta = fs::metadata(&absolute).map_err(|_| "文件不存在。".to_string())?;
    if !meta.is_file() {
        return Err("只能投放文件。".to_string());
    }
    // 部分电视（如海信 VIDAA）按 URL 文件扩展名识别媒体类型，缺扩展名时
    // 渲染端 MediaItem 类型为空、setUri 直接抛异常；因此链接要带上真实扩展名，
    // 同时记录 MIME 写进 DIDL 元数据，双保险。
    let mime = crate::protocol::content_type(&absolute).to_string();
    let suffix = absolute
        .extension()
        .and_then(|ext| ext.to_str())
        .filter(|ext| !ext.is_empty())
        .map(|ext| format!(".{ext}"))
        .unwrap_or_default();
    let mut now = store().lock().unwrap();
    now.retain(|_, target| target.expires_at > Instant::now());
    let token = Uuid::new_v4().simple().to_string();
    now.insert(
        token.clone(),
        CastTarget {
            owner: None,
            receiver: None,
            mount_id: mount.id.clone(),
            rel: path.to_owned(),
            expires_at: Instant::now() + TOKEN_TTL,
        },
    );
    drop(now);
    let host = crate::service::lan_addresses()
        .iter()
        .find(|address| address.listening)
        .map(|address| address.ip.to_string())
        .unwrap_or_else(|| "127.0.0.1".to_string());
    Ok((format!("http://{host}:{}/cast/{token}{suffix}", port), mime))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MobileMedia {
    mount_id: String,
    path: String,
    receiver: Ipv4Addr,
}

pub fn mobile_routes(port: u16) -> Router<Pairing> {
    Router::new().route("/cast/media", axum::routing::post(
        move |State(pairing): State<Pairing>, headers: HeaderMap, Json(media): Json<MobileMedia>| async move {
            use crate::pairing::{error, ApiError};
            let unavailable = || error(StatusCode::BAD_REQUEST, "CAST_UNAVAILABLE", "无法为这台电视准备媒体链接。" );
            tokio::task::spawn_blocking(move || -> Result<Json<Value>, ApiError> {
                let (user, admin, device, _) = pairing.device_access(&headers)?;
                let spaces = Spaces::open(&pairing.settings, user.clone(), admin)?;
                let mount = spaces.mount(&media.mount_id, false)?;
                let absolute = spaces::existing(&mount.root, &media.path)?;
                let mime = content_type(&absolute);
                if !absolute.is_file() || !(mime.starts_with("image/") || mime.starts_with("video/")) {
                    return Err(error(StatusCode::BAD_REQUEST, "CAST_FORMAT", "此文件格式无法投屏。"));
                }
                if !media.receiver.is_private() && !media.receiver.is_link_local() { return Err(unavailable()); }
                let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).map_err(|_| unavailable())?;
                socket.connect((media.receiver, 1900)).map_err(|_| unavailable())?;
                let host = socket.local_addr().map_err(|_| unavailable())?.ip();
                if !crate::service::lan_addresses().iter().any(|address| address.listening && host == std::net::IpAddr::V4(address.ip)) {
                    return Err(unavailable());
                }
                let token = Uuid::new_v4().simple().to_string();
                let mut targets = store().lock().unwrap();
                targets.retain(|_, target| target.expires_at > Instant::now());
                if targets.len() >= 256 { return Err(unavailable()); }
                targets.insert(token.clone(), CastTarget {
                    owner: Some((user, device)), receiver: Some(media.receiver),
                    mount_id: mount.id, rel: media.path, expires_at: Instant::now() + TOKEN_TTL,
                });
                Ok(Json(json!({"url":format!("http://{host}:{port}/cast/{token}"),"mime":mime,"id":token})))
            }).await.map_err(|_| unavailable())?
        },
    )).route("/cast/release", axum::routing::post(|State(pairing): State<Pairing>, headers: HeaderMap, Json(body): Json<Revoke>| async move {
        let (user, _, device, _) = pairing.device_access(&headers)?;
        let mut targets = store().lock().unwrap();
        if targets.get(&body.id).and_then(|target| target.owner.as_ref()) == Some(&(user, device)) {
            targets.remove(&body.id);
        }
        Ok::<_, crate::pairing::ApiError>(Json(json!({})))
    }))
}

#[derive(Deserialize)]
struct Revoke { id: String }

fn target(token: &str) -> Option<CastTarget> {
    let now = Instant::now();
    let mut store = store().lock().unwrap();
    store.retain(|_, target| target.expires_at > now);
    store.get(token).cloned()
}

fn lookup_mount(settings: &Settings, user_id: &str, mount_id: &str) -> Option<spaces::Mount> {
    let spaces = Spaces::open(settings, user_id.to_string(), true).ok()?;
    spaces.mount(mount_id, false).ok()
}

async fn serve_cast(State(state): State<crate::protocol::DavState>, ConnectInfo(peer): ConnectInfo<SocketAddr>, Path(token): Path<String>, headers: HeaderMap) -> Response {
    // 链接可能带媒体扩展名（电视按扩展名识别类型），token 是纯十六进制，剥掉后缀即可。
    let token = token.split('.').next().unwrap_or(token.as_str());
    let Some(target) = target(token) else {
        return (StatusCode::NOT_FOUND, "链接已失效，请在电脑上重新投放。").into_response();
    };
    let settings = state.pairing.settings.clone();
    if target.receiver.is_some_and(|ip| peer.ip() != std::net::IpAddr::V4(ip)) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let mount = if let Some((user, device)) = &target.owner {
        (|| {
            let db = Connection::open_with_flags(settings.root.join(".Unispace/db.sqlite"), OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
            let admin: bool = db.query_row(
                "SELECT u.role='admin' FROM users u JOIN devices d ON d.user_id=u.id WHERE u.id=?1 AND d.id=?2 AND d.revoked_at IS NULL AND u.status='active'",
                [user, device], |row| row.get(0),
            ).ok()?;
            Spaces::open(&settings, user.clone(), admin).ok()?.mount(&target.mount_id, false).ok()
        })()
    } else {
        resolve_admin(&settings).ok().and_then(|(user_id, _)| lookup_mount(&settings, &user_id, &target.mount_id))
    };
    let Some(mount) = mount else {
        return (StatusCode::NOT_FOUND, "文件所在空间不可用。").into_response();
    };
    let absolute = match spaces::existing(&mount.root, &target.rel) {
        Ok(path) => path,
        Err(error) => return file_error_response(error),
    };
    let meta = match fs::metadata(&absolute) {
        Ok(meta) if meta.is_file() => meta,
        _ => return (StatusCode::NOT_FOUND, "文件不存在。").into_response(),
    };
    let length = meta.len();
    let range = headers.get(header::RANGE).and_then(|value| value.to_str().ok());
    let (status, start, end) = match parse_range(range, length) {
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
    response_headers.insert(header::CONTENT_TYPE, content_type(&absolute).parse().unwrap());
    response_headers.insert(header::ACCEPT_RANGES, "bytes".parse().unwrap());
    response_headers.insert(header::CONTENT_LENGTH, (if length == 0 { 0 } else { end + 1 - start }).to_string().parse().unwrap());
    if status == StatusCode::PARTIAL_CONTENT {
        response_headers.insert(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{length}").parse().unwrap(),
        );
    }
    if length == 0 {
        let mut response = Response::builder().status(status).body(axum::body::Body::empty()).unwrap();
        *response.headers_mut() = response_headers;
        return response;
    }
    let mut file = match tokio::fs::File::open(&absolute).await {
        Ok(file) => file,
        Err(error) => return file_error_response(FileError::from(error)),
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
        .body(axum::body::Body::from_stream(stream))
        .unwrap();
    *response.headers_mut() = response_headers;
    response
}



enum RangeResult {
    None,
    Partial(u64, u64),
    Invalid,
}

pub fn router(state: crate::protocol::DavState) -> Router {
    Router::new()
        .route("/{token}", axum::routing::get(serve_cast))
        .with_state(state)
}

fn parse_range(range: Option<&str>, length: u64) -> RangeResult {
    let Some(range) = range else {
        return RangeResult::None;
    };
    let Some(value) = range.strip_prefix("bytes=") else {
        return RangeResult::Invalid;
    };
    let (start_raw, end_raw) = match value.split_once('-') {
        Some(pair) => pair,
        None => return RangeResult::Invalid,
    };
    if start_raw.is_empty() && end_raw.is_empty() {
        return RangeResult::Invalid;
    }
    if start_raw.is_empty() {
        let Ok(suffix) = end_raw.parse::<u64>() else {
            return RangeResult::Invalid;
        };
        if suffix == 0 || suffix > length {
            return RangeResult::Invalid;
        }
        return RangeResult::Partial(length - suffix, length - 1);
    }
    let Ok(start) = start_raw.parse::<u64>() else {
        return RangeResult::Invalid;
    };
    if start >= length {
        return RangeResult::Invalid;
    }
    let end = if end_raw.is_empty() {
        length - 1
    } else {
        match end_raw.parse::<u64>() {
            Ok(end) if end >= start => end.min(length - 1),
            _ => return RangeResult::Invalid,
        }
    };
    RangeResult::Partial(start, end)
}
