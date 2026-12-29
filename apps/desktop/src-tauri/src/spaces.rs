use crate::{
    pairing::{ApiError, Pairing, Reply},
    store::Settings,
};
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs, io,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
};
use uuid::Uuid;

#[derive(Debug)]
pub struct FileError(StatusCode, &'static str, &'static str);
impl From<rusqlite::Error> for FileError {
    fn from(_: rusqlite::Error) -> Self {
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE",
            "无法读取主机存储配置。",
        )
    }
}
impl From<io::Error> for FileError {
    fn from(error: io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::NotFound => {
                Self(StatusCode::NOT_FOUND, "NOT_FOUND", "文件或目录不存在。")
            }
            io::ErrorKind::AlreadyExists => conflict(),
            io::ErrorKind::PermissionDenied => denied(),
            _ => Self(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE",
                "无法完成文件操作，请检查磁盘状态。",
            ),
        }
    }
}
impl FileError {
    pub fn message(&self) -> String {
        self.2.to_owned()
    }
    pub(crate) fn status(&self) -> StatusCode {
        self.0
    }
    pub(crate) fn code(&self) -> &'static str {
        self.1
    }
}
impl From<FileError> for ApiError {
    fn from(error: FileError) -> Self {
        crate::pairing::error(error.0, error.1, error.2)
    }
}
fn invalid() -> FileError {
    FileError(
        StatusCode::BAD_REQUEST,
        "INVALID_PATH",
        "文件路径无效或经过了链接。",
    )
}
fn denied() -> FileError {
    FileError(
        StatusCode::FORBIDDEN,
        "FORBIDDEN",
        "无权访问此空间或进行此操作。",
    )
}
fn conflict() -> FileError {
    FileError(
        StatusCode::CONFLICT,
        "NAME_CONFLICT",
        "同一位置已有同名项目。",
    )
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Mount {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) root: PathBuf,
    pub(crate) read_only: bool,
    pub(crate) available: bool,
}

pub struct Spaces {
    db: Connection,
    data_root: PathBuf,
    admin: bool,
    user: String,
}
impl Spaces {
    pub(crate) fn file_action(&self, action: &str, input: Value) -> Result<Value, FileError> {
        fn parse<T: serde::de::DeserializeOwned>(input: Value) -> Result<T, FileError> {
            serde_json::from_value(input).map_err(|_| invalid())
        }
        match action {
            "mounts" => Ok(json!(self.mounts()?.iter().map(|m| json!({"id":m.id,"name":m.name,"perm":if m.read_only {"ro"} else {"rw"},"available":m.available})).collect::<Vec<_>>())),
            "list" => self.list(parse(input)?),
            "search" => self.search(parse(input)?),
            "mkdir" => self.mkdir(parse(input)?),
            "rename" => self.rename(parse(input)?),
            "delete" => self.trash(parse(input)?),
            "trash" => self.trash_list(),
            "restore" => self.restore(&parse::<Restore>(input)?.id),
            "preview" => self.preview(parse(input)?),
            _ => Err(invalid()),
        }
    }

    fn preview(&self, query: ListQuery) -> Result<Value, FileError> {
        use std::io::Read;
        use base64::Engine;
        let mount = self.mount(&query.mount_id, false)?;
        let path = existing(&mount.root, &query.path)?;
        if fs::metadata(&path).map(|meta| meta.is_file()).unwrap_or(false) {
            let _ = self.record_view(&mount.id, &query.path);
        }
        let suffix = path.extension().and_then(|v| v.to_str()).unwrap_or("").to_ascii_lowercase();
        if matches!(suffix.as_str(), "mp4" | "mov" | "mkv" | "avi" | "webm") {
            let poster = video_frame_data_uri(&path);
            return Ok(json!({
                "kind": "video",
                "poster": poster,
                "name": path.file_name().and_then(|name| name.to_str()).unwrap_or_default()
            }));
        }
        let mime = match suffix.as_str() {
            "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "gif" => "image/gif",
            "webp" => "image/webp", "bmp" => "image/bmp",
            "txt" | "md" | "log" | "csv" | "json" | "xml" => "text/plain",
            _ => return Ok(json!({"kind":"unsupported"})),
        };
        let file = fs::File::open(&path)?;
        let meta = file.metadata()?;
        if !meta.is_file() { return Err(invalid()); }
        let limit = if mime == "text/plain" { 256 * 1024 } else { 4 * 1024 * 1024 };
        if meta.len() > limit { return Ok(json!({"kind":"large"})); }
        let mut bytes = Vec::new();
        file.take(limit + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > limit { return Ok(json!({"kind":"large"})); }
        if mime == "text/plain" {
            return Ok(match String::from_utf8(bytes) {
                Ok(text) => json!({"kind":"text","content":text}),
                Err(_) => json!({"kind":"unsupported"}),
            });
        }
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        let mut result = json!({"kind":"image","content":format!("data:{mime};base64,{encoded}")});
        let meta = crate::exif::lookup_meta(&self.db, &self.user, &mount.id, &query.path)
            .or_else(|| {
                if matches!(suffix.as_str(), "jpg" | "jpeg") {
                    let parsed = crate::exif::parse_jpeg(&path);
                    (parsed.taken_at.is_some() || parsed.latitude.is_some()).then_some(parsed)
                } else {
                    None
                }
            });
        if let Some(meta) = meta {
            if meta.taken_at.is_some() || meta.latitude.is_some() {
                result["exif"] = json!({
                    "takenAt": meta.taken_at,
                    "latitude": meta.latitude,
                    "longitude": meta.longitude
                });
            }
        }
        Ok(result)
    }

    fn thumbnail(&self, query: ListQuery) -> Result<Value, FileError> {
        use std::io::Read;
        use base64::Engine;
        let mount = self.mount(&query.mount_id, false)?;
        let path = existing(&mount.root, &query.path)?;
        let suffix = path
            .extension()
            .and_then(|v| v.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if matches!(suffix.as_str(), "mp4" | "mov" | "mkv" | "avi" | "webm") {
            return Ok(match video_frame_data_uri(&path) {
                Some(content) => json!({"kind":"image","content":content}),
                None => json!({"kind":"unsupported"}),
            });
        }
        let mime = match suffix.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "bmp" => "image/bmp",
            _ => return Ok(json!({"kind":"unsupported"})),
        };
        let file = fs::File::open(&path)?;
        let meta = file.metadata()?;
        if !meta.is_file() {
            return Err(invalid());
        }
        if meta.len() > 8 * 1024 * 1024 {
            return Ok(json!({"kind":"large"}));
        }
        let mut bytes = Vec::new();
        file.take(8 * 1024 * 1024 + 1).read_to_end(&mut bytes)?;
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(json!({"kind":"image","content":format!("data:{mime};base64,{encoded}")}))
    }

    fn meta(&self, query: ListQuery) -> Result<Value, FileError> {
        let mount = self.mount(&query.mount_id, false)?;
        let path = existing(&mount.root, &query.path)?;
        if !path.is_file() {
            return Err(invalid());
        }
        let meta = crate::exif::parse_jpeg(&path);
        let stored = crate::exif::lookup_meta(&self.db, &self.user, &mount.id, &query.path);
        let result = stored.unwrap_or(meta);
        Ok(json!({
            "takenAt": result.taken_at,
            "latitude": result.latitude,
            "longitude": result.longitude
        }))
    }

    pub(crate) fn record_view(&self, mount_id: &str, rel: &str) -> Result<(), FileError> {
        self.db.execute(
            "INSERT INTO file_recent_views (owner,mount_id,rel,viewed_at) VALUES (?1,?2,?3,?4)
             ON CONFLICT(owner,mount_id,rel) DO UPDATE SET viewed_at=excluded.viewed_at",
            params![self.user, mount_id, rel, crate::pairing::milliseconds()],
        )?;
        Ok(())
    }

    fn recent_views(&self, limit: usize) -> Result<Value, FileError> {
        let limit = limit.clamp(1, 50);
        let mounts = self.mounts()?;
        let mut stmt = self.db.prepare(
            "SELECT mount_id,rel,viewed_at FROM file_recent_views WHERE owner=?1 ORDER BY viewed_at DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![self.user, (limit * 4) as i64], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })?;
        let mut items = Vec::new();
        for row in rows {
            if items.len() >= limit {
                break;
            }
            let (mount_id, rel, viewed_at) = row?;
            let Some(mount) = mounts.iter().find(|mount| mount.id == mount_id) else {
                continue;
            };
            let Ok(path) = existing(&mount.root, &rel) else {
                continue;
            };
            let Ok(metadata) = fs::metadata(&path) else {
                continue;
            };
            if !metadata.is_file() {
                continue;
            }
            let name = rel.rsplit('/').next().unwrap_or(&rel).to_owned();
            items.push(LocatedEntry {
                mount_id,
                relative_path: rel,
                viewed_at: Some(viewed_at),
                item: entry(name, metadata),
            });
        }
        Ok(json!({"items": items}))
    }

    fn recent(&self, query: RecentQuery) -> Result<Value, FileError> {
        self.collect_recent(query, None)
    }

    fn album(&self, query: AlbumQuery) -> Result<Value, FileError> {
        self.collect_recent(RecentQuery {
            mount_id: "personal".into(), kind: query.kind.clone(), limit: Some(120),
        }, Some(query))
    }

    fn collect_recent(&self, query: RecentQuery, album: Option<AlbumQuery>) -> Result<Value, FileError> {
        let kind = match query.kind.as_deref() {
            None => None,
            Some(value @ ("image" | "video" | "audio" | "archive" | "doc" | "other")) => {
                Some(value)
            }
            Some(_) => {
                return Err(FileError(
                    StatusCode::BAD_REQUEST,
                    "INVALID_KIND",
                    "不支持的文件分类。",
                ))
            }
        };
        let mount = self.mount(&query.mount_id, false)?;
        let limit = query.limit.unwrap_or(20).clamp(1, 200);
        let offset = album.as_ref().map_or(0, |q| q.page.saturating_sub(1).saturating_mul(limit));
        let mut media = Vec::new();
        let mut stack = vec![("".to_owned(), fs::read_dir(&mount.root)?)];
        let mut items: Vec<(String, Entry)> = Vec::new();
        let mut visited = 0usize;
        let mut truncated = false;
        let started = std::time::Instant::now();
        while let Some((parent, entries)) = stack.last_mut() {
            let Some(child) = entries.next() else {
                stack.pop();
                continue;
            };
            if visited >= 100_000 || started.elapsed() >= std::time::Duration::from_millis(1200) {
                truncated = true;
                break;
            }
            visited += 1;
            let Ok(child) = child else {
                continue;
            };
            let Some(name) = child.file_name().into_string().ok() else {
                continue;
            };
            if segment(&name).is_err() {
                continue;
            }
            let Ok(metadata) = fs::symlink_metadata(child.path()) else {
                continue;
            };
            if metadata.file_attributes() & 0x400 != 0 {
                continue;
            }
            let relative = if parent.is_empty() {
                name.clone()
            } else {
                format!("{parent}/{name}")
            };
            if metadata.is_dir() {
                if relative.len() <= 4096 {
                    if let Ok(directory) =
                        existing(&mount.root, &relative).and_then(|path| Ok(fs::read_dir(path)?))
                    {
                        stack.push((relative, directory));
                    }
                }
                continue;
            }
            let created = album.as_ref().and_then(|_| metadata.created().ok())
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|time| time.as_millis() as u64);
            let item = entry(name, metadata);
            if kind.is_some_and(|kind| item.kind != kind) {
                continue;
            }
            if let Some(album) = &album {
                if !matches!(item.kind, "image" | "video") { continue; }
                let created = created.unwrap_or(item.mtime);
                let date = match album.sort {
                    AlbumSort::Created => created,
                    AlbumSort::Taken => crate::exif::lookup_meta(&self.db, &self.user, &mount.id, &relative)
                        .and_then(|meta| meta.taken_at)
                        .and_then(|stamp| u64::try_from(stamp).ok()).unwrap_or(created),
                };
                media.push((date, relative, item));
                continue;
            }
            items.push((relative, item));
            if items.len() >= limit.saturating_mul(8).max(1024) {
                sort_recent(&mut items);
                items.truncate(limit);
            }
        }
        if let Some(album) = album {
            media.sort_unstable_by(|a, b| {
                let time = if album.asc { a.0.cmp(&b.0) } else { b.0.cmp(&a.0) };
                time.then_with(|| a.1.cmp(&b.1))
            });
            let total = media.len();
            let items = media.into_iter().skip(offset).take(limit).map(|(date, path, item)| {
                json!({"relativePath":path, "id":item.id, "name":item.name, "kind":item.kind,
                    "size":item.size, "mtime":item.mtime, "hasThumb":item.has_thumb, "date":date})
            }).collect::<Vec<_>>();
            return Ok(json!({"items":items, "total":total, "truncated":truncated}));
        }
        sort_recent(&mut items);
        items.truncate(limit);
        let located = items
            .into_iter()
            .map(|(relative, item)| LocatedEntry {
                mount_id: mount.id.clone(),
                relative_path: relative,
                viewed_at: None,
                item,
            })
            .collect::<Vec<_>>();
        Ok(json!({"items": located, "truncated": truncated}))
    }

    pub fn open(settings: &Settings, user: String, admin: bool) -> Result<Self, FileError> {
        let data_root = settings.root.canonicalize()?;
        if data_root != settings.root {
            return Err(invalid());
        }
        let internal = existing(&data_root, ".unispace")?;
        let database = existing(&internal, "db.sqlite")?;
        let mut db = Connection::open_with_flags(database, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        db.busy_timeout(std::time::Duration::from_secs(2))?;
        // Reserve the write lock before reading the schema. Upgrading a read transaction
        // during a concurrent upload or backup can fail immediately with SQLITE_BUSY.
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS file_spaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, root TEXT NOT NULL UNIQUE, read_only INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS file_trash (id TEXT PRIMARY KEY, owner TEXT NOT NULL, mount_id TEXT NOT NULL, rel TEXT NOT NULL, removed_at INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS file_recent_views (owner TEXT NOT NULL, mount_id TEXT NOT NULL, rel TEXT NOT NULL, viewed_at INTEGER NOT NULL, PRIMARY KEY(owner, mount_id, rel));
            CREATE TABLE IF NOT EXISTS file_settings (key TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS mount_perms (mount_id TEXT NOT NULL, user_id TEXT NOT NULL, perm TEXT NOT NULL, PRIMARY KEY (mount_id, user_id));
            CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, user_id TEXT, action TEXT NOT NULL, target TEXT, ip TEXT, result TEXT NOT NULL, detail TEXT);
            CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(ts DESC);
            CREATE TABLE IF NOT EXISTS file_index (scope TEXT NOT NULL, mount_id TEXT NOT NULL, rel_path TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL, PRIMARY KEY (scope, mount_id, rel_path));
            CREATE INDEX IF NOT EXISTS idx_file_index_name ON file_index(scope, mount_id, name);
            CREATE TABLE IF NOT EXISTS file_meta (scope TEXT NOT NULL, mount_id TEXT NOT NULL, rel_path TEXT NOT NULL, taken_at INTEGER, latitude REAL, longitude REAL, PRIMARY KEY (scope, mount_id, rel_path));
            CREATE TABLE IF NOT EXISTS protocol_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);")?;
        if tx.execute(
            "INSERT OR IGNORE INTO file_settings VALUES ('setup_shared_imported')",
            [],
        )? == 1
        {
            if let Some(path) = &settings.shared {
                let name = path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .unwrap_or("共享文件夹");
                tx.execute(
                    "INSERT OR IGNORE INTO file_spaces VALUES (?1,?2,?3,1)",
                    params![Uuid::new_v4().to_string(), name, path.to_string_lossy()],
                )?;
            }
        }
        tx.commit()?;
        Ok(Self {
            db,
            data_root,
            admin,
            user,
        })
    }

    fn external(&self) -> Result<Vec<Mount>, FileError> {
        let mut stmt = self
            .db
            .prepare("SELECT id,name,root,read_only FROM file_spaces ORDER BY name,id")?;
        let rows = stmt.query_map([], |row| {
            let root = PathBuf::from(row.get::<_, String>(2)?);
            Ok(Mount {
                id: row.get(0)?,
                name: row.get(1)?,
                available: root.is_dir(),
                root,
                read_only: row.get(3)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    fn accessible_external(&self) -> Result<Vec<Mount>, FileError> {
        let all = self.external()?;
        if self.admin {
            return Ok(all);
        }
        let mut perms = self.db.prepare("SELECT mount_id, perm FROM mount_perms WHERE user_id=?1")?;
        let map = perms
            .query_map([&self.user], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?
            .collect::<Result<std::collections::HashMap<_, _>, _>>()?;
        Ok(all
            .into_iter()
            .filter_map(|mut mount| match map.get(&mount.id).map(String::as_str) {
                Some("rw") => Some(mount),
                Some("ro") => {
                    mount.read_only = true;
                    Some(mount)
                }
                _ => None,
            })
            .collect())
    }

    pub fn permission_mounts(&self) -> Result<Value, FileError> {
        if !self.admin {
            return Err(denied());
        }
        let mut list = vec![json!({"id":"shared","name":"共享空间","readOnly":false,"builtin":true,"available":true})];
        for mount in self.external()? {
            list.push(json!({"id":mount.id,"name":mount.name,"readOnly":mount.read_only,"builtin":false,"available":mount.available}));
        }
        Ok(Value::Array(list))
    }

    pub fn admin_list(&self) -> Result<Value, FileError> {
        Ok(json!(self
            .external()?
            .into_iter()
            .map(|mount| json!({
                "id": mount.id,
                "name": mount.name,
                "root": mount.root,
                "readOnly": mount.read_only,
                "available": mount.available
            }))
            .collect::<Vec<_>>()))
    }

    pub fn add(&self, label: &str, path: &Path, read_only: bool) -> Result<(), FileError> {
        let name = label.trim();
        if !self.admin {
            return Err(denied());
        }
        if name.is_empty() || name.chars().count() > 40 || name.chars().any(char::is_control) {
            return Err(invalid());
        }
        let root = crate::store::canonical_dir(path).map_err(|_| invalid())?;
        let normalize = |value: &Path| {
            let text = value.to_string_lossy().to_lowercase();
            text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
        };
        let data_path = PathBuf::from(normalize(&self.data_root));
        let root_path = PathBuf::from(normalize(&root));
        if data_path.starts_with(&root_path) || root_path.starts_with(&data_path) {
            return Err(FileError(
                StatusCode::FORBIDDEN,
                "SENSITIVE_DIR",
                "数据目录及包含数据目录的位置不能作为共享文件夹。",
            ));
        }
        if root.parent().is_none() {
            return Err(FileError(
                StatusCode::FORBIDDEN,
                "SENSITIVE_DIR",
                "磁盘根目录不能作为共享文件夹。",
            ));
        }
        let blocked: Vec<PathBuf> = {
            let mut list = Vec::new();
            #[cfg(windows)]
            {
                for key in [
                    "SystemRoot",
                    "windir",
                    "ProgramFiles",
                    "ProgramFiles(x86)",
                    "ProgramData",
                ] {
                    if let Ok(value) = std::env::var(key) {
                        if !value.trim().is_empty() {
                            list.push(PathBuf::from(normalize(Path::new(&value))));
                        }
                    }
                }
                list.push(PathBuf::from(normalize(Path::new(r"C:\Windows"))));
            }
            #[cfg(not(windows))]
            {
                list.push(PathBuf::from("/system"));
                list.push(PathBuf::from("/library"));
                list.push(PathBuf::from("/usr"));
                list.push(PathBuf::from("/private"));
            }
            list
        };
        if blocked
            .iter()
            .any(|blocked| &root_path == blocked || root_path.starts_with(blocked))
        {
            return Err(FileError(
                StatusCode::FORBIDDEN,
                "SENSITIVE_DIR",
                "该目录属于系统目录，不能作为共享文件夹。",
            ));
        }
        if self.external()?.iter().any(|space| {
            let prior = PathBuf::from(normalize(&space.root));
            prior.starts_with(&root_path) || root_path.starts_with(prior)
        }) {
            return Err(conflict());
        }
        self.db.execute(
            "INSERT INTO file_spaces VALUES (?1,?2,?3,?4)",
            params![
                Uuid::new_v4().to_string(),
                name,
                root.to_string_lossy(),
                read_only
            ],
        )?;
        Ok(())
    }

    pub fn remove(&self, id: &str) -> Result<(), FileError> {
        if !self.admin {
            return Err(denied());
        }
        if self.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM file_trash WHERE mount_id=?1)",
            [id],
            |row| row.get::<_, bool>(0),
        )? {
            return Err(FileError(
                StatusCode::CONFLICT,
                "TRASH_PENDING",
                "请先恢复此目录在回收站中的项目。",
            ));
        }
        self.db
            .execute("DELETE FROM file_spaces WHERE id=?1", [id])?;
        Ok(())
    }

    pub(crate) fn mounts(&self) -> Result<Vec<Mount>, FileError> {
        let user = Uuid::parse_str(&self.user)
            .map_err(|_| denied())?
            .to_string();
        let users = ensure_dir(&self.data_root, "users")?;
        let personal = ensure_dir(&users, &user)?;
        let shared = ensure_dir(&self.data_root, "shared")?;
        let mut spaces = vec![Mount {
            id: "personal".into(),
            name: "我的空间".into(),
            root: personal,
            read_only: false,
            available: true,
        }];
        let shared_perm = if self.admin {
            "rw".to_owned()
        } else {
            self.db
                .query_row(
                    "SELECT perm FROM mount_perms WHERE mount_id='shared' AND user_id=?1",
                    [&user],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
                .unwrap_or_else(|| "rw".to_owned())
        };
        if shared_perm == "rw" || shared_perm == "ro" {
            spaces.push(Mount {
                id: "shared".into(),
                name: "共享空间".into(),
                root: shared,
                read_only: shared_perm == "ro",
                available: true,
            });
        }
        spaces.extend(self.accessible_external()?);
        Ok(spaces)
    }

    pub(crate) fn mount(&self, id: &str, write: bool) -> Result<Mount, FileError> {
        let mount = self
            .mounts()?
            .into_iter()
            .find(|space| space.id == id)
            .ok_or_else(denied)?;
        if write && mount.read_only {
            return Err(denied());
        }
        if !mount.available || !mount.root.is_dir() {
            return Err(FileError(
                StatusCode::SERVICE_UNAVAILABLE,
                "MOUNT_UNAVAILABLE",
                "此共享文件夹所在磁盘未连接，请重新接入设备后再试。",
            ));
        }
        if mount.root.canonicalize()? != mount.root {
            return Err(invalid());
        }
        Ok(mount)
    }

    fn list(&self, query: ListQuery) -> Result<Value, FileError> {
        let mount = self.mount(&query.mount_id, false)?;
        let directory = existing(&mount.root, &query.path)?;
        let mut entries = Vec::new();
        for child in fs::read_dir(directory)? {
            let child = child?;
            if child.metadata()?.file_attributes() & 0x400 != 0 {
                continue;
            }
            let name = child.file_name().to_string_lossy().into_owned();
            if segment(&name).is_err() {
                continue;
            }
            entries.push(entry(name, child.metadata()?));
        }
        let reverse = query.order.as_deref() == Some("desc");
        entries.sort_by(|a, b| {
            let folders = (a.kind != "dir").cmp(&(b.kind != "dir"));
            let compare = match query.sort.as_deref() {
                Some("size") => a.size.cmp(&b.size),
                Some("mtime") => a.mtime.cmp(&b.mtime),
                Some("kind") => a.kind.cmp(b.kind),
                _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
            };
            folders
                .then(if reverse { compare.reverse() } else { compare })
                .then(a.name.cmp(&b.name))
        });
        let total = entries.len();
        let offset = query
            .page
            .unwrap_or(1)
            .saturating_sub(1)
            .saturating_mul(200);
        Ok(
            json!({"items":entries.into_iter().skip(offset).take(200).collect::<Vec<_>>(), "total":total}),
        )
    }

    fn search(&self, query: SearchQuery) -> Result<Value, FileError> {
        let needle = query.q.trim().to_lowercase();
        if needle.is_empty() || needle.chars().count() > 128 {
            return Err(FileError(
                StatusCode::BAD_REQUEST,
                "INVALID_QUERY",
                "请输入 1 到 128 个字符的文件名。",
            ));
        }
        let mount = self.mount(&query.mount_id, false)?;
        if let Some(indexed) = self.search_indexed(&mount, &needle, query.kind.as_deref())? {
            return Ok(indexed);
        }
        let mut stack = vec![("".to_owned(), fs::read_dir(&mount.root)?)];
        let mut items = Vec::new();
        let mut visited = 0;
        let mut truncated = false;
        let started = std::time::Instant::now();
        while let Some((parent, entries)) = stack.last_mut() {
            let Some(child) = entries.next() else {
                stack.pop();
                continue;
            };
            if visited >= 100_000 || started.elapsed() >= std::time::Duration::from_millis(1000) {
                truncated = true;
                break;
            }
            visited += 1;
            let Ok(child) = child else {
                continue;
            };
            let Some(name) = child.file_name().into_string().ok() else {
                continue;
            };
            if segment(&name).is_err() {
                continue;
            }
            let Ok(metadata) = fs::symlink_metadata(child.path()) else {
                continue;
            };
            if metadata.file_attributes() & 0x400 != 0 {
                continue;
            }
            let relative = if parent.is_empty() {
                name.clone()
            } else {
                format!("{parent}/{name}")
            };
            if metadata.is_dir() {
                if relative.len() <= 4096 {
                    if let Ok(directory) =
                        existing(&mount.root, &relative).and_then(|path| Ok(fs::read_dir(path)?))
                    {
                        stack.push((relative.clone(), directory));
                    }
                }
            }
            if name.to_lowercase().contains(&needle) {
                let item = entry(name, metadata);
                if query.kind.as_deref().is_none_or(|kind| kind == item.kind) {
                    items.push(SearchHit {
                        relative_path: relative,
                        item,
                    });
                    if items.len() > 200 {
                        items.pop();
                        truncated = true;
                        break;
                    }
                }
            }
        }
        items.sort_by(|a, b| {
            a.item
                .name
                .to_lowercase()
                .cmp(&b.item.name.to_lowercase())
                .then(a.relative_path.cmp(&b.relative_path))
        });
        Ok(json!({"items":items,"truncated":truncated}))
    }

    fn search_indexed(
        &self,
        mount: &Mount,
        needle: &str,
        kind: Option<&str>,
    ) -> Result<Option<Value>, FileError> {
        let scope = if mount.id == "personal" {
            self.user.as_str()
        } else {
            "*"
        };
        let count: i64 = self
            .db
            .query_row(
                "SELECT COUNT(*) FROM file_index WHERE scope=?1 AND mount_id=?2",
                params![scope, mount.id],
                |row| row.get(0),
            )
            .optional()?
            .unwrap_or(0);
        if count == 0 {
            return Ok(None);
        }
        let escaped = needle
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        let pattern = format!("%{escaped}%");
        let mut stmt = self.db.prepare(
            "SELECT rel_path,name,kind,size,mtime FROM file_index
             WHERE scope=?1 AND mount_id=?2 AND lower(name) LIKE ?3 ESCAPE '\\'
               AND (?4 IS NULL OR kind=?4)
             ORDER BY lower(name), rel_path LIMIT 201",
        )?;
        let rows = stmt.query_map(params![scope, mount.id, pattern, kind], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
            ))
        })?;
        let mut items = Vec::new();
        let mut truncated = false;
        for row in rows {
            let (relative_path, name, kind_value, size, mtime) = row?;
            if items.len() >= 200 {
                truncated = true;
                break;
            }
            let kind: &'static str = match kind_value.as_str() {
                "dir" => "dir",
                "image" => "image",
                "video" => "video",
                "audio" => "audio",
                "archive" => "archive",
                "doc" => "doc",
                _ => "other",
            };
            items.push(SearchHit {
                relative_path,
                item: Entry {
                    id: name.clone(),
                    name,
                    kind,
                    size: size.max(0) as u64,
                    mtime: mtime.max(0) as u64,
                    has_thumb: matches!(kind, "image" | "video"),
                },
            });
        }
        Ok(Some(json!({"items": items, "truncated": truncated})))
    }

    fn mkdir(&self, input: Create) -> Result<Value, FileError> {
        let mount = self.mount(&input.mount_id, true)?;
        let parent = existing(&mount.root, &input.path)?;
        segment(&input.name)?;
        fs::create_dir(parent.join(&input.name))?;
        Ok(json!({"name": input.name}))
    }

    fn rename(&self, input: Rename) -> Result<Value, FileError> {
        let mount = self.mount(&input.mount_id, true)?;
        if input.path.is_empty() {
            return Err(invalid());
        }
        let source = existing(&mount.root, &input.path)?;
        segment(&input.new_name)?;
        let destination = source.with_file_name(&input.new_name);
        move_no_replace(&source, &destination)?;
        Ok(json!({"name":input.new_name}))
    }

    fn trash(&self, input: Delete) -> Result<Value, FileError> {
        let mount = self.mount(&input.mount_id, true)?;
        if input.paths.is_empty() || input.paths.len() > 200 {
            return Err(invalid());
        }
        let trash = self.trash_root()?;
        let tx = self.db.unchecked_transaction()?;
        let mut moved = Vec::with_capacity(input.paths.len());
        for path in &input.paths {
            if path.is_empty() {
                rollback_moves(&moved);
                return Err(invalid());
            }
            let source = match existing(&mount.root, path) {
                Ok(source) => source,
                Err(error) => { rollback_moves(&moved); return Err(error); }
            };
            let id = Uuid::new_v4().to_string();
            let destination = trash.join(&id);
            if let Err(error) = tx.execute(
                "INSERT INTO file_trash VALUES (?1,?2,?3,?4,?5)",
                params![id, self.user, mount.id, path, crate::pairing::milliseconds()],
            ) { rollback_moves(&moved); return Err(error.into()); }
            if let Err(error) = move_no_replace(&source, &destination) {
                rollback_moves(&moved);
                return Err(error);
            }
            moved.push((id, source, destination));
        }
        if let Err(error) = tx.commit() {
            rollback_moves(&moved);
            return Err(error.into());
        }
        Ok(json!({"ids":moved.iter().map(|(id, _, _)| id).collect::<Vec<_>>()}))
    }

    fn trash_root(&self) -> Result<PathBuf, FileError> {
        ensure_dir(&existing(&self.data_root, ".unispace")?, "trash")
    }

    fn trash_list(&self) -> Result<Value, FileError> {
        let mut stmt = self.db.prepare("SELECT id,mount_id,rel,removed_at FROM file_trash WHERE owner=?1 ORDER BY removed_at DESC LIMIT 200")?;
        let rows = stmt.query_map([&self.user], |row| Ok(json!({"id":row.get::<_,String>(0)?, "mountId":row.get::<_,String>(1)?, "path":row.get::<_,String>(2)?, "removedAt":row.get::<_,i64>(3)?})))?;
        Ok(json!(rows.collect::<Result<Vec<_>, _>>()?))
    }

    fn trash_empty(&self) -> Result<Value, FileError> {
        let ids = {
            let mut stmt = self.db.prepare("SELECT id FROM file_trash WHERE owner=?1")?;
            let rows = stmt.query_map([&self.user], |row| row.get::<_, String>(0))?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        let trash_root = self.trash_root()?;
        self.db.execute("DELETE FROM file_trash WHERE owner=?1", [&self.user])?;
        for id in &ids {
            if Uuid::parse_str(id).is_ok() {
                let path = trash_root.join(id);
                if path.is_dir() {
                    let _ = fs::remove_dir_all(path);
                } else {
                    let _ = fs::remove_file(path);
                }
            }
        }
        Ok(json!({"removed": ids.len()}))
    }

    pub(crate) fn mkdir_path(&self, mount_id: &str, path: &str, name: &str) -> Result<Value, FileError> {
        self.mkdir(Create {
            mount_id: mount_id.to_owned(),
            path: path.to_owned(),
            name: name.to_owned(),
        })
    }

    pub(crate) fn trash_path(&self, mount_id: &str, path: &str) -> Result<Value, FileError> {
        self.trash(Delete {
            mount_id: mount_id.to_owned(),
            paths: vec![path.to_owned()],
        })
    }

    fn restore(&self, id: &str) -> Result<Value, FileError> {
        if Uuid::parse_str(id).is_err() {
            return Err(invalid());
        }
        let tx = self.db.unchecked_transaction()?;
        let (mount_id, rel): (String, String) = tx
            .query_row(
                "SELECT mount_id,rel FROM file_trash WHERE owner=?1 AND id=?2",
                params![self.user, id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?
            .ok_or_else(denied)?;
        let mount = self.mount(&mount_id, true)?;
        let (parent, name) = rel.rsplit_once('/').unwrap_or(("", &rel));
        let parent = existing(&mount.root, parent)?;
        segment(name)?;
        let source = existing(&self.trash_root()?, id)?;
        tx.execute("DELETE FROM file_trash WHERE id=?1", [id])?;
        for attempt in 0..100 {
            let filename = if attempt == 0 {
                name.to_owned()
            } else {
                format!("{name} (恢复 {attempt})")
            };
            let destination = parent.join(&filename);
            match move_no_replace(&source, &destination) {
                Ok(()) => {
                    if let Err(error) = tx.commit() {
                        let _ = move_no_replace(&destination, &source);
                        return Err(error.into());
                    }
                    return Ok(json!({"name":filename}));
                }
                Err(error) if error.0 == StatusCode::CONFLICT => continue,
                Err(error) => return Err(error),
            }
        }
        Err(conflict())
    }
}

fn rollback_moves(moved: &[(String, PathBuf, PathBuf)]) {
    for (_, source, destination) in moved.iter().rev() {
        let _ = move_no_replace(destination, source);
    }
}

pub(crate) fn segment(name: &str) -> Result<(), FileError> {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    let reserved = matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || (stem.starts_with("COM") || stem.starts_with("LPT"))
        && matches!(
            &stem[3..],
            "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
        );
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.ends_with([' ', '.'])
        || name.encode_utf16().count() > 255
        || reserved
        || name
            .chars()
            .any(|ch| ch.is_control() || "\\/:*?\"<>|".contains(ch))
    {
        return Err(invalid());
    }
    Ok(())
}

pub(crate) fn existing(root: &Path, relative: &str) -> Result<PathBuf, FileError> {
    let mut target = root.to_owned();
    if relative.is_empty() {
        return Ok(target);
    }
    if relative.len() > 4096 {
        return Err(invalid());
    }
    for name in relative.split('/') {
        segment(name)?;
    }
    for name in relative.split('/') {
        target.push(name);
        if fs::symlink_metadata(&target)?.file_attributes() & 0x400 != 0 {
            return Err(invalid());
        }
    }
    // Compare canonical spellings, including for the legacy .Unispace directory.
    let canonical_root = root.canonicalize()?;
    if !target.canonicalize()?.starts_with(&canonical_root) {
        return Err(invalid());
    }
    Ok(target)
}

pub(crate) fn ensure_dir(root: &Path, name: &str) -> Result<PathBuf, FileError> {
    segment(name)?;
    let path = root.join(name);
    match fs::create_dir(&path) {
        Ok(()) => (),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => (),
        Err(error) => return Err(error.into()),
    }
    let path = existing(root, name)?;
    if !path.is_dir() {
        return Err(invalid());
    }
    Ok(path)
}

pub(crate) fn move_no_replace(source: &Path, destination: &Path) -> Result<(), FileError> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;
    let wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>()
    };
    let from = wide(source);
    let to = wide(destination);
    // No replacement or cross-volume copy. Either the same-volume rename succeeds or the source remains in place.
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0) } == 0 {
        let error = io::Error::last_os_error();
        return Err(if matches!(error.raw_os_error(), Some(80 | 183)) {
            conflict()
        } else if error.raw_os_error() == Some(17) {
            FileError(
                StatusCode::CONFLICT,
                "CROSS_VOLUME",
                "此目录与回收站位于不同的磁盘。原文件已保留。",
            )
        } else {
            error.into()
        });
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    id: String,
    name: String,
    kind: &'static str,
    size: u64,
    mtime: u64,
    has_thumb: bool,
}
fn entry(name: String, metadata: fs::Metadata) -> Entry {
    let suffix = Path::new(&name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let kind = if metadata.is_dir() {
        "dir"
    } else {
        match suffix.as_str() {
            "jpg" | "jpeg" | "png" | "gif" | "webp" | "bmp" | "heic" => "image",
            "mp4" | "mov" | "mkv" => "video",
            "mp3" | "wav" | "flac" => "audio",
            "zip" | "rar" | "7z" => "archive",
            "pdf" | "txt" | "docx" | "xlsx" | "md" => "doc",
            _ => "other",
        }
    };
    let mtime = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |t| t.as_millis() as u64);
    Entry {
        id: name.clone(),
        name,
        kind,
        size: metadata.len(),
        mtime,
        has_thumb: matches!(kind, "image" | "video"),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchHit {
    relative_path: String,
    #[serde(flatten)]
    item: Entry,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocatedEntry {
    mount_id: String,
    relative_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    viewed_at: Option<i64>,
    #[serde(flatten)]
    item: Entry,
}

fn sort_recent(items: &mut [(String, Entry)]) {
    items.sort_by(|(a_path, a), (b_path, b)| {
        b.mtime
            .cmp(&a.mtime)
            .then(a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then(a_path.cmp(b_path))
    });
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecentQuery {
    mount_id: String,
    kind: Option<String>,
    limit: Option<usize>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "snake_case")]
enum AlbumSort {
    Created,
    #[default]
    Taken,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct AlbumQuery {
    kind: Option<String>,
    sort: AlbumSort,
    asc: bool,
    page: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ViewsQuery {
    limit: Option<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchQuery {
    mount_id: String,
    q: String,
    kind: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListQuery {
    mount_id: String,
    #[serde(default)]
    path: String,
    page: Option<usize>,
    sort: Option<String>,
    order: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Create {
    mount_id: String,
    path: String,
    name: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rename {
    mount_id: String,
    path: String,
    new_name: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Delete {
    mount_id: String,
    paths: Vec<String>,
}
#[derive(Deserialize)]
struct Restore {
    id: String,
}

async fn execute(
    pairing: Pairing,
    headers: HeaderMap,
    operation: impl FnOnce(Spaces) -> Result<Value, FileError> + Send + 'static,
) -> Reply {
    tokio::task::spawn_blocking(move || {
        let (user, admin) = pairing.file_access(&headers)?;
        let spaces = Spaces::open(&pairing.settings, user, admin)?;
        Ok(Json(operation(spaces)?))
    })
    .await
    .map_err(|_| {
        crate::pairing::error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE",
            "文件操作无法完成。",
        )
    })?
}

pub fn routes() -> Router<Pairing> {
    Router::new()
        .route("/mounts", get(|State(p): State<Pairing>, h: HeaderMap| execute(p,h, |spaces| {
            Ok(json!(spaces.mounts()?.iter().map(|m|json!({"id":m.id,"name":m.name,"perm":if m.read_only {"ro"} else {"rw"},"available":m.available})).collect::<Vec<_>>()))
        })))
        .route("/fs/list", get(|State(p): State<Pairing>, h: HeaderMap, Query(q): Query<ListQuery>| execute(p,h,move |s|s.list(q))))
        .route("/fs/search", get(|State(p): State<Pairing>, h: HeaderMap, Query(q): Query<SearchQuery>| execute(p,h,move |s|s.search(q))))
        .route("/fs/recent", get(|State(p): State<Pairing>, h: HeaderMap, Query(q): Query<RecentQuery>| execute(p,h,move |s|s.recent(q))))
        .route("/fs/album", get(|State(p): State<Pairing>, h: HeaderMap, Query(q): Query<AlbumQuery>| execute(p,h,move |s|s.album(q))))
        .route("/fs/recent-views", get(|State(p): State<Pairing>, h: HeaderMap, Query(q): Query<ViewsQuery>| execute(p,h,move |s|s.recent_views(q.limit.unwrap_or(20)))))
        .route("/fs/preview", get(|State(p): State<Pairing>, h: HeaderMap, Query(q): Query<ListQuery>| execute(p,h,move |s|s.preview(q))))
        .route("/fs/thumbnail", get(|State(p): State<Pairing>, h: HeaderMap, Query(q): Query<ListQuery>| execute(p,h,move |s|s.thumbnail(q))))
        .route("/fs/meta", get(|State(p): State<Pairing>, h: HeaderMap, Query(q): Query<ListQuery>| execute(p,h,move |s|s.meta(q))))
        .route("/fs/mkdir", post(|State(p): State<Pairing>, h: HeaderMap, Json(q): Json<Create>| execute(p,h,move |s|s.mkdir(q))))
        .route("/fs/rename", post(|State(p): State<Pairing>, h: HeaderMap, Json(q): Json<Rename>| execute(p,h,move |s|s.rename(q))))
        .route("/fs/delete", post(|State(p): State<Pairing>, h: HeaderMap, Json(q): Json<Delete>| execute(p,h,move |s|s.trash(q))))
        .route("/trash/list", get(|State(p): State<Pairing>, h: HeaderMap| execute(p,h,|s|s.trash_list())))
        .route("/trash/restore", post(|State(p): State<Pairing>, h: HeaderMap, Json(q): Json<Restore>| execute(p,h,move |s|s.restore(&q.id))))
        .route("/trash/empty", post(|State(p): State<Pairing>, h: HeaderMap| execute(p,h,|s|s.trash_empty())))
}

fn video_frame_data_uri(path: &Path) -> Option<String> {
    use base64::Engine;
    let output = std::process::Command::new("ffmpeg")
        .args(["-v", "error", "-ss", "1", "-i"])
        .arg(path)
        .args([
            "-frames:v",
            "1",
            "-vf",
            "scale=640:-2",
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
            "-",
        ])
        .stdin(std::process::Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() || output.stdout.is_empty() {
        return None;
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(output.stdout);
    Some(format!("data:image/jpeg;base64,{encoded}"))
}

pub fn purge_expired_trash(settings: &Settings) {
    let Ok(db) = Connection::open_with_flags(
        settings.root.join(".unispace/db.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_WRITE,
    ) else {
        return;
    };
    let _ = db.busy_timeout(std::time::Duration::from_secs(2));
    let _ = db.execute_batch("CREATE TABLE IF NOT EXISTS protocol_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);");
    let days: i64 = db
        .query_row(
            "SELECT value FROM protocol_config WHERE key='trash_retention_days'",
            [],
            |row| row.get::<_, String>(0),
        )
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(30);
    if days <= 0 {
        return;
    }
    let cutoff = crate::pairing::milliseconds() - days * 86_400_000;
    let ids: Vec<String> = db
        .prepare("SELECT id FROM file_trash WHERE removed_at<?1 LIMIT 500")
        .and_then(|mut stmt| {
            let rows = stmt.query_map([cutoff], |row| row.get::<_, String>(0))?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        })
        .unwrap_or_default();
    if ids.is_empty() {
        return;
    }
    let trash_root = settings.root.join(".unispace").join("trash");
    for id in ids {
        if Uuid::parse_str(&id).is_err() {
            continue;
        }
        let path = trash_root.join(&id);
        if path.is_dir() {
            let _ = fs::remove_dir_all(&path);
        } else {
            let _ = fs::remove_file(&path);
        }
        let _ = db.execute("DELETE FROM file_trash WHERE id=?1", [id]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spaces_open_a_fresh_host_and_its_trash() {
        let base = std::env::temp_dir().join(format!("unispace-fresh-host-{}", Uuid::new_v4()));
        fs::create_dir(&base).unwrap();
        let root = base.canonicalize().unwrap();
        let settings = crate::store::save(
            &root.join("app-data"),
            &root,
            crate::store::SetupInput {
                root: root.clone(),
                name: "Test PC".into(),
                username: "owner".into(),
                password: "test-password".into(),
                shared: None,
                autostart: false,
            },
        )
        .unwrap();
        let spaces = Spaces::open(&settings, Uuid::new_v4().to_string(), true).unwrap();
        assert!(spaces.mount("personal", false).unwrap().root.is_dir());
        assert!(spaces.trash_root().unwrap().is_dir());
        drop(spaces);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn opening_spaces_waits_for_a_concurrent_writer() {
        use std::{sync::mpsc, thread, time::Duration};

        let base = std::env::temp_dir().join(format!("unispace-spaces-wal-{}", Uuid::new_v4()));
        fs::create_dir_all(base.join(".unispace")).unwrap();
        let root = base.canonicalize().unwrap();
        let mut db = Connection::open(root.join(".unispace/db.sqlite")).unwrap();
        db.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE fixture (id INTEGER);")
            .unwrap();
        let settings = Settings {
            root,
            name: "Test PC".into(),
            username: "owner".into(),
            shared: None,
            autostart: false,
            server_id: Uuid::new_v4().to_string(),
        };
        drop(Spaces::open(&settings, Uuid::new_v4().to_string(), true).unwrap());

        let write = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .unwrap();
        write.execute("INSERT INTO fixture VALUES (1)", []).unwrap();
        let (started, running) = mpsc::channel();
        let (finished, result) = mpsc::channel();
        let reader = thread::spawn(move || {
            started.send(()).unwrap();
            finished
                .send(Spaces::open(&settings, Uuid::new_v4().to_string(), true).map(drop))
                .unwrap();
        });
        running.recv_timeout(Duration::from_secs(1)).unwrap();
        let while_locked = result.recv_timeout(Duration::from_millis(150));
        write.commit().unwrap();
        assert!(matches!(while_locked, Err(mpsc::RecvTimeoutError::Timeout)));
        result.recv_timeout(Duration::from_secs(2)).unwrap().unwrap();
        reader.join().unwrap();
        drop(db);
        assert!(base.starts_with(std::env::temp_dir()));
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn spaces_enforce_permissions_and_restore_without_overwriting() {
        let base = std::env::temp_dir().join(format!("unispace-files-{}", Uuid::new_v4()));
        let root = base.join("data");
        let shared = base.join("external");
        fs::create_dir_all(root.join(".unispace")).unwrap();
        fs::create_dir(&shared).unwrap();
        fs::write(shared.join("original.txt"), "original").unwrap();
        Connection::open(root.join(".unispace/db.sqlite")).unwrap();
        let settings = Settings {
            root: root.canonicalize().unwrap(),
            name: "Test PC".into(),
            username: "owner".into(),
            shared: None,
            autostart: false,
            server_id: Uuid::new_v4().to_string(),
        };
        let admin = Spaces::open(&settings, Uuid::new_v4().to_string(), true).unwrap();
        let member = Spaces::open(&settings, Uuid::new_v4().to_string(), false).unwrap();
        admin.add("示例目录", &shared, true).unwrap();
        assert_eq!(admin.admin_list().unwrap()[0]["readOnly"], true);
        let mount = admin.external().unwrap().pop().unwrap();
        assert!(mount.read_only);
        assert_eq!(
            admin.mount(&mount.id, true).err().unwrap().0,
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            member.mount(&mount.id, false).err().unwrap().0,
            StatusCode::FORBIDDEN
        );
        admin.remove(&mount.id).unwrap();
        assert_eq!(
            fs::read_to_string(shared.join("original.txt")).unwrap(),
            "original"
        );

        let own = admin.mount("personal", true).unwrap().root;
        assert_ne!(own, member.mount("personal", true).unwrap().root);
        admin
            .mkdir(Create {
                mount_id: "personal".into(),
                path: String::new(),
                name: "周末".into(),
            })
            .unwrap();
        let folder = own.join("周末");
        fs::write(folder.join("相册.txt"), "first").unwrap();
        admin
            .rename(Rename {
                mount_id: "personal".into(),
                path: "周末/相册.txt".into(),
                new_name: "照片.txt".into(),
            })
            .unwrap();
        let result = admin
            .list(ListQuery {
                mount_id: "personal".into(),
                path: "周末".into(),
                page: None,
                sort: None,
                order: None,
            })
            .unwrap();
        assert_eq!(result["items"][0]["name"], "照片.txt");
        let hits = admin
            .search(SearchQuery {
                mount_id: "personal".into(),
                q: "照片".into(),
                kind: Some("doc".into()),
            })
            .unwrap();
        assert_eq!(hits["items"][0]["relativePath"], "周末/照片.txt");
        assert_eq!(hits["truncated"], false);
        let other = member
            .search(SearchQuery {
                mount_id: "personal".into(),
                q: "照片".into(),
                kind: None,
            })
            .unwrap();
        assert_eq!(other["items"], json!([]));
        assert_eq!(
            member
                .search(SearchQuery {
                    mount_id: mount.id.clone(),
                    q: "original".into(),
                    kind: None,
                })
                .unwrap_err()
                .0,
            StatusCode::FORBIDDEN
        );
        let result = admin
            .trash(Delete {
                mount_id: "personal".into(),
                paths: vec!["周末/照片.txt".into()],
            })
            .unwrap();
        let id = result["ids"][0].as_str().unwrap();
        assert!(!folder.join("照片.txt").exists());
        assert_eq!(admin.trash_list().unwrap()[0]["id"], id);
        assert_eq!(member.restore(id).unwrap_err().0, StatusCode::FORBIDDEN);
        fs::write(folder.join("照片.txt"), "replacement").unwrap();
        let restored = admin.restore(id).unwrap();
        assert_eq!(
            fs::read_to_string(folder.join(restored["name"].as_str().unwrap())).unwrap(),
            "first"
        );
        assert_eq!(
            fs::read_to_string(folder.join("照片.txt")).unwrap(),
            "replacement"
        );
        assert_eq!(admin.trash_list().unwrap(), json!([]));
        drop(admin);
        drop(member);
        assert!(base.starts_with(std::env::temp_dir()));
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn sensitive_directories_are_rejected() {
        let base = std::env::temp_dir().join(format!("unispace-sensitive-{}", Uuid::new_v4()));
        let root = base.join("data");
        fs::create_dir_all(root.join(".unispace")).unwrap();
        Connection::open(root.join(".unispace/db.sqlite")).unwrap();
        let settings = Settings {
            root: root.canonicalize().unwrap(),
            name: "Test PC".into(),
            username: "owner".into(),
            shared: None,
            autostart: false,
            server_id: Uuid::new_v4().to_string(),
        };
        let admin = Spaces::open(&settings, Uuid::new_v4().to_string(), true).unwrap();
        assert_eq!(
            admin.add("数据目录", &settings.root, true).err().unwrap().1,
            "SENSITIVE_DIR"
        );
        #[cfg(windows)]
        {
            assert_eq!(
                admin
                    .add("系统目录", Path::new(r"C:\Windows"), true)
                    .err()
                    .unwrap()
                    .1,
                "SENSITIVE_DIR"
            );
            assert_eq!(
                admin
                    .add("磁盘根目录", Path::new(r"C:\"), true)
                    .err()
                    .unwrap()
                    .1,
                "SENSITIVE_DIR"
            );
        }
        drop(admin);
        assert!(base.starts_with(std::env::temp_dir()));
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn recent_lists_track_views_and_filter_categories() {
        let base = std::env::temp_dir().join(format!("unispace-recent-{}", Uuid::new_v4()));
        let root = base.join("data");
        fs::create_dir_all(root.join(".unispace")).unwrap();
        Connection::open(root.join(".unispace/db.sqlite")).unwrap();
        let settings = Settings {
            root: root.canonicalize().unwrap(),
            name: "Test PC".into(),
            username: "owner".into(),
            shared: None,
            autostart: false,
            server_id: Uuid::new_v4().to_string(),
        };
        let admin = Spaces::open(&settings, Uuid::new_v4().to_string(), true).unwrap();
        let own = admin.mount("personal", true).unwrap().root;
        fs::create_dir(own.join("相册")).unwrap();
        fs::write(own.join("相册/湖边.jpg"), "image").unwrap();
        fs::write(own.join("相册/说明.txt"), "text").unwrap();
        fs::write(own.join("片段.mp4"), "video").unwrap();
        admin
            .preview(ListQuery {
                mount_id: "personal".into(),
                path: "相册/说明.txt".into(),
                page: None,
                sort: None,
                order: None,
            })
            .unwrap();
        let views = admin.recent_views(10).unwrap();
        assert_eq!(views["items"].as_array().unwrap().len(), 1);
        assert_eq!(views["items"][0]["relativePath"], "相册/说明.txt");
        assert_eq!(views["items"][0]["kind"], "doc");
        assert_eq!(views["items"][0]["mountId"], "personal");
        let images = admin
            .recent(RecentQuery {
                mount_id: "personal".into(),
                kind: Some("image".into()),
                limit: None,
            })
            .unwrap();
        assert_eq!(images["items"].as_array().unwrap().len(), 1);
        assert_eq!(images["items"][0]["relativePath"], "相册/湖边.jpg");
        let all = admin
            .recent(RecentQuery {
                mount_id: "personal".into(),
                kind: None,
                limit: Some(2),
            })
            .unwrap();
        assert_eq!(all["items"].as_array().unwrap().len(), 2);
        assert_eq!(
            admin
                .recent(RecentQuery {
                    mount_id: "personal".into(),
                    kind: Some("unknown".into()),
                    limit: None,
                })
                .unwrap_err()
                .0,
            StatusCode::BAD_REQUEST
        );
        let member = Spaces::open(&settings, Uuid::new_v4().to_string(), false).unwrap();
        assert_eq!(member.recent_views(10).unwrap()["items"], json!([]));
        drop(admin);
        drop(member);
        assert!(base.starts_with(&std::env::temp_dir()));
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn paths_reject_parent_absolute_and_windows_special_names() {
        for path in [
            "../folder",
            "folder/../file",
            "/folder",
            "C:/folder",
            "folder\\file",
            "folder//file",
            "folder/NUL.txt",
            "folder/file:stream",
            "folder/file. ",
        ] {
            assert_eq!(
                existing(Path::new("unused"), path).unwrap_err().0,
                StatusCode::BAD_REQUEST
            );
        }
    }
}
