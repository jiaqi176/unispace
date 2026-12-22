use crate::store::Settings;
use rusqlite::{params, Connection, OpenFlags};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
#[cfg(windows)]
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};

static STARTED: AtomicBool = AtomicBool::new(false);

type Source = (String, String, String, PathBuf); // key, scope, mount_id, root

fn open_db(settings: &Settings) -> Option<Connection> {
    let db = Connection::open_with_flags(
        settings.root.join(".unispace/db.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_WRITE,
    )
    .ok()?;
    db.busy_timeout(Duration::from_secs(4)).ok()?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS file_index (
            scope TEXT NOT NULL,
            mount_id TEXT NOT NULL,
            rel_path TEXT NOT NULL,
            name TEXT NOT NULL,
            kind TEXT NOT NULL,
            size INTEGER NOT NULL,
            mtime INTEGER NOT NULL,
            PRIMARY KEY (scope, mount_id, rel_path)
        );
        CREATE INDEX IF NOT EXISTS idx_file_index_name ON file_index(scope, mount_id, name);",
    )
    .ok()?;
    Some(db)
}

pub fn ensure_started(settings: &Settings) {
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let settings = settings.clone();
    let spawned = std::thread::Builder::new()
        .name("unispace-index".into())
        .spawn(move || manager(settings));
    if spawned.is_err() {
        STARTED.store(false, Ordering::SeqCst);
    }
}

fn collect_sources(settings: &Settings) -> Vec<Source> {
    let mut sources = Vec::new();
    let shared = settings.root.join("shared");
    if shared.is_dir() {
        sources.push((
            format!("*|shared|{}", shared.display()),
            "*".into(),
            "shared".into(),
            shared,
        ));
    }
    let users = settings.root.join("users");
    if let Ok(read) = fs::read_dir(&users) {
        for entry in read.flatten() {
            if !entry.path().is_dir() {
                continue;
            }
            let Some(user_id) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            let root = entry.path();
            sources.push((
                format!("{user_id}|personal|{}", root.display()),
                user_id,
                "personal".into(),
                root,
            ));
        }
    }
    if let Some(db) = open_db(settings) {
        if let Ok(mut stmt) = db.prepare("SELECT id, root FROM file_spaces") {
            if let Ok(rows) = stmt.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            }) {
                for row in rows.flatten() {
                    let root = PathBuf::from(&row.1);
                    if root.is_dir() {
                        sources.push((
                            format!("*|{}|{}", row.0, root.display()),
                            "*".into(),
                            row.0,
                            root,
                        ));
                    }
                }
            }
        }
    }
    sources
}

fn manager(settings: Settings) {
    let mut watched: HashMap<String, Arc<AtomicBool>> = HashMap::new();
    loop {
        let sources = collect_sources(&settings);
        let active: std::collections::HashSet<&str> =
            sources.iter().map(|(key, _, _, _)| key.as_str()).collect();
        // 外接存储移除或目录不可用时释放监听标记，重新插回后自动恢复索引。
        watched.retain(|key, finished| active.contains(key.as_str()) && !finished.load(Ordering::SeqCst));
        for (key, scope, mount_id, root) in sources {
            if watched.contains_key(&key) {
                continue;
            }
            let done = Arc::new(AtomicBool::new(false));
            watched.insert(key.clone(), done.clone());
            let settings = settings.clone();
            let scope_for_thread = scope.clone();
            let mount_for_thread = mount_id.clone();
            let root_for_thread = root.clone();
            let spawned = std::thread::Builder::new()
                .name("unispace-watch".into())
                .spawn(move || {
                    watch_source(&settings, &scope_for_thread, &mount_for_thread, &root_for_thread);
                    done.store(true, Ordering::SeqCst);
                });
            if spawned.is_err() {
                watched.remove(&key);
            }
        }
        std::thread::sleep(Duration::from_secs(3));
    }
}

fn kind_for(name: &str, is_dir: bool) -> &'static str {
    if is_dir {
        return "dir";
    }
    match Path::new(name)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" | "png" | "gif" | "webp" | "bmp" | "heic" => "image",
        "mp4" | "mov" | "mkv" => "video",
        "mp3" | "wav" | "flac" => "audio",
        "zip" | "rar" | "7z" => "archive",
        "pdf" | "txt" | "docx" | "xlsx" | "md" => "doc",
        _ => "other",
    }
}

fn sync_source(settings: &Settings, scope: &str, mount_id: &str, root: &Path) {
    let Some(mut db) = open_db(settings) else {
        return;
    };
    let mut entries: Vec<(String, String, &'static str, i64, i64)> = Vec::new();
    let mut stack: Vec<(PathBuf, String)> = vec![(root.to_path_buf(), String::new())];
    while let Some((directory, relative)) = stack.pop() {
        let Ok(read) = fs::read_dir(&directory) else {
            continue;
        };
        for child in read.flatten() {
            let Some(name) = child.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if name.is_empty() || name == "." || name == ".." {
                continue;
            }
            let Ok(meta) = fs::symlink_metadata(child.path()) else {
                continue;
            };
            if meta.file_attributes() & 0x400 != 0 {
                continue;
            }
            let rel = if relative.is_empty() {
                name.clone()
            } else {
                format!("{relative}/{name}")
            };
            if rel.len() > 4096 {
                continue;
            }
            let is_dir = meta.is_dir();
            let mtime = meta
                .modified()
                .ok()
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |time| time.as_millis() as i64);
            entries.push((
                rel.clone(),
                name,
                kind_for(&rel, is_dir),
                if is_dir { 0 } else { meta.len() as i64 },
                mtime,
            ));
            if is_dir {
                stack.push((child.path(), rel));
            }
            if entries.len() > 200_000 {
                break;
            }
        }
        if entries.len() > 200_000 {
            break;
        }
    }
    // 分批提交写事务：避免单次事务长时间持有数据库写锁，
    // 导致备份/重扫期间前台预览、列表等请求排队超时。
    // 中途失败时索引暂不完整，下一次同步会整体重建，可自行恢复。
    const BATCH_SIZE: usize = 5000;
    let mut batches = entries.chunks(BATCH_SIZE);
    let mut first = true;
    loop {
        let Ok(tx) = db.transaction() else { return };
        if first {
            if tx
                .execute(
                    "DELETE FROM file_index WHERE scope=?1 AND mount_id=?2",
                    params![scope, mount_id],
                )
                .is_err()
            {
                return;
            }
            first = false;
        }
        let Some(batch) = batches.next() else {
            let _ = tx.commit();
            return;
        };
        if let Ok(mut insert) = tx.prepare(
            "INSERT OR REPLACE INTO file_index (scope,mount_id,rel_path,name,kind,size,mtime) VALUES (?1,?2,?3,?4,?5,?6,?7)",
        ) {
            for (rel, name, kind, size, mtime) in batch {
                let _ = insert.execute(params![scope, mount_id, rel, name, kind, size, mtime]);
            }
        }
        if tx.commit().is_err() {
            return;
        }
    }
}

#[cfg(windows)]
fn watch_source(settings: &Settings, scope: &str, mount_id: &str, root: &Path) {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::ReadDirectoryChangesW;

    sync_source(settings, scope, mount_id, root);
    let Ok(file) = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(0x0200_0000) // FILE_FLAG_BACKUP_SEMANTICS, required to open a directory handle
        .open(root)
    else {
        return;
    };
    let handle = file.as_raw_handle() as windows_sys::Win32::Foundation::HANDLE;
    let filter = 1 | 2 | 8 | 16; // FILE_NAME / DIR_NAME / SIZE / LAST_WRITE
    let mut buffer = [0u8; 8192];
    loop {
        let mut bytes = 0u32;
        let ok = unsafe {
            ReadDirectoryChangesW(
                handle,
                buffer.as_mut_ptr().cast(),
                buffer.len() as u32,
                1,
                filter,
                &mut bytes,
                std::ptr::null_mut(),
                None,
            )
        };
        if ok == 0 {
            break;
        }
        std::thread::sleep(Duration::from_millis(200));
        sync_source(settings, scope, mount_id, root);
    }
}

#[cfg(not(windows))]
fn watch_source(settings: &Settings, scope: &str, mount_id: &str, root: &Path) {
    loop {
        sync_source(settings, scope, mount_id, root);
        std::thread::sleep(Duration::from_secs(3));
    }
}
