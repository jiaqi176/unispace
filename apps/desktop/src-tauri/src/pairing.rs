use axum::{
    extract::{ConnectInfo, Path, State},
    http::{header, HeaderMap, StatusCode},
    routing::{get, patch, post, put},
    Json, Router,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand_core::{OsRng, RngCore};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use subtle::ConstantTimeEq;
use uuid::Uuid;

pub(crate) type ApiError = (StatusCode, Json<Value>);
pub(crate) type Reply = Result<Json<Value>, ApiError>;
const ONLINE_WINDOW: Duration = Duration::from_secs(20);
const APPROVAL_WINDOW: Duration = Duration::from_secs(15);

#[derive(Clone)]
pub struct Pairing {
    pub settings: crate::store::Settings,
    pub name: String,
    inner: Arc<Mutex<Session>>,
}
struct Session {
    code: String,
    code_until: Instant,
    member_codes: HashMap<String, (String, Instant)>,
    requests: HashMap<String, Request>,
    online: HashMap<String, Presence>,
    disconnected: HashSet<String>,
    limits: HashMap<std::net::IpAddr, (Instant, u8)>,
}
struct Presence {
    ip: IpAddr,
    connected_at: i64,
    seen_at: Instant,
}

struct Request {
    ip: std::net::IpAddr,
    name: String,
    until: Instant,
    result: Option<Option<Value>>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub(crate) id: String,
    name: String,
    ip: String,
    seconds: u64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Credentials {
    server_id: String,
    device_name: String,
    platform: String,
    code: Option<String>,
}
pub(crate) fn error(status: StatusCode, code: &str, message: &str) -> ApiError {
    (
        status,
        Json(json!({"error":{"code":code,"message":message}})),
    )
}
fn db_error(_: rusqlite::Error) -> ApiError {
    error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "INTERNAL",
        "无法访问设备数据库。",
    )
}
fn new_code(previous: &str) -> String {
    loop {
        let value = OsRng.next_u32();
        if value >= 4_294_000_000 {
            continue;
        }
        let code = format!("{:06}", value % 1_000_000);
        if code != previous {
            return code;
        }
    }
}
fn token() -> String {
    let mut bytes = [0; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}
pub(crate) fn milliseconds() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
fn refresh(session: &mut Session) {
    session
        .online
        .retain(|_, presence| presence.seen_at.elapsed() < ONLINE_WINDOW);
    session
        .requests
        .retain(|_, request| request.until + Duration::from_secs(30) > Instant::now());
    session
        .member_codes
        .retain(|_, (_, until)| *until > Instant::now());
    if Instant::now() >= session.code_until {
        rotate(session);
    }
}
fn rotate(session: &mut Session) {
    session.code = new_code(&session.code);
    session.code_until = Instant::now() + Duration::from_secs(600);
}
impl Pairing {
    pub fn new(settings: crate::store::Settings) -> Self {
        let name = settings.name.clone();
        Self {
            settings,
            name,
            inner: Arc::new(Mutex::new(Session {
                code: new_code(""),
                code_until: Instant::now() + Duration::from_secs(600),
                member_codes: HashMap::new(),
                requests: HashMap::new(),
                online: HashMap::new(),
                disconnected: HashSet::new(),
                limits: HashMap::new(),
            })),
        }
    }
    fn db(&self) -> rusqlite::Result<Connection> {
        let db = Connection::open_with_flags(
            self.settings.root.join(".unispace/db.sqlite"),
            OpenFlags::SQLITE_OPEN_READ_WRITE,
        )?;
        db.busy_timeout(Duration::from_secs(2))?;
        db.execute_batch("CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, platform TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, last_seen_at INTEGER, revoked_at INTEGER, created_at INTEGER NOT NULL);")?;
        Ok(db)
    }
    fn issue(&self, name: &str) -> rusqlite::Result<Value> {
        self.issue_for(name, None)
    }
    fn issue_for(&self, name: &str, member: Option<&str>) -> rusqlite::Result<Value> {
        let db = self.db()?;
        let (user_id, username): (String, String) = match member {
            Some(id) => db.query_row(
                "SELECT id, username FROM users WHERE id=?1 AND status='active'",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?,
            None => db.query_row(
                "SELECT id, username FROM users WHERE role='admin' AND status='active' LIMIT 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?,
        };
        let secret = token();
        let digest = format!("{:x}", Sha256::digest(secret.as_bytes()));
        db.execute("INSERT INTO devices (id,user_id,name,platform,token_hash,last_seen_at,created_at) VALUES (?1,?2,?3,'android',?4,?5,?5)", params![Uuid::new_v4().to_string(), user_id, name, digest, milliseconds()])?;
        Ok(json!({"token":secret,"userId":user_id,"username":username}))
    }
    pub fn code(&self) -> String {
        let mut session = self.inner.lock().unwrap();
        refresh(&mut session);
        session.code.clone()
    }
    pub fn member_code(&self, user_id: &str) -> Result<String, String> {
        let db = self.db().map_err(|_| "无法读取家庭成员。".to_string())?;
        let valid: bool = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM users WHERE id=?1 AND role='member' AND status='active')",
                [user_id],
                |row| row.get(0),
            )
            .map_err(|_| "无法读取家庭成员。".to_string())?;
        if !valid {
            return Err("找不到可配对的家庭成员账号。".into());
        }
        let mut session = self.inner.lock().unwrap();
        refresh(&mut session);
        if let Some((code, until)) = session.member_codes.get(user_id) {
            if *until > Instant::now() {
                return Ok(code.clone());
            }
        }
        let mut code = new_code(&session.code);
        while session
            .member_codes
            .values()
            .any(|(existing, _)| *existing == code)
        {
            code = new_code(&code);
        }
        session
            .member_codes
            .insert(user_id.to_owned(), (code.clone(), Instant::now() + Duration::from_secs(600)));
        Ok(code)
    }
    pub fn pending(&self) -> Vec<Pending> {
        let mut session = self.inner.lock().unwrap();
        refresh(&mut session);
        session
            .requests
            .iter()
            .filter(|(_, r)| r.result.is_none() && r.until > Instant::now())
            .map(|(id, r)| Pending {
                id: id.clone(),
                name: r.name.clone(),
                ip: r.ip.to_string(),
                seconds: r.until.saturating_duration_since(Instant::now()).as_secs() + 1,
            })
            .collect()
    }
    pub fn decide(&self, id: &str, allow: bool) -> Result<(), String> {
        let mut session = self.inner.lock().unwrap();
        let request = session
            .requests
            .get_mut(id)
            .filter(|r| r.result.is_none() && r.until > Instant::now())
            .ok_or("授权请求已过期。")?;
        request.result = Some(if allow {
            Some(
                self.issue(&request.name)
                    .map_err(|_| "无法保存设备信任。")?,
            )
        } else {
            None
        });
        if allow {
            rotate(&mut session);
        }
        Ok(())
    }
    pub fn online_count(&self) -> u32 {
        let mut session = self.inner.lock().unwrap();
        refresh(&mut session);
        session.online.len() as u32
    }

    pub fn clear_presence(&self) {
        self.inner.lock().unwrap().online.clear();
    }

    pub fn devices(&self) -> rusqlite::Result<Vec<Value>> {
        let mut session = self.inner.lock().unwrap();
        refresh(&mut session);
        let db = self.db()?;
        let mut stmt = db.prepare("SELECT id,name,platform,last_seen_at FROM devices WHERE revoked_at IS NULL ORDER BY created_at DESC")?;
        let rows = stmt.query_map([], |row| {
            let id: String = row.get(0)?;
            let presence = session.online.get(&id);
            Ok(json!({
                "id":id, "name":row.get::<_,String>(1)?, "platform":row.get::<_,String>(2)?,
                "lastSeen":row.get::<_,Option<i64>>(3)?, "online":presence.is_some(),
                "ip":presence.map(|p|p.ip.to_string()), "connectedAt":presence.map(|p|p.connected_at)
            }))
        })?;
        rows.collect()
    }

    pub fn disconnect(&self, id: &str) -> Result<(), String> {
        let mut session = self.inner.lock().unwrap();
        refresh(&mut session);
        if session.online.remove(id).is_none() {
            return Err("设备已离线。".into());
        }
        session.disconnected.insert(id.to_owned());
        Ok(())
    }

    pub fn revoke(&self, id: &str) -> rusqlite::Result<()> {
        let mut session = self.inner.lock().unwrap();
        self.db()?.execute(
            "UPDATE devices SET revoked_at=?1 WHERE id=?2",
            params![milliseconds(), id],
        )?;
        session.online.remove(id);
        session.disconnected.remove(id);
        Ok(())
    }

    pub fn update_device_name(&self, device_id: &str, name: &str) -> Result<(), String> {
        let name = crate::store::validate_device_name(name)?;
        let db = self.db().map_err(|e| format!("无法访问设备数据库：{e}"))?;
        let changed = db
            .execute(
                "UPDATE devices SET name=?1 WHERE id=?2 AND revoked_at IS NULL",
                params![name, device_id],
            )
            .map_err(|e| format!("无法更新设备名称：{e}"))?;
        if changed == 0 {
            return Err("找不到该设备。".into());
        }
        crate::backup::rename_device(&self.settings, device_id, &name)?;
        Ok(())
    }

    fn touch(&self, headers: &HeaderMap, ip: IpAddr, reconnect: bool) -> Reply {
        let mut session = self.inner.lock().unwrap();
        refresh(&mut session);
        let (db, id, user, username) = authenticate(self, headers)?;
        if session.disconnected.contains(&id) && !reconnect {
            return Err(error(
                StatusCode::CONFLICT,
                "DEVICE_DISCONNECTED",
                "电脑已断开连接，请点按设备重新连接。",
            ));
        }
        db.execute(
            "UPDATE devices SET last_seen_at=?1 WHERE id=?2 AND revoked_at IS NULL",
            params![milliseconds(), id],
        )
        .map_err(db_error)?;
        session.disconnected.remove(&id);
        let presence = session.online.entry(id).or_insert_with(|| Presence {
            ip,
            connected_at: milliseconds(),
            seen_at: Instant::now(),
        });
        presence.ip = ip;
        presence.seen_at = Instant::now();
        Ok(Json(json!({"userId":user,"username":username})))
    }
    pub(crate) fn file_access(&self, headers: &HeaderMap) -> Result<(String, bool), ApiError> {
        self.device_access(headers)
            .map(|(user, admin, _, _)| (user, admin))
    }
    pub(crate) fn device_access(
        &self,
        headers: &HeaderMap,
    ) -> Result<(String, bool, String, String), ApiError> {
        let session = self.inner.lock().unwrap();
        let (db, device, user, _) = authenticate(self, headers)?;
        if session.disconnected.contains(&device) {
            return Err(error(
                StatusCode::CONFLICT,
                "DEVICE_DISCONNECTED",
                "请先重新连接电脑。",
            ));
        }
        let role: String = db
            .query_row("SELECT role FROM users WHERE id=?1", [&user], |row| {
                row.get(0)
            })
            .map_err(db_error)?;
        let name: String = db
            .query_row("SELECT name FROM devices WHERE id=?1", [&device], |row| {
                row.get(0)
            })
            .map_err(db_error)?;
        Ok((user, role == "admin", device, name))
    }
    pub fn routes(self, port: u16) -> Router {
        let info = self.clone();
        let stat_info = self.clone();
        Router::new()
            .route("/system/info", get(move || { let info = info.clone(); async move { Json(crate::protocol::system_info(&info.settings, port, &info.name)) } }))
            .route("/system/stat", get(move || { let info = stat_info.clone(); async move { Json(json!({"cpu":0.0,"mem":0,"upBps":0,"downBps":0,"connCount":0,"serverId":info.settings.server_id})) } }))
            .route("/auth/pair", post(pair))
            .route("/auth/pair/request", post(request))
            .route("/auth/pair/request/{id}", get(poll))
            .route("/auth/me", get(me))
            .route("/auth/reconnect", post(reconnect))
            .route("/auth/device-name", patch(update_device_name))
            .route("/auth/logout", post(logout))
            .route("/users", get(list_users).post(create_user))
            .route("/users/{id}", patch(update_user).delete(delete_user))
            .route("/mounts/{id}/perms", put(set_mount_perms))
            .merge(crate::spaces::routes())
            .merge(crate::transfer::routes())
            .merge(crate::backup::routes())
            .merge(crate::cast::mobile_routes(port))
            .with_state(self)
    }
}
fn admin_guard(pairing: &Pairing, headers: &HeaderMap) -> Result<(), ApiError> {
    let (_, admin, _, _) = pairing.device_access(headers)?;
    if !admin {
        return Err(error(
            StatusCode::FORBIDDEN,
            "FORBIDDEN",
            "仅管理员可管理家庭成员。",
        ));
    }
    Ok(())
}

fn member_error(message: String) -> ApiError {
    error(StatusCode::BAD_REQUEST, "MEMBER_ERROR", &message)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateUserInput {
    username: String,
    name: String,
    password: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateUserInput {
    name: Option<String>,
    password: Option<String>,
    status: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MountPermsInput {
    perms: Vec<PermEntry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PermEntry {
    user_id: String,
    perm: String,
}

async fn list_users(State(pairing): State<Pairing>, headers: HeaderMap) -> Reply {
    admin_guard(&pairing, &headers)?;
    let items = crate::members::list(&pairing.settings).map_err(member_error)?;
    Ok(Json(items))
}

async fn create_user(
    State(pairing): State<Pairing>,
    headers: HeaderMap,
    Json(input): Json<CreateUserInput>,
) -> Reply {
    admin_guard(&pairing, &headers)?;
    let created = crate::members::create(
        &pairing.settings,
        &input.username,
        &input.name,
        &input.password,
    )
    .map_err(member_error)?;
    Ok(Json(created))
}

async fn update_user(
    State(pairing): State<Pairing>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<UpdateUserInput>,
) -> Reply {
    admin_guard(&pairing, &headers)?;
    crate::members::update(
        &pairing.settings,
        &id,
        input.name.as_deref(),
        input.password.as_deref(),
        input.status.as_deref(),
    )
    .map_err(member_error)?;
    Ok(Json(json!({"ok": true})))
}

async fn delete_user(
    State(pairing): State<Pairing>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Reply {
    admin_guard(&pairing, &headers)?;
    crate::members::remove(&pairing.settings, &id).map_err(member_error)?;
    Ok(Json(json!({"ok": true})))
}

async fn set_mount_perms(
    State(pairing): State<Pairing>,
    headers: HeaderMap,
    Path(mount_id): Path<String>,
    Json(input): Json<MountPermsInput>,
) -> Reply {
    admin_guard(&pairing, &headers)?;
    for entry in input.perms {
        crate::members::set_perm(&pairing.settings, &mount_id, &entry.user_id, &entry.perm)
            .map_err(member_error)?;
    }
    Ok(Json(json!({"ok": true})))
}

fn validate(pairing: &Pairing, credentials: &Credentials) -> Result<(), ApiError> {
    if credentials.server_id != pairing.settings.server_id
        || credentials.platform != "android"
        || credentials.device_name.trim().is_empty()
        || credentials.device_name.chars().count() > 64
        || credentials.device_name.chars().any(char::is_control)
    {
        return Err(error(
            StatusCode::BAD_REQUEST,
            "INVALID_DEVICE",
            "设备信息无效。",
        ));
    }
    Ok(())
}
fn apply_limit(session: &mut Session, ip: std::net::IpAddr) -> Result<(), ApiError> {
    session
        .limits
        .retain(|_, (start, _)| start.elapsed() < Duration::from_secs(60));
    if session.limits.len() >= 128 && !session.limits.contains_key(&ip) {
        return Err(error(StatusCode::TOO_MANY_REQUESTS, "BUSY", "请稍后重试。"));
    }
    let (_, count) = session.limits.entry(ip).or_insert((Instant::now(), 0));
    if *count >= 10 {
        return Err(error(
            StatusCode::TOO_MANY_REQUESTS,
            "BUSY",
            "请求过于频繁，请稍后重试。",
        ));
    }
    *count += 1;
    Ok(())
}
async fn pair(
    State(pairing): State<Pairing>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(input): Json<Credentials>,
) -> Reply {
    validate(&pairing, &input)?;
    let mut session = pairing.inner.lock().unwrap();
    apply_limit(&mut session, addr.ip())?;
    refresh(&mut session);
    let code = input.code.as_deref().unwrap_or_default();
    let admin_match = bool::from(session.code.as_bytes().ct_eq(code.as_bytes()));
    let member = if admin_match {
        None
    } else {
        let matched = session
            .member_codes
            .iter()
            .find(|(_, (expected, until))| {
                *until > Instant::now() && bool::from(expected.as_bytes().ct_eq(code.as_bytes()))
            })
            .map(|(user_id, _)| user_id.clone());
        let Some(user_id) = matched else {
            return Err(error(
                StatusCode::UNAUTHORIZED,
                "INVALID_CODE",
                "配对码有误或已过期。",
            ));
        };
        Some(user_id)
    };
    if let Some(user_id) = &member {
        session.member_codes.remove(user_id);
    }
    let result = pairing
        .issue_for(input.device_name.trim(), member.as_deref())
        .map_err(db_error)?;
    if member.is_none() {
        rotate(&mut session);
    }
    Ok(Json(result))
}
async fn request(
    State(pairing): State<Pairing>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(input): Json<Credentials>,
) -> Reply {
    validate(&pairing, &input)?;
    let mut session = pairing.inner.lock().unwrap();
    apply_limit(&mut session, addr.ip())?;
    refresh(&mut session);
    if session.requests.len() >= 32
        || session
            .requests
            .values()
            .any(|r| r.ip == addr.ip() && r.result.is_none() && r.until > Instant::now())
    {
        return Err(error(
            StatusCode::TOO_MANY_REQUESTS,
            "BUSY",
            "已有授权请求，请等候确认或超时。",
        ));
    }
    let id = token();
    session.requests.insert(
        id.clone(),
        Request {
            ip: addr.ip(),
            name: input.device_name,
            until: Instant::now() + APPROVAL_WINDOW,
            result: None,
        },
    );
    Ok(Json(json!({"requestId":id,"expiresInSeconds":APPROVAL_WINDOW.as_secs()})))
}
async fn poll(
    State(pairing): State<Pairing>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Path(id): Path<String>,
) -> Reply {
    let session = pairing.inner.lock().unwrap();
    let response =
        match session.requests.get(&id).filter(|req| {
            req.ip == addr.ip() && req.until + Duration::from_secs(30) > Instant::now()
        }) {
            Some(Request {
                result: Some(Some(value)),
                ..
            }) => {
                let mut response = value.clone();
                response["status"] = json!("approved");
                response
            }
            Some(Request {
                result: None,
                until,
                ..
            }) if *until > Instant::now() => json!({"status":"pending"}),
            Some(Request { result: Some(None), .. }) => json!({"status":"denied","reason":"declined"}),
            Some(_) => json!({"status":"denied","reason":"expired"}),
            None => json!({"status":"denied","reason":"unavailable"}),
        };
    Ok(Json(response))
}
fn authenticate(
    pairing: &Pairing,
    headers: &HeaderMap,
) -> Result<(Connection, String, String, String), ApiError> {
    let secret = headers
        .get(header::AUTHORIZATION)
        .and_then(|header| header.to_str().ok())
        .and_then(|text| text.strip_prefix("Bearer "))
        .filter(|text| text.len() == 43)
        .ok_or_else(|| error(StatusCode::UNAUTHORIZED, "UNAUTHORIZED", "请先配对设备。"))?;
    let db = pairing.db().map_err(db_error)?;
    let entry = db.query_row("SELECT devices.id, users.id, users.username, devices.revoked_at FROM devices JOIN users ON devices.user_id=users.id WHERE devices.token_hash=?1 AND users.status='active'", [format!("{:x}", Sha256::digest(secret.as_bytes()))], |r| Ok((r.get::<_,String>(0)?, r.get::<_,String>(1)?, r.get::<_,String>(2)?, r.get::<_,Option<i64>>(3)?))).optional().map_err(db_error)?;
    match entry {
        Some((id, user, username, None)) => Ok((db, id, user, username)),
        Some(_) => Err((
            StatusCode::UNAUTHORIZED,
            Json(
                json!({"error":{"code":"TOKEN_REVOKED","message":"电脑已撤销此设备的信任。","reason":"revoked"}}),
            ),
        )),
        None => Err(error(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "请重新配对。",
        )),
    }
}
async fn me(
    State(pairing): State<Pairing>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Reply {
    pairing.touch(&headers, addr.ip(), false)
}

async fn reconnect(
    State(pairing): State<Pairing>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Reply {
    pairing.touch(&headers, addr.ip(), true)
}
async fn logout(State(pairing): State<Pairing>, headers: HeaderMap) -> Reply {
    let (_, id, _, _) = authenticate(&pairing, &headers)?;
    pairing.revoke(&id).map_err(db_error)?;
    Ok(Json(json!({"ok":true})))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeviceNameInput {
    name: String,
}
async fn update_device_name(
    State(pairing): State<Pairing>,
    headers: HeaderMap,
    Json(input): Json<DeviceNameInput>,
) -> Reply {
    let (_, _, id, _) = authenticate(&pairing, &headers)?;
    pairing.update_device_name(&id, &input.name).map_err(|message| {
        error(StatusCode::BAD_REQUEST, "INVALID_DEVICE", &message)
    })?;
    Ok(Json(json!({"ok": true})))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_pairing_uses_the_live_http_listener() {
        use std::io::{Read, Write};
        use std::net::{Ipv4Addr, TcpStream};

        fn send(
            port: u16,
            method: &str,
            path: &str,
            token: Option<&str>,
            body: &str,
        ) -> (u16, Value) {
            let mut socket = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let authorization = token
                .map(|value| format!("Authorization: Bearer {value}\r\n"))
                .unwrap_or_default();
            let request = format!("{method} /api/v1{path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n{authorization}\r\n{body}", body.len());
            socket.write_all(request.as_bytes()).unwrap();
            let mut response = String::new();
            socket.read_to_string(&mut response).unwrap();
            let (headers, body) = response.split_once("\r\n\r\n").unwrap();
            let status = headers.split_whitespace().nth(1).unwrap().parse().unwrap();
            (status, serde_json::from_str(body).unwrap())
        }

        let base = std::env::temp_dir().join(format!("unispace-test-{}", Uuid::new_v4()));
        let metadata = base.join(".unispace");
        let database = metadata.join("db.sqlite");
        std::fs::create_dir_all(&metadata).unwrap();
        let db = Connection::open(&database).unwrap();
        db.execute_batch(
            "CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, role TEXT, status TEXT);
            INSERT INTO users VALUES ('admin-id','owner','admin','active');",
        )
        .unwrap();
        drop(db);
        let pairing = Pairing::new(crate::store::Settings {
            root: base.clone(),
            name: "Test PC".into(),
            username: "owner".into(),
            shared: None,
            autostart: false,
            server_id: Uuid::new_v4().to_string(),
        });
        let service = crate::service::Service::start(&[], Some(pairing.clone()), false, false).unwrap();
        let (status, info) = send(service.port, "GET", "/system/info", None, "");
        assert_eq!(status, 200);
        assert_eq!(info["serverId"], pairing.settings.server_id);
        assert_eq!(info["port"], service.port);
        let credentials = json!({"serverId":pairing.settings.server_id,"deviceName":"Test Android","platform":"android"}).to_string();
        for reason in ["declined", "expired"] {
            let (status, reply) = send(service.port, "POST", "/auth/pair/request", None, &credentials);
            assert_eq!(status, 200);
            assert_eq!(reply["expiresInSeconds"], APPROVAL_WINDOW.as_secs());
            let id = reply["requestId"].as_str().unwrap();
            let path = format!("/auth/pair/request/{id}");
            assert_eq!(send(service.port, "GET", &path, None, "").1, json!({"status":"pending"}));
            if reason == "declined" {
                pairing.decide(id, false).unwrap();
            } else {
                let mut session = pairing.inner.lock().unwrap();
                session.requests.get_mut(id).unwrap().until = Instant::now() - Duration::from_secs(1);
            }
            assert_eq!(send(service.port, "GET", &path, None, "").1, json!({"status":"denied","reason":reason}));
            assert!(pairing.pending().is_empty());
        }
        assert!(pairing.devices().unwrap().is_empty());
        let input = json!({"serverId":pairing.settings.server_id,"deviceName":"Test Android","platform":"android","code":pairing.code()}).to_string();
        let (status, response) = send(service.port, "POST", "/auth/pair", None, &input);
        assert_eq!(status, 200);
        let secret = response["token"].as_str().unwrap();
        assert_eq!(
            send(service.port, "POST", "/auth/pair", None, &input).0,
            401
        );
        let (status, me) = send(service.port, "GET", "/auth/me", Some(secret), "");
        assert_eq!(status, 200);
        assert_eq!(me["username"], "owner");
        assert_eq!(pairing.online_count(), 1);
        let id = pairing.devices().unwrap()[0]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        pairing.disconnect(&id).unwrap();
        assert_eq!(pairing.online_count(), 0);
        assert!(pairing.devices().unwrap()[0]["online"] == false);
        let (status, disconnected) = send(service.port, "GET", "/auth/me", Some(secret), "");
        assert_eq!(status, 409);
        assert_eq!(disconnected["error"]["code"], "DEVICE_DISCONNECTED");
        assert_eq!(
            send(service.port, "POST", "/auth/reconnect", Some(secret), "").0,
            200
        );
        assert_eq!(pairing.online_count(), 1);
        assert_eq!(
            send(service.port, "POST", "/auth/logout", Some(secret), "").0,
            200
        );
        let (status, response) = send(service.port, "GET", "/auth/me", Some(secret), "");
        assert_eq!(status, 401);
        assert_eq!(response["error"]["code"], "TOKEN_REVOKED");
        assert_eq!(pairing.online_count(), 0);
        assert_eq!(
            send(service.port, "POST", "/auth/reconnect", Some(secret), "").0,
            401
        );
        service.stop().unwrap();
        let _ = std::fs::remove_dir_all(&base);
    }
    #[test]
    fn approval_rotates_code_and_revocation_survives_restart() {
        let base = std::env::temp_dir().join(format!("unispace-test-{}", Uuid::new_v4()));
        let root = base.join("data");
        std::fs::create_dir_all(root.join(".unispace")).unwrap();
        let settings = crate::store::Settings {
            root: root.clone(),
            name: "Test PC".into(),
            username: "owner".into(),
            shared: None,
            autostart: false,
            server_id: Uuid::new_v4().to_string(),
        };
        let db = Connection::open(root.join(".unispace/db.sqlite")).unwrap();
        db.execute_batch(
            "CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, role TEXT, status TEXT);
            INSERT INTO users VALUES ('admin-id','owner','admin','active');",
        )
        .unwrap();
        drop(db);
        let pairing = Pairing::new(settings.clone());
        let original_code = pairing.code();
        let ip = "192.168.1.20".parse().unwrap();
        pairing.inner.lock().unwrap().requests.insert(
            "approved".into(),
            Request {
                ip,
                name: "Test Android".into(),
                until: Instant::now() + Duration::from_secs(15),
                result: None,
            },
        );
        pairing.inner.lock().unwrap().requests.insert(
            "expired".into(),
            Request {
                ip,
                name: "Expired Android".into(),
                until: Instant::now() - Duration::from_secs(1),
                result: None,
            },
        );
        assert_eq!(pairing.pending().len(), 1);
        assert!(pairing.decide("expired", true).is_err());
        pairing.decide("approved", true).unwrap();
        assert_ne!(original_code, pairing.code());
        let response = pairing.inner.lock().unwrap().requests["approved"]
            .result
            .clone()
            .unwrap()
            .unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            header::AUTHORIZATION,
            format!("Bearer {}", response["token"].as_str().unwrap())
                .parse()
                .unwrap(),
        );
        let (_, id, _, _) = authenticate(&pairing, &headers).unwrap();
        pairing.revoke(&id).unwrap();
        let restarted = Pairing::new(settings);
        let (status, reply) = authenticate(&restarted, &headers).unwrap_err();
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(reply.0["error"]["code"], "TOKEN_REVOKED");
        drop(restarted);
        drop(pairing);
        let _ = std::fs::remove_file(root.join(".unispace/db.sqlite"));
        let _ = std::fs::remove_dir(root.join(".unispace"));
        let _ = std::fs::remove_dir(root);
        let _ = std::fs::remove_dir(base);
    }
}
