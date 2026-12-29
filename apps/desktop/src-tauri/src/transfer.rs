use crate::{
    pairing::{error, ApiError, Pairing, Reply},
    spaces::{existing, move_no_replace, segment, FileError, Spaces},
};
use axum::{
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{header, HeaderMap, Response, StatusCode},
    routing::{get, post, put},
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::json;
use std::{
    fs::{self, File, OpenOptions},
    io::{Seek, SeekFrom, Write},
    path::PathBuf,
};
use uuid::Uuid;

const CHUNK: u64 = 4 * 1024 * 1024;
const LIMIT: u64 = 200_000_000_000;
const DAY: i64 = 86_400_000;
fn storage(_: impl std::fmt::Debug) -> ApiError {
    error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "STORAGE",
        "无法读写传输数据。",
    )
}
fn invalid() -> ApiError {
    error(
        StatusCode::BAD_REQUEST,
        "INVALID_TRANSFER",
        "传输参数无效。",
    )
}
fn conflict(msg: &str) -> ApiError {
    error(StatusCode::CONFLICT, "TRANSFER_CONFLICT", msg)
}
fn missing() -> ApiError {
    error(
        StatusCode::NOT_FOUND,
        "TRANSFER_NOT_FOUND",
        "传输不存在或已过期。",
    )
}
fn timestamp() -> i64 {
    crate::pairing::milliseconds()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Init {
    pub(crate) mount_id: String,
    pub(crate) path: String,
    pub(crate) name: String,
    pub(crate) size: u64,
    pub(crate) sha256: Option<String>,
    pub(crate) chunk_size: Option<u64>,
}
#[derive(Deserialize)]
struct Offset {
    offset: u64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Download {
    mount_id: String,
    path: String,
}
struct Upload {
    mount: String,
    path: String,
    name: String,
    size: u64,
    chunk: u64,
    status: String,
    sha: Option<String>,
}
pub(crate) struct Store {
    pub(crate) db: Connection,
    root: PathBuf,
    spaces: Spaces,
    owner: String,
    settings: crate::store::Settings,
}
impl Store {
    fn open(pairing: Pairing, headers: &HeaderMap) -> Result<Self, ApiError> {
        let (owner, admin) = pairing.file_access(headers)?;
        Self::for_owner(&pairing.settings, owner, admin)
    }

    pub(crate) fn for_owner(
        settings: &crate::store::Settings,
        owner: String,
        admin: bool,
    ) -> Result<Self, ApiError> {
        let spaces = Spaces::open(settings, owner.clone(), admin)?;
        let (db, root) = open_uploads(settings)?;
        Ok(Self {
            db,
            root,
            spaces,
            owner,
            settings: settings.clone(),
        })
    }

    fn target(&self, mount: &str, path: &str, name: &str) -> Result<PathBuf, ApiError> {
        segment(name)?;
        let root = self.spaces.mount(mount, true)?.root;
        let parent = existing(&root, path)?;
        if !parent.is_dir() {
            return Err(invalid());
        }
        Ok(parent.join(name))
    }
    pub(crate) fn purge(&self) -> Result<(), ApiError> {
        let tx = self.db.unchecked_transaction().map_err(storage)?;
        let mut stmt = tx
            .prepare("SELECT id FROM uploads WHERE status!='done' AND updated<?1 LIMIT 64")
            .map_err(storage)?;
        let ids = stmt
            .query_map([timestamp() - DAY], |r| r.get::<_, String>(0))
            .map_err(storage)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(storage)?;
        drop(stmt);
        for id in ids {
            if Uuid::parse_str(&id).is_err() {
                continue;
            }
            match fs::remove_file(self.part(&id)) {
                Ok(()) => (),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
                Err(_) => continue,
            };
            tx.execute("DELETE FROM uploads WHERE id=?1", [id])
                .map_err(storage)?;
        }
        tx.commit().map_err(storage)
    }
    pub(crate) fn part(&self, id: &str) -> PathBuf {
        self.root.join(format!("{id}.part"))
    }
    fn lookup(&self, id: &str) -> Result<Upload, ApiError> {
        if Uuid::parse_str(id).is_err() {
            return Err(missing());
        }
        self.db.query_row("SELECT mount,path,name,size,chunk,status,sha FROM uploads WHERE id=?1 AND owner=?2 AND (status='done' OR updated>=?3)",params![id,self.owner,timestamp()-DAY],|r|Ok(Upload{mount:r.get(0)?,path:r.get(1)?,name:r.get(2)?,size:r.get(3)?,chunk:r.get(4)?,status:r.get(5)?,sha:r.get(6)?})).optional().map_err(storage)?.ok_or_else(missing)
    }
    fn init(&self, mut input: Init) -> Reply {
        if input.size > LIMIT
            || input
                .sha256
                .as_ref()
                .is_some_and(|s| s.len() != 64 || !s.bytes().all(|b| b.is_ascii_hexdigit()))
        {
            return Err(invalid());
        }
        input.name = input
            .name
            .chars()
            .map(|c| {
                if c.is_control() || "\\/:*?\"<>|".contains(c) {
                    '_'
                } else {
                    c
                }
            })
            .collect::<String>()
            .trim_end_matches([' ', '.'])
            .to_owned();
        self.purge()?;
        self.create_upload(input)
    }

    pub(crate) fn create_upload(&self, input: Init) -> Reply {
        if input.size > LIMIT {
            return Err(invalid());
        }
        let target = self.target(&input.mount_id, &input.path, &input.name)?;
        match fs::symlink_metadata(&target) {
            Ok(_) => return Err(conflict("目标位置已有同名文件。")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(e) => return Err(storage(e)),
        }
        let chunk = input.chunk_size.unwrap_or(CHUNK);
        if !(256 * 1024..=CHUNK).contains(&chunk) {
            return Err(invalid());
        }
        let id = Uuid::new_v4().to_string();
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(self.part(&id))
            .map_err(storage)?;
        drop(file);
        if let Err(e) = self.db.execute(
            "INSERT INTO uploads VALUES (?1,?2,?3,?4,?5,?6,?7,'queued',?8,?9)",
            params![
                id,
                self.owner,
                input.mount_id,
                input.path,
                input.name,
                input.size,
                chunk,
                input.sha256,
                timestamp()
            ],
        ) {
            let _ = fs::remove_file(self.part(&id));
            return Err(storage(e));
        }
        Ok(Json(
            json!({"uploadId":id,"chunkSize":chunk,"offset":0,"instant":false}),
        ))
    }
    fn status(&self, id: &str) -> Reply {
        let upload = self.lookup(id)?;
        let mut stmt = self
            .db
            .prepare("SELECT offset FROM upload_offsets WHERE id=?1 ORDER BY offset")
            .map_err(storage)?;
        let received = stmt
            .query_map([id], |r| r.get::<_, u64>(0))
            .map_err(storage)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(storage)?;
        Ok(Json(
            json!({"received":received,"total":upload.size,"status":upload.status,"chunkSize":upload.chunk}),
        ))
    }
    fn chunk(&self, id: &str, offset: u64, body: Bytes, declared: Option<u64>) -> Reply {
        let tx = rusqlite::Transaction::new_unchecked(
            &self.db,
            rusqlite::TransactionBehavior::Immediate,
        )
        .map_err(storage)?;
        let u = self.lookup(id)?;
        if matches!(u.status.as_str(), "paused" | "host_paused") {
            return Err(error(
                StatusCode::CONFLICT,
                "TRANSFER_PAUSED",
                "电脑已暂停此传输。",
            ));
        }
        if !matches!(u.status.as_str(), "queued" | "running") {
            return Err(conflict("请先继续传输。"));
        }
        self.target(&u.mount, &u.path, &u.name)?;
        if offset >= u.size
            || offset % u.chunk != 0
            || declared != Some(body.len() as u64)
            || (body.len() as u64) != (u.size - offset).min(u.chunk)
        {
            return Err(invalid());
        }
        if !tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM upload_offsets WHERE id=?1 AND offset=?2)",
                params![id, offset],
                |r| r.get::<_, bool>(0),
            )
            .map_err(storage)?
        {
            let path = existing(&self.root, &format!("{id}.part"))?;
            let mut file = OpenOptions::new().write(true).open(path).map_err(storage)?;
            file.seek(SeekFrom::Start(offset)).map_err(storage)?;
            file.write_all(&body).map_err(storage)?;
            file.sync_data().map_err(storage)?;
            tx.execute(
                "INSERT INTO upload_offsets VALUES (?1,?2,?3)",
                params![id, offset, body.len()],
            )
            .map_err(storage)?;
        }
        tx.execute(
            "UPDATE uploads SET status='running',updated=?1 WHERE id=?2",
            params![timestamp(), id],
        )
        .map_err(storage)?;
        tx.commit().map_err(storage)?;
        Ok(Json(json!({"offset":offset})))
    }
    fn complete(&self, id: &str) -> Reply {
        let tx = rusqlite::Transaction::new_unchecked(
            &self.db,
            rusqlite::TransactionBehavior::Immediate,
        )
        .map_err(storage)?;
        let u = self.lookup(id)?;
        if u.status == "done" {
            return Ok(Json(json!({"fileId":id})));
        }
        if matches!(u.status.as_str(), "paused" | "host_paused") {
            return Err(error(
                StatusCode::CONFLICT,
                "TRANSFER_PAUSED",
                "电脑已暂停此传输。",
            ));
        }
        if !matches!(u.status.as_str(), "running" | "queued") {
            return Err(conflict("请先继续传输。"));
        }
        let bytes: u64 = tx
            .query_row(
                "SELECT COALESCE(SUM(size),0) FROM upload_offsets WHERE id=?1",
                [id],
                |r| r.get(0),
            )
            .map_err(storage)?;
        if bytes != u.size {
            return Err(conflict("还有分片尚未收到。"));
        }
        let part = existing(&self.root, &format!("{id}.part"))?;
        let target = self.target(&u.mount, &u.path, &u.name)?;
        let mut file = File::open(&part).map_err(storage)?;
        if file.metadata().map_err(storage)?.len() != u.size {
            return Err(invalid());
        }
        if let Some(expected) = u.sha {
            use sha2::{Digest, Sha256};
            let mut hash = Sha256::new();
            std::io::copy(&mut file, &mut hash).map_err(storage)?;
            if !format!("{:x}", hash.finalize()).eq_ignore_ascii_case(&expected) {
                return Err(conflict("文件校验失败。"));
            }
        }
        drop(file);
        tx.execute(
            "UPDATE uploads SET status='done',updated=?1 WHERE id=?2",
            params![timestamp(), id],
        )
        .map_err(storage)?;
        move_completed_upload(&part, &target)?;
        {
            let rel = if u.path.is_empty() {
                u.name.clone()
            } else {
                format!("{}/{}", u.path, u.name)
            };
            crate::exif::store_meta(&self.settings, &self.owner, &u.mount, &rel, &target);
        }
        if let Err(e) = tx.commit() {
            let _ = move_no_replace(&target, &part);
            return Err(storage(e));
        }
        Ok(Json(json!({"fileId":id})))
    }
    fn tasks(&self) -> Reply {
        Ok(Json(list_tasks(&self.db, Some(&self.owner))?))
    }

    fn control(&self, id: &str, action: &str, host: bool) -> Reply {
        let tx = rusqlite::Transaction::new_unchecked(
            &self.db,
            rusqlite::TransactionBehavior::Immediate,
        )
        .map_err(storage)?;
        let u = self.lookup(id)?;
        if u.status == "done" {
            return Err(conflict("传输已经完成。"));
        }
        if u.status == "host_paused" && !host && action != "cancel" {
            return Err(error(
                StatusCode::CONFLICT,
                "TRANSFER_PAUSED",
                "电脑已暂停此传输。请先在电脑上允许继续。",
            ));
        }
        match action {
            "pause" | "resume" | "retry" => {
                tx.execute(
                    "UPDATE uploads SET status=?1,updated=?2 WHERE id=?3",
                    params![
                        if action == "pause" && host {
                            "host_paused"
                        } else if action == "pause" {
                            "paused"
                        } else {
                            "queued"
                        },
                        timestamp(),
                        id
                    ],
                )
                .map_err(storage)?;
            }
            "cancel" => {
                match fs::remove_file(self.part(id)) {
                    Ok(()) => (),
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
                    Err(e) => return Err(storage(e)),
                };
                tx.execute("DELETE FROM uploads WHERE id=?1", [id])
                    .map_err(storage)?;
            }
            _ => return Err(invalid()),
        }
        tx.commit().map_err(storage)?;
        Ok(Json(json!({"ok":true})))
    }
}

fn move_completed_upload(part: &std::path::Path, target: &std::path::Path) -> Result<(), ApiError> {
    match move_no_replace(part, target) {
        Ok(()) => Ok(()),
        Err(error) if error.code() == "CROSS_VOLUME" => {
            let parent = target
                .parent()
                .ok_or_else(|| conflict("目标目录无效。"))?;
            let name = target
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or_else(|| conflict("目标文件名无效。"))?;
            let temporary = parent.join(format!(
                ".unispace-upload-{}-{}.part",
                name,
                uuid::Uuid::new_v4()
            ));
            let copy_result = (|| -> Result<(), std::io::Error> {
                let mut source = File::open(part)?;
                let mut destination = OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&temporary)?;
                std::io::copy(&mut source, &mut destination)?;
                destination.sync_data()?;
                Ok(())
            })();
            if let Err(error) = copy_result {
                let _ = fs::remove_file(&temporary);
                return Err(storage(error));
            }
            match move_no_replace(&temporary, target) {
                Ok(()) => {
                    let _ = fs::remove_file(part);
                    Ok(())
                }
                Err(error) => {
                    let _ = fs::remove_file(&temporary);
                    Err(error.into())
                }
            }
        }
        Err(error) => Err(error.into()),
    }
}

pub(crate) fn open_uploads(
    settings: &crate::store::Settings,
) -> Result<(Connection, PathBuf), ApiError> {
    let root = existing(&settings.root, ".unispace")?;
    let db = Connection::open(existing(&root, "db.sqlite")?).map_err(storage)?;
    db.busy_timeout(std::time::Duration::from_secs(4))
        .map_err(storage)?;
    db.execute_batch("PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS uploads(id TEXT PRIMARY KEY,owner TEXT NOT NULL,mount TEXT NOT NULL,path TEXT NOT NULL,name TEXT NOT NULL,size INTEGER NOT NULL,chunk INTEGER NOT NULL,status TEXT NOT NULL,sha TEXT,updated INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS upload_offsets(id TEXT NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,offset INTEGER NOT NULL,size INTEGER NOT NULL,PRIMARY KEY(id,offset));").map_err(storage)?;
    Ok((db, crate::spaces::ensure_dir(&root, "uploads")?))
}

fn list_tasks(db: &Connection, owner: Option<&str>) -> Result<serde_json::Value, ApiError> {
    let mut stmt = db.prepare(
        "SELECT uploads.id,name,size,status,updated,
                (SELECT COALESCE(SUM(size),0) FROM upload_offsets WHERE upload_offsets.id=uploads.id)
         FROM uploads WHERE (?1 IS NULL OR owner=?1) AND (status='done' OR updated>=?2)
         ORDER BY updated DESC LIMIT 100"
    ).map_err(storage)?;
    let items = stmt.query_map(params![owner, timestamp()-DAY], |row| Ok(json!({
        "id":row.get::<_,String>(0)?, "name":row.get::<_,String>(1)?, "size":row.get::<_,u64>(2)?,
        "status":row.get::<_,String>(3)?, "updated":row.get::<_,i64>(4)?, "transferred":row.get::<_,u64>(5)?,
        "direction":"upload"
    }))).map_err(storage)?.collect::<Result<Vec<_>,_>>().map_err(storage)?;
    Ok(json!({"items":items}))
}

fn local_error(error: ApiError) -> String {
    error.1 .0["error"]["message"]
        .as_str()
        .unwrap_or("无法读取传输任务。")
        .to_owned()
}

pub(crate) fn host_tasks(settings: &crate::store::Settings) -> Result<serde_json::Value, String> {
    let (db, _) = open_uploads(settings).map_err(local_error)?;
    list_tasks(&db, None).map_err(local_error)
}

pub(crate) fn host_control(
    settings: &crate::store::Settings,
    id: &str,
    action: &str,
) -> Result<(), String> {
    if !matches!(action, "pause" | "resume") {
        return Err("未知的任务操作。".into());
    }
    let (db, _) = open_uploads(settings).map_err(local_error)?;
    let owner: String = db
        .query_row("SELECT owner FROM uploads WHERE id=?1", [id], |row| {
            row.get(0)
        })
        .optional()
        .map_err(|error| local_error(storage(error)))?
        .ok_or_else(|| local_error(missing()))?;
    let _ = Store::for_owner(settings, owner, true)
        .map_err(local_error)?
        .control(id, action, true)
        .map_err(local_error)?;
    Ok(())
}

pub(crate) fn byte_range(value: Option<&str>, size: u64) -> Option<(u64, u64, bool)> {
    let Some(value) = value else {
        return Some((0, size, false));
    };
    let (a, b) = value.strip_prefix("bytes=")?.split_once('-')?;
    if size == 0 || b.contains(',') {
        return None;
    }
    if a.is_empty() {
        let suffix = b.parse::<u64>().ok()?.min(size);
        return (suffix > 0).then_some((size - suffix, size, true));
    }
    let start = a.parse::<u64>().ok()?;
    let end = if b.is_empty() {
        size
    } else {
        b.parse::<u64>().ok()?.saturating_add(1).min(size)
    };
    (start < end).then_some((start, end, true))
}
async fn download(State(p): State<Pairing>, headers: HeaderMap, Query(q): Query<Download>) -> Result<Response<Body>, ApiError> {
    serve_download(p, headers, q, false).await
}

async fn media(State(p): State<Pairing>, headers: HeaderMap, Query(q): Query<Download>) -> Result<Response<Body>, ApiError> {
    serve_download(p, headers, q, true).await
}

async fn serve_download(p: Pairing, headers: HeaderMap, q: Download, media: bool) -> Result<Response<Body>, ApiError> {
    let (file, name, mime, headers) = tokio::task::spawn_blocking(move || {
        let (user, admin) = p.file_access(&headers)?;
        let spaces = Spaces::open(&p.settings, user, admin)?;
        let mount = spaces.mount(&q.mount_id, false)?;
        let path = existing(&mount.root, &q.path)?;
        let mime = if media { crate::media::inline_mime(&path).ok_or_else(invalid)? } else { "application/octet-stream" };
        let file = File::open(&path).map_err(|e| ApiError::from(FileError::from(e)))?;
        if !file.metadata().map_err(storage)?.is_file() {
            return Err(invalid());
        }
        if media && headers.get(header::RANGE).and_then(|value| value.to_str().ok()).is_none_or(|value| value.starts_with("bytes=0-")) {
            let _ = spaces.record_view(&mount.id, &q.path);
        }
        let name = path.file_name().ok_or_else(invalid)?.to_string_lossy().into_owned();
        Ok((file, name, mime, headers))
    })
    .await
    .map_err(storage)??;
    file_response(file, name, mime, !media, &headers).await
}

pub(crate) async fn file_response(file: File, name: String, mime: &'static str, attachment: bool, headers: &HeaderMap) -> Result<Response<Body>, ApiError> {
    use std::os::windows::fs::MetadataExt;
    let meta = file.metadata().map_err(storage)?;
    let size = meta.len();
    let etag = format!("\"{:x}-{:x}-{:x}\"", meta.creation_time(), meta.last_write_time(), size);
    let range_header = headers.get(header::RANGE).map(|h| h.to_str().unwrap_or("invalid"));
    let if_range = headers.get(header::IF_RANGE).and_then(|h| h.to_str().ok());
    let Some((start, end, partial)) = byte_range(range_header.filter(|_| if_range.is_none_or(|tag| tag == etag)), size) else {
        return Response::builder()
            .status(416)
            .header(header::CONTENT_RANGE, format!("bytes */{size}"))
            .header(header::ACCEPT_RANGES, "bytes")
            .body(Body::empty())
            .map_err(storage);
    };
    use tokio::io::{AsyncReadExt, AsyncSeekExt};
    let mut file = tokio::fs::File::from_std(file);
    file.seek(SeekFrom::Start(start)).await.map_err(storage)?;
    let disposition = if attachment {
        let name = percent_encoding::utf8_percent_encode(&name, percent_encoding::NON_ALPHANUMERIC);
        format!("attachment; filename*=UTF-8''{name}")
    } else {
        "inline".into()
    };
    let mut response = Response::builder()
        .status(if partial { 206 } else { 200 })
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ETAG, etag)
        .header(header::CONTENT_LENGTH, end - start)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_DISPOSITION, disposition);
    if !attachment {
        response = response.header(header::CACHE_CONTROL, "private, no-store").header("X-Content-Type-Options", "nosniff");
    }
    if partial {
        response = response.header(header::CONTENT_RANGE, format!("bytes {start}-{}/{size}", end - 1));
    }
    response.body(Body::from_stream(tokio_util::io::ReaderStream::new(file.take(end - start)))).map_err(storage)
}

async fn run(p: Pairing, h: HeaderMap, op: impl FnOnce(Store) -> Reply + Send + 'static) -> Reply {
    tokio::task::spawn_blocking(move || op(Store::open(p, &h)?))
        .await
        .map_err(storage)?
}
pub fn routes() -> Router<Pairing> {
    Router::new()
        .route(
            "/upload/init",
            post(
                |State(p): State<Pairing>, h: HeaderMap, Json(q): Json<Init>| {
                    run(p, h, move |s| s.init(q))
                },
            ),
        )
        .route(
            "/upload/{id}",
            get(
                |State(p): State<Pairing>, h: HeaderMap, Path(id): Path<String>| {
                    run(p, h, move |s| s.status(&id))
                },
            ),
        )
        .route(
            "/upload/{id}/chunk",
            put(
                |State(p): State<Pairing>,
                 Path(id): Path<String>,
                 Query(q): Query<Offset>,
                 h: HeaderMap,
                 body: Bytes| {
                    let length = h
                        .get(header::CONTENT_LENGTH)
                        .and_then(|v| v.to_str().ok())
                        .and_then(|v| v.parse().ok());
                    run(p, h, move |s| s.chunk(&id, q.offset, body, length))
                },
            )
            .layer(DefaultBodyLimit::max(CHUNK as usize)),
        )
        .route(
            "/upload/{id}/complete",
            post(
                |State(p): State<Pairing>, h: HeaderMap, Path(id): Path<String>| {
                    run(p, h, move |s| s.complete(&id))
                },
            ),
        )
        .route(
            "/transfer/tasks",
            get(|State(p): State<Pairing>, h: HeaderMap| run(p, h, |s| s.tasks())),
        )
        .route(
            "/transfer/tasks/{id}/{action}",
            post(
                |State(p): State<Pairing>,
                 h: HeaderMap,
                 Path((id, action)): Path<(String, String)>| {
                    run(p, h, move |s| s.control(&id, &action, false))
                },
            ),
        )
        .route("/fs/download", get(download))
        .route("/fs/media", get(media))
}

#[cfg(test)]
mod tests {
    use super::byte_range;
    #[test]
    fn host_pause_preserves_offsets_until_host_releases_it() {
        use super::*;
        let base = std::env::temp_dir().join(format!("unispace-pause-{}", Uuid::new_v4()));
        fs::create_dir(&base).unwrap();
        let root = base.canonicalize().unwrap();
        fs::create_dir(root.join(".unispace")).unwrap();
        Connection::open(root.join(".unispace/db.sqlite")).unwrap();
        let settings = crate::store::Settings {
            root: root.clone(),
            name: "Test PC".into(),
            username: "owner".into(),
            shared: None,
            autostart: false,
            server_id: Uuid::new_v4().to_string(),
        };
        let owner = Uuid::new_v4().to_string();
        let store = Store::for_owner(&settings, owner, true).unwrap();
        let block = 256 * 1024;
        let contents = Bytes::from(vec![17; block]);
        let init = store
            .init(Init {
                mount_id: "shared".into(),
                path: String::new(),
                name: "pause.bin".into(),
                size: block as u64 + 1,
                sha256: None,
                chunk_size: Some(block as u64),
            })
            .unwrap();
        let id = init.0["uploadId"].as_str().unwrap();
        let _ = store.chunk(id, 0, contents, Some(block as u64)).unwrap();
        host_control(&settings, id, "pause").unwrap();
        assert_eq!(
            host_tasks(&settings).unwrap()["items"][0]["status"],
            "host_paused"
        );
        let error = store.control(id, "resume", false).unwrap_err();
        assert_eq!(error.1 .0["error"]["code"], "TRANSFER_PAUSED");
        let pending = store.status(id).unwrap().0;
        assert_eq!(pending["received"], json!([0]));
        assert_eq!(pending["status"], "host_paused");
        assert!(store
            .chunk(id, block as u64, Bytes::from_static(b"!"), Some(1))
            .is_err());
        host_control(&settings, id, "resume").unwrap();
        let _ = store
            .chunk(id, block as u64, Bytes::from_static(b"!"), Some(1))
            .unwrap();
        let _ = store.complete(id).unwrap();
        let result = fs::read(root.join("shared/pause.bin")).unwrap();
        assert_eq!(&result[..block], vec![17; block]);
        assert_eq!(result[block], b'!');
        assert_eq!(host_tasks(&settings).unwrap()["items"][0]["status"], "done");
        drop(store);
        assert!(base.starts_with(std::env::temp_dir()));
        fs::remove_dir_all(base).unwrap();
    }
    #[tokio::test]
    async fn media_responses_stream_the_requested_bytes() {
        use super::*;
        let path = std::env::temp_dir().join(format!("unispace-media-{}.mp4", Uuid::new_v4()));
        fs::write(&path, b"0123456789").unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(header::RANGE, "bytes=4-6".parse().unwrap());
        let response = file_response(File::open(&path).unwrap(), String::new(), "video/mp4", false, &headers).await.unwrap();
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes 4-6/10");
        assert_eq!(response.headers()[header::CONTENT_TYPE], "video/mp4");
        assert_eq!(response.headers()[header::CONTENT_DISPOSITION], "inline");
        assert_eq!(axum::body::to_bytes(response.into_body(), 10).await.unwrap(), "456");
        headers.insert(header::RANGE, "bytes=20-".parse().unwrap());
        let response = file_response(File::open(&path).unwrap(), String::new(), "video/mp4", false, &headers).await.unwrap();
        assert_eq!(response.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes */10");
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn single_range_including_suffix_bounds() {
        assert_eq!(byte_range(None, 0), Some((0, 0, false)));
        assert_eq!(byte_range(Some("bytes=-3"), 10), Some((7, 10, true)));
        assert_eq!(byte_range(Some("bytes=4-42"), 10), Some((4, 10, true)));
        assert_eq!(byte_range(Some("bytes=10-"), 10), None);
        assert_eq!(byte_range(Some("bytes=1-2,4-8"), 10), None);
    }
}
