use crate::{
    pairing::{error, ApiError, Pairing, Reply},
    spaces::{ensure_dir, segment, Spaces},
    store::Settings,
    transfer::{self, Init, Store},
};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path as FsPath;
use uuid::Uuid;

const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS backup_tasks (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, device TEXT NOT NULL, device_name TEXT NOT NULL,
        config TEXT NOT NULL, start_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS backup_device ON backup_tasks(owner,device);
    CREATE TABLE IF NOT EXISTS backup_assets (
        task TEXT NOT NULL REFERENCES backup_tasks(id), hash TEXT NOT NULL, upload TEXT,
        failed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(task,hash)
    );";

fn invalid() -> ApiError {
    error(
        StatusCode::BAD_REQUEST,
        "INVALID_BACKUP",
        "请检查备份目录和参数。",
    )
}
fn storage(_: impl std::fmt::Debug) -> ApiError {
    error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "BACKUP_STORAGE",
        "电脑无法读写备份记录。",
    )
}
fn missing() -> ApiError {
    error(
        StatusCode::NOT_FOUND,
        "BACKUP_NOT_FOUND",
        "此设备上没有这项备份任务。",
    )
}
fn fingerprint(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Config {
    target: String,
    album: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    albums: Option<Vec<String>>,
    include_videos: bool,
    wifi_only: bool,
    charging_only: bool,
    new_only: bool,
    layout: Layout,
    enabled: bool,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Layout {
    Flat,
    Month,
    Day,
}
impl Config {
    fn validate(&self) -> Result<(), ApiError> {
        if self.target.len() > 1024
            || self.target.split('/').count() > 12
            || self
                .album
                .as_ref()
                .is_some_and(|a| a.is_empty() || a.len() > 256)
            || self.albums.as_ref().is_some_and(|albums| {
                albums.is_empty()
                    || albums.len() > 1024
                    || albums.iter().any(|id| id.is_empty() || id.len() > 256)
            })
        {
            return Err(invalid());
        }
        for part in self.target.split('/') {
            segment(part)?;
        }
        Ok(())
    }
}

struct Backup {
    store: Store,
    settings: Settings,
    owner: String,
    device: String,
    name: String,
}
impl Backup {
    fn open(pairing: Pairing, h: &HeaderMap) -> Result<Self, ApiError> {
        let (owner, admin, device, name) = pairing.device_access(h)?;
        Self::for_device(pairing.settings, owner, admin, device, name)
    }
    fn for_device(
        settings: Settings,
        owner: String,
        admin: bool,
        device: String,
        name: String,
    ) -> Result<Self, ApiError> {
        let store = Store::for_owner(&settings, owner.clone(), admin)?;
        store.db.execute_batch(SCHEMA).map_err(storage)?;
        Ok(Self {
            store,
            settings,
            owner,
            device,
            name,
        })
    }
    fn list(&self) -> Reply {
        Ok(Json(
            json!({"items": tasks(&self.store.db, Some(&self.owner))?, "deviceId": self.device, "supportsMultiAlbum": true}),
        ))
    }
    fn config(&self, id: &str) -> Result<Config, ApiError> {
        let text: String = self
            .store
            .db
            .query_row(
                "SELECT config FROM backup_tasks WHERE id=?1 AND owner=?2 AND device=?3",
                params![id, self.owner, self.device],
                |r| r.get(0),
            )
            .optional()
            .map_err(storage)?
            .ok_or_else(missing)?;
        serde_json::from_str(&text).map_err(storage)
    }
    fn save(&self, id: &str, mut config: Config) -> Reply {
        config.validate()?;
        if let Some(albums) = &mut config.albums {
            let mut seen = std::collections::HashSet::new();
            albums.retain(|album| seen.insert(album.clone()));
            // Older Android clients read only the first selected album.
            config.album = albums.first().cloned();
        }
        let id = if id == "new" {
            Uuid::new_v4().to_string()
        } else {
            self.config(id)?;
            id.to_owned()
        };
        self.store
            .db
            .execute(
                "INSERT INTO backup_tasks VALUES (?1,?2,?3,?4,?5,?6)
             ON CONFLICT(id) DO UPDATE SET config=excluded.config",
                params![
                    id,
                    self.owner,
                    self.device,
                    self.name,
                    serde_json::to_string(&config).map_err(storage)?,
                    crate::pairing::milliseconds()
                ],
            )
            .map_err(storage)?;
        Ok(Json(json!({"id": id})))
    }
    fn enabled(&self, id: &str) -> Result<Config, ApiError> {
        let config = self.config(id)?;
        if !config.enabled {
            return Err(error(
                StatusCode::CONFLICT,
                "BACKUP_DISABLED",
                "此备份已关闭。",
            ));
        }
        Ok(config)
    }
    fn completed(&self, hashes: Vec<String>) -> Reply {
        if hashes.len() > 500 || hashes.iter().any(|hash| !fingerprint(hash)) {
            return Err(invalid());
        }
        let mut query = self.store.db.prepare(
            "SELECT EXISTS(SELECT 1 FROM backup_tasks t
             JOIN backup_assets a ON a.task=t.id JOIN uploads u ON u.id=a.upload
             WHERE t.owner=?1 AND t.device=?2 AND a.hash=?3 AND u.status='done')",
        ).map_err(storage)?;
        let mut completed = Vec::new();
        for hash in hashes {
            if query.query_row(params![self.owner, self.device, hash], |row| row.get::<_, bool>(0)).map_err(storage)? {
                completed.push(hash);
            }
        }
        Ok(Json(json!({"completed": completed})))
    }

    fn check(&self, q: Check) -> Reply {
        self.enabled(&q.task_id)?;
        if q.hashes.len() > 500 || q.hashes.iter().any(|h| !fingerprint(h)) {
            return Err(invalid());
        }
        let tx = self.store.db.unchecked_transaction().map_err(storage)?;
        let mut missing = Vec::new();
        {
            let mut register = tx
                .prepare("INSERT OR IGNORE INTO backup_assets (task,hash) VALUES (?1,?2)")
                .map_err(storage)?;
            let mut completed = tx.prepare("SELECT EXISTS(SELECT 1 FROM backup_assets a JOIN uploads u ON u.id=a.upload WHERE a.task=?1 AND a.hash=?2 AND u.status='done')").map_err(storage)?;
            for hash in q.hashes {
                register
                    .execute(params![q.task_id, hash])
                    .map_err(storage)?;
                if !completed
                    .query_row(params![q.task_id, hash], |r| r.get::<_, bool>(0))
                    .map_err(storage)?
                {
                    missing.push(hash);
                }
            }
        }
        tx.commit().map_err(storage)?;
        Ok(Json(json!({"missing": missing})))
    }
    fn prepare(&self, q: Asset) -> Reply {
        if !fingerprint(&q.hash) {
            return Err(invalid());
        }
        segment(&q.name)?;
        let config = self.enabled(&q.task_id)?;
        let path = archive_path(&config, &q.date)?;
        self.store.purge()?;
        let personal = Spaces::open(&self.settings, self.owner.clone(), false)?
            .mount("personal", true)?
            .root;
        let mut directory = personal;
        for part in path.split('/') {
            directory = ensure_dir(&directory, part)?;
        }
        let tx = Transaction::new_unchecked(&self.store.db, TransactionBehavior::Immediate)
            .map_err(storage)?;
        let previous: Option<String> = tx
            .query_row(
                "SELECT u.id FROM backup_assets a JOIN uploads u ON u.id=a.upload
             WHERE a.task=?1 AND a.hash=?2 AND (u.status='done' OR u.updated>=?3)",
                params![
                    q.task_id,
                    q.hash,
                    crate::pairing::milliseconds() - 86_400_000
                ],
                |r| r.get(0),
            )
            .optional()
            .map_err(storage)?;
        if let Some(id) = previous {
            return Ok(Json(json!({"uploadId": id})));
        }
        let name = available_name(&tx, &self.owner, &directory, &path, &q.name)?;
        let created = self.store.create_upload(Init {
            mount_id: "personal".into(),
            path,
            name,
            size: q.size,
            sha256: None,
            chunk_size: None,
        })?;
        let id = created.0["uploadId"].as_str().ok_or_else(|| storage(()))?;
        let saved = tx
            .execute(
                "INSERT INTO backup_assets (task,hash,upload) VALUES (?1,?2,?3)
             ON CONFLICT(task,hash) DO UPDATE SET upload=excluded.upload",
                params![q.task_id, q.hash, id],
            )
            .and_then(|_| tx.commit());
        if let Err(e) = saved {
            let _ = std::fs::remove_file(self.store.part(id));
            return Err(storage(e));
        }
        Ok(created)
    }
    fn delete(&self, id: &str) -> Reply {
        self.config(id)?;
        let tx = self.store.db.unchecked_transaction().map_err(storage)?;
        tx.execute("DELETE FROM backup_assets WHERE task=?1", params![id])
            .map_err(storage)?;
        tx.execute(
            "DELETE FROM backup_tasks WHERE id=?1 AND owner=?2 AND device=?3",
            params![id, self.owner, self.device],
        )
        .map_err(storage)?;
        tx.commit().map_err(storage)?;
        Ok(Json(json!({"ok": true})))
    }
    fn failed(&self, q: Check) -> Reply {
        self.config(&q.task_id)?;
        if q.hashes.len() > 500 || q.hashes.iter().any(|h| !fingerprint(h)) {
            return Err(invalid());
        }
        let tx = self.store.db.unchecked_transaction().map_err(storage)?;
        for hash in q.hashes {
            tx.execute(
                "UPDATE backup_assets SET failed=1 WHERE task=?1 AND hash=?2",
                params![q.task_id, hash],
            )
            .map_err(storage)?;
        }
        tx.commit().map_err(storage)?;
        Ok(Json(json!({"ok": true})))
    }
}

fn archive_path(config: &Config, date: &str) -> Result<String, ApiError> {
    if date.len() != 10 {
        return Err(invalid());
    }
    let mut fields = date.split('-');
    let year = fields
        .next()
        .filter(|s| s.len() == 4)
        .and_then(|s| s.parse::<i32>().ok())
        .filter(|y| *y >= 1)
        .ok_or_else(invalid)?;
    let month = fields
        .next()
        .filter(|s| s.len() == 2)
        .and_then(|s| s.parse::<u8>().ok())
        .and_then(|m| time::Month::try_from(m).ok())
        .ok_or_else(invalid)?;
    let day = fields
        .next()
        .filter(|s| s.len() == 2)
        .and_then(|s| s.parse::<u8>().ok())
        .ok_or_else(invalid)?;
    time::Date::from_calendar_date(year, month, day).map_err(|_| invalid())?;
    let month = month as u8;
    Ok(match config.layout {
        Layout::Flat => config.target.clone(),
        Layout::Month => format!("{}/{year:04}/{month:02}", config.target),
        Layout::Day => format!("{}/{year:04}/{month:02}/{day:02}", config.target),
    })
}
fn available_name(
    db: &Connection,
    owner: &str,
    directory: &FsPath,
    path: &str,
    original: &str,
) -> Result<String, ApiError> {
    let (stem, ext) = original
        .rsplit_once('.')
        .filter(|(s, _)| !s.is_empty())
        .unwrap_or((original, ""));
    let mut query = db.prepare("SELECT EXISTS(SELECT 1 FROM uploads WHERE owner=?1 AND mount='personal' AND path=?2 AND name=?3 COLLATE NOCASE AND status!='done')").map_err(storage)?;
    for index in 0..10000 {
        let name = match (index, ext) {
            (0, _) => original.to_owned(),
            (_, "") => format!("{stem}_{index}"),
            _ => format!("{stem}_{index}.{ext}"),
        };
        match std::fs::symlink_metadata(directory.join(&name)) {
            Ok(_) => continue,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(e) => return Err(storage(e)),
        }
        if !query
            .query_row(params![owner, path, name], |r| r.get::<_, bool>(0))
            .map_err(storage)?
        {
            return Ok(name);
        }
    }
    Err(error(
        StatusCode::CONFLICT,
        "BACKUP_NAME_CONFLICT",
        "目标目录中的同名文件过多。",
    ))
}

fn tasks(db: &Connection, owner: Option<&str>) -> Result<Vec<Value>, ApiError> {
    let mut stmt = db.prepare("SELECT t.id,t.device,t.device_name,t.config,t.start_at,COUNT(a.hash),
        COALESCE(SUM(u.status='done'),0),COALESCE(SUM(a.failed=1 AND COALESCE(u.status,'')!='done'),0)
        FROM backup_tasks t LEFT JOIN backup_assets a ON a.task=t.id LEFT JOIN uploads u ON u.id=a.upload
        WHERE (?1 IS NULL OR t.owner=?1) GROUP BY t.id ORDER BY t.start_at,t.id").map_err(storage)?;
    let rows = stmt
        .query_map([owner], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, u64>(5)?,
                r.get::<_, u64>(6)?,
                r.get::<_, u64>(7)?,
            ))
        })
        .map_err(storage)?;
    rows.map(|row| {
        let (id, device, name, config, start, total, done, failed) = row.map_err(storage)?;
        Ok(json!({"id":id,"deviceId":device,"deviceName":name,"config":serde_json::from_str::<Config>(&config).map_err(storage)?,"startAt":start,"total":total,"done":done,"failed":failed,"pending":total-done-failed}))
    }).collect()
}
pub(crate) fn host_tasks(settings: &Settings) -> Result<Value, String> {
    let read = || -> Result<Value, ApiError> {
        let (db, _) = transfer::open_uploads(settings)?;
        db.execute_batch(SCHEMA).map_err(storage)?;
        Ok(json!({"items": tasks(&db, None)?}))
    };
    read().map_err(|e| {
        e.1 .0["error"]["message"]
            .as_str()
            .unwrap_or("无法读取相册备份。")
            .to_owned()
    })
}

pub(crate) fn rename_device(settings: &Settings, device_id: &str, name: &str) -> Result<usize, String> {
    let (db, _) = transfer::open_uploads(settings).map_err(|e| e.1 .0["error"]["message"].as_str().unwrap_or("无法读写备份记录。").to_owned())?;
    db.execute_batch(SCHEMA).map_err(|e| format!("无法读写备份记录：{e}"))?;
    db.execute("UPDATE backup_tasks SET device_name=?1 WHERE device=?2", params![name, device_id])
        .map_err(|e| format!("无法更新备份设备名称：{e}"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Check {
    task_id: String,
    hashes: Vec<String>,
}
#[derive(Deserialize)]
struct Completed {
    hashes: Vec<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Asset {
    task_id: String,
    hash: String,
    name: String,
    size: u64,
    date: String,
}
async fn run(
    pairing: Pairing,
    h: HeaderMap,
    job: impl FnOnce(Backup) -> Reply + Send + 'static,
) -> Reply {
    tokio::task::spawn_blocking(move || job(Backup::open(pairing, &h)?))
        .await
        .map_err(storage)?
}
pub fn routes() -> Router<Pairing> {
    Router::new()
        .route("/backup/completed", post(
            |State(p): State<Pairing>, h: HeaderMap, Json(q): Json<Completed>| {
                run(p, h, move |b| b.completed(q.hashes))
            },
        ))
        .route(
            "/backup/tasks",
            get(|State(p): State<Pairing>, h: HeaderMap| run(p, h, |b| b.list())),
        )
        .route(
            "/backup/tasks/{id}",
            post(
                |State(p): State<Pairing>,
                 h: HeaderMap,
                 Path(id): Path<String>,
                 Json(q): Json<Config>| run(p, h, move |b| b.save(&id, q)),
            )
            .delete(
                |State(p): State<Pairing>, h: HeaderMap, Path(id): Path<String>| {
                    run(p, h, move |b| b.delete(&id))
                },
            ),
        )
        .route(
            "/backup/check",
            post(
                |State(p): State<Pairing>, h: HeaderMap, Json(q): Json<Check>| {
                    run(p, h, move |b| b.check(q))
                },
            ),
        )
        .route(
            "/backup/prepare",
            post(
                |State(p): State<Pairing>, h: HeaderMap, Json(q): Json<Asset>| {
                    run(p, h, move |b| b.prepare(q))
                },
            ),
        )
        .route(
            "/backup/failed",
            post(
                |State(p): State<Pairing>, h: HeaderMap, Json(q): Json<Check>| {
                    run(p, h, move |b| b.failed(q))
                },
            ),
        )
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_resumes_and_deduplicates_within_a_device_task() {
        let base = std::env::temp_dir().join(format!("unispace-backup-{}", Uuid::new_v4()));
        std::fs::create_dir_all(base.join(".unispace")).unwrap();
        let root = base.canonicalize().unwrap();
        Connection::open(root.join(".unispace/db.sqlite")).unwrap();
        let settings = Settings { root, name: "Test PC".into(), username: "owner".into(), shared: None, autostart: false, server_id: Uuid::new_v4().to_string() };
        let owner = Uuid::new_v4().to_string();
        let backup = Backup::for_device(settings.clone(), owner.clone(), false, "one".into(), "Phone".into()).unwrap();
        let other = Backup::for_device(settings.clone(), owner, false, "two".into(), "Other phone".into()).unwrap();
        let task = backup.save("new", Config { target: "Photos/Phone".into(), album: None, albums: None, include_videos: false, wifi_only: true, charging_only: false, new_only: true, layout: Layout::Day, enabled: true }).unwrap().0["id"].as_str().unwrap().to_owned();
        let mut scoped = backup.config(&task).unwrap();
        scoped.album = Some("external_primary:11".into());
        assert_eq!(backup.save(&task, scoped).unwrap().0["id"], task);
        let mut scoped = backup.config(&task).unwrap();
        assert_eq!(scoped.album.as_deref(), Some("external_primary:11"));
        assert!(scoped.albums.is_none());
        scoped.albums = Some(vec!["external_primary:22".into(), "external_primary:11".into(), "external_primary:22".into()]);
        assert_eq!(backup.save(&task, scoped).unwrap().0["id"], task);
        let scoped = backup.list().unwrap().0;
        assert_eq!(scoped["supportsMultiAlbum"], true);
        assert_eq!(scoped["items"][0]["config"]["album"], "external_primary:22");
        assert_eq!(scoped["items"][0]["config"]["albums"], json!(["external_primary:22", "external_primary:11"]));
        let check = || Check { task_id: task.clone(), hashes: vec!["a".repeat(64)] };
        let asset = |c: &str| Asset { task_id: task.clone(), hash: c.repeat(64), name: "IMG_20261215.jpg".into(), size: 10, date: "2026-12-15".into() };
        assert!(other.check(check()).is_err());
        assert!(backup.check(Check { task_id: task.clone(), hashes: vec!["a".repeat(64); 501] }).is_err());
        assert_eq!(backup.check(check()).unwrap().0["missing"], json!(["a".repeat(64)]));
        let upload = backup.prepare(asset("a")).unwrap().0["uploadId"].as_str().unwrap().to_owned();
        assert_eq!(backup.prepare(asset("a")).unwrap().0["uploadId"], upload);
        let second = backup.prepare(asset("b")).unwrap().0["uploadId"].as_str().unwrap().to_owned();
        let (path, name): (String, String) = backup.store.db.query_row("SELECT path,name FROM uploads WHERE id=?1", [&second], |row| Ok((row.get(0)?, row.get(1)?))).unwrap();
        assert_eq!(path, "Photos/Phone/2026/12/15");
        assert_eq!(name, "IMG_20261215_1.jpg");
        backup.store.db.execute("UPDATE uploads SET status='done' WHERE id=?1", [&upload]).unwrap();
        assert_eq!(backup.check(check()).unwrap().0["missing"], json!([]));
        let progress = host_tasks(&settings).unwrap();
        assert_eq!(progress["items"][0]["done"], 1);
        assert_eq!(progress["items"][0]["pending"], 1);
        assert!(other.delete(&task).is_err());
        assert_eq!(backup.delete(&task).unwrap().0["ok"], true);
        assert_eq!(host_tasks(&settings).unwrap()["items"], json!([]));
        let remaining: i64 = backup
            .store
            .db
            .query_row(
                "SELECT COUNT(*) FROM backup_assets WHERE task=?1",
                [&task],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(remaining, 0);
        drop(other);
        drop(backup);
        std::fs::remove_dir_all(base).unwrap();
    }
}
