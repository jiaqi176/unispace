use crate::store::Settings;
use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Algorithm, Argon2, Params, Version,
};
use rand_core::OsRng;
use rusqlite::{params, Connection, OpenFlags};
use serde_json::{json, Value};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

fn open(settings: &Settings) -> Result<Connection, String> {
    let db = Connection::open_with_flags(
        settings.root.join(".unispace/db.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_WRITE,
    )
    .map_err(|_| "无法读取家庭成员。".to_string())?;
    db.busy_timeout(std::time::Duration::from_secs(2))
        .map_err(|_| "无法读取家庭成员。".to_string())?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL, quota_bytes INTEGER NOT NULL DEFAULT -1, used_bytes INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, platform TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, last_seen_at INTEGER, revoked_at INTEGER, created_at INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS mount_perms (mount_id TEXT NOT NULL, user_id TEXT NOT NULL, perm TEXT NOT NULL, PRIMARY KEY (mount_id, user_id));
         CREATE TABLE IF NOT EXISTS file_spaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, root TEXT NOT NULL UNIQUE, read_only INTEGER NOT NULL);",
    )
    .map_err(|_| "无法读取家庭成员。".to_string())?;
    Ok(db)
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub fn list(settings: &Settings) -> Result<Value, String> {
    let db = open(settings)?;
    let mut stmt = db
        .prepare(
            "SELECT u.id,u.username,u.display_name,u.role,u.status,
                    (SELECT COUNT(*) FROM devices d WHERE d.user_id=u.id AND d.revoked_at IS NULL)
             FROM users u ORDER BY CASE u.role WHEN 'admin' THEN 0 ELSE 1 END, u.created_at, u.id",
        )
        .map_err(|_| "无法读取家庭成员。".to_string())?;
    let items = stmt
        .query_map([], |row| {
            Ok(json!({
                "id": row.get::<_, String>(0)?,
                "username": row.get::<_, String>(1)?,
                "name": row.get::<_, String>(2)?,
                "role": row.get::<_, String>(3)?,
                "status": row.get::<_, String>(4)?,
                "devices": row.get::<_, i64>(5)?
            }))
        })
        .map_err(|_| "无法读取家庭成员。".to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| "无法读取家庭成员。".to_string())?;
    Ok(Value::Array(items))
}

fn hash_password(password: &str) -> Result<String, String> {
    Argon2::new(
        Algorithm::Argon2id,
        Version::V0x13,
        Params::new(64 * 1024, 3, 4, None).map_err(|e| e.to_string())?,
    )
    .hash_password(password.as_bytes(), &SaltString::generate(&mut OsRng))
    .map_err(|_| "无法保护密码。".to_string())
    .map(|hash| hash.to_string())
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(hash) else {
        return false;
    };
    let Ok(params) = Params::try_from(&parsed) else {
        return false;
    };
    let algorithm = Algorithm::try_from(parsed.algorithm.clone()).unwrap_or(Algorithm::Argon2id);
    let version = parsed
        .version
        .and_then(|value| value.to_string().parse::<u32>().ok())
        .and_then(|value| Version::try_from(value).ok())
        .unwrap_or(Version::V0x13);
    Argon2::new(algorithm, version, params)
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

pub fn create(
    settings: &Settings,
    username: &str,
    display_name: &str,
    password: &str,
) -> Result<Value, String> {
    let username = username.trim();
    let display_name = display_name.trim();
    if username.is_empty()
        || username.chars().count() > 32
        || username.chars().any(char::is_whitespace)
    {
        return Err("用户名须为 1 到 32 个字符，不含空白。".into());
    }
    if display_name.is_empty() || display_name.chars().count() > 32 {
        return Err("显示名称须为 1 到 32 个字符。".into());
    }
    if password.chars().count() < 8 || password.len() > 1024 {
        return Err("密码至少需要 8 个字符。".into());
    }
    let db = open(settings)?;
    let exists: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM users WHERE username=?1)",
            [username],
            |row| row.get(0),
        )
        .map_err(|_| "无法读取家庭成员。".to_string())?;
    if exists {
        return Err("此用户名已存在。".into());
    }
    let id = Uuid::new_v4().to_string();
    let hash = hash_password(password)?;
    let ts = now();
    db.execute(
        "INSERT INTO users (id,username,display_name,password_hash,role,status,created_at,updated_at)
         VALUES (?1,?2,?3,?4,'member','active',?5,?5)",
        params![id, username, display_name, hash, ts],
    )
    .map_err(|_| "无法保存家庭成员。".to_string())?;
    Ok(json!({"id": id, "username": username, "name": display_name, "role": "member", "status": "active", "devices": 0}))
}

pub fn update(
    settings: &Settings,
    id: &str,
    display_name: Option<&str>,
    password: Option<&str>,
    status: Option<&str>,
) -> Result<(), String> {
    let db = open(settings)?;
    let role: String = db
        .query_row("SELECT role FROM users WHERE id=?1", [id], |row| row.get(0))
        .map_err(|_| "找不到此家庭成员。".to_string())?;
    let ts = now();
    if let Some(name) = display_name {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 32 {
            return Err("显示名称须为 1 到 32 个字符。".into());
        }
        db.execute(
            "UPDATE users SET display_name=?1,updated_at=?2 WHERE id=?3",
            params![name, ts, id],
        )
        .map_err(|_| "无法保存家庭成员。".to_string())?;
    }
    if let Some(password) = password {
        if password.chars().count() < 8 || password.len() > 1024 {
            return Err("密码至少需要 8 个字符。".into());
        }
        let hash = hash_password(password)?;
        db.execute(
            "UPDATE users SET password_hash=?1,updated_at=?2 WHERE id=?3",
            params![hash, ts, id],
        )
        .map_err(|_| "无法保存家庭成员。".to_string())?;
    }
    if let Some(status) = status {
        if !matches!(status, "active" | "locked") {
            return Err("账号状态无效。".into());
        }
        if role == "admin" && status != "active" {
            return Err("管理员账号不能停用。".into());
        }
        db.execute(
            "UPDATE users SET status=?1,updated_at=?2 WHERE id=?3",
            params![status, ts, id],
        )
        .map_err(|_| "无法保存家庭成员。".to_string())?;
    }
    Ok(())
}

pub fn remove(settings: &Settings, id: &str) -> Result<(), String> {
    let db = open(settings)?;
    let role: String = db
        .query_row("SELECT role FROM users WHERE id=?1", [id], |row| row.get(0))
        .map_err(|_| "找不到此家庭成员。".to_string())?;
    if role == "admin" {
        return Err("管理员账号不能删除。".into());
    }
    db.execute("DELETE FROM mount_perms WHERE user_id=?1", [id])
        .map_err(|_| "无法删除家庭成员。".to_string())?;
    db.execute("DELETE FROM devices WHERE user_id=?1", [id])
        .map_err(|_| "无法删除家庭成员。".to_string())?;
    db.execute("DELETE FROM users WHERE id=?1", [id])
        .map_err(|_| "无法删除家庭成员。".to_string())?;
    Ok(())
}

pub fn permissions(settings: &Settings) -> Result<Value, String> {
    let db = open(settings)?;
    let mut stmt = db
        .prepare("SELECT mount_id,user_id,perm FROM mount_perms")
        .map_err(|_| "无法读取目录权限。".to_string())?;
    let items = stmt
        .query_map([], |row| {
            Ok(json!({
                "mountId": row.get::<_, String>(0)?,
                "userId": row.get::<_, String>(1)?,
                "perm": row.get::<_, String>(2)?
            }))
        })
        .map_err(|_| "无法读取目录权限。".to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| "无法读取目录权限。".to_string())?;
    Ok(Value::Array(items))
}

pub fn set_perm(
    settings: &Settings,
    mount_id: &str,
    user_id: &str,
    perm: &str,
) -> Result<(), String> {
    if !matches!(perm, "none" | "ro" | "rw") {
        return Err("权限只能是不可见、只读或可读写。".into());
    }
    let db = open(settings)?;
    let role: String = db
        .query_row("SELECT role FROM users WHERE id=?1", [user_id], |row| row.get(0))
        .map_err(|_| "找不到此家庭成员。".to_string())?;
    if role == "admin" {
        return Err("管理员拥有全部目录权限，无需单独设置。".into());
    }
    let mount_exists = mount_id == "shared"
        || db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM file_spaces WHERE id=?1)",
                [mount_id],
                |row| row.get::<_, bool>(0),
            )
            .map_err(|_| "无法读取目录权限。".to_string())?;
    if !mount_exists {
        return Err("找不到此共享目录。".into());
    }
    if perm == "none" {
        db.execute(
            "DELETE FROM mount_perms WHERE mount_id=?1 AND user_id=?2",
            params![mount_id, user_id],
        )
        .map_err(|_| "无法保存目录权限。".to_string())?;
    } else {
        db.execute(
            "INSERT INTO mount_perms (mount_id,user_id,perm) VALUES (?1,?2,?3)
             ON CONFLICT(mount_id,user_id) DO UPDATE SET perm=excluded.perm",
            params![mount_id, user_id, perm],
        )
        .map_err(|_| "无法保存目录权限。".to_string())?;
    }
    Ok(())
}

pub fn audit(settings: &Settings, user_id: Option<&str>, action: &str, target: &str, ip: &str, result: &str, detail: &str) {
    let Ok(db) = Connection::open_with_flags(
        settings.root.join(".unispace/db.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_WRITE,
    ) else {
        return;
    };
    let _ = db.busy_timeout(std::time::Duration::from_secs(2));
    let _ = db.execute_batch("CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, user_id TEXT, action TEXT NOT NULL, target TEXT, ip TEXT, result TEXT NOT NULL, detail TEXT);");
    let _ = db.execute(
        "INSERT INTO audit_logs (ts,user_id,action,target,ip,result,detail) VALUES (?1,?2,?3,?4,?5,?6,?7)",
        params![now(), user_id, action, target, ip, result, detail],
    );
    // 审计日志保留 90 天，写入时顺带清理过期记录。
    let _ = db.execute(
        "DELETE FROM audit_logs WHERE ts<?1",
        [now() - 90 * 86_400_000],
    );
}

pub fn export_audit_csv(settings: &Settings, path: &std::path::Path) -> Result<usize, String> {
    let db = open(settings)?;
    let mut stmt = db
        .prepare(
            "SELECT strftime('%Y-%m-%d %H:%M:%S', a.ts/1000, 'unixepoch', 'localtime'),
                    COALESCE(u.username, ''), a.action, COALESCE(a.target, ''),
                    COALESCE(a.ip, ''), a.result, COALESCE(a.detail, '')
             FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id
             ORDER BY a.ts ASC",
        )
        .map_err(|_| "无法读取审计日志。".to_string())?;
    let escape = |value: &str| format!("\"{}\"", value.replace('"', "\"\""));
    let mut output = String::from("\u{feff}时间,用户,动作,对象,来源IP,结果,详情\r\n");
    let mut count = 0usize;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?.unwrap_or_default(),
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, String>(6)?,
            ))
        })
        .map_err(|_| "无法读取审计日志。".to_string())?;
    for row in rows {
        let (time, user, action, target, ip, result, detail) =
            row.map_err(|_| "无法读取审计日志。".to_string())?;
        let columns = [time, user, action, target, ip, result, detail]
            .map(|value| escape(&value))
            .join(",");
        output.push_str(&columns);
        output.push_str("\r\n");
        count += 1;
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|_| "无法创建导出目录。".to_string())?;
    }
    std::fs::write(path, output).map_err(|_| "无法写入 CSV 文件。".to_string())?;
    Ok(count)
}

pub fn recent_audit(settings: &Settings, limit: usize) -> Result<Value, String> {
    let db = open(settings)?;
    let limit = limit.clamp(1, 200) as i64;
    let mut stmt = db
        .prepare(
            "SELECT a.ts,u.username,a.action,a.target,a.ip,a.result,a.detail
             FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id
             ORDER BY a.ts DESC LIMIT ?1",
        )
        .map_err(|_| "无法读取审计日志。".to_string())?;
    let items = stmt
        .query_map([limit], |row| {
            Ok(json!({
                "ts": row.get::<_, i64>(0)?,
                "username": row.get::<_, Option<String>>(1)?,
                "action": row.get::<_, String>(2)?,
                "target": row.get::<_, Option<String>>(3)?,
                "ip": row.get::<_, Option<String>>(4)?,
                "result": row.get::<_, String>(5)?,
                "detail": row.get::<_, Option<String>>(6)?
            }))
        })
        .map_err(|_| "无法读取审计日志。".to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| "无法读取审计日志。".to_string())?;
    Ok(Value::Array(items))
}
