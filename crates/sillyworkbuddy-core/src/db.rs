use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::time::Duration;

use rusqlite::types::Value;
use rusqlite::{params, params_from_iter, Connection, OpenFlags, OptionalExtension};

use crate::error::{CoreError, Result};
use crate::models::{AccountCounts, LeftoverRow};
use crate::time::normalize_to_ms;

/// WorkBuddy 数据模型里“归属账号”的列。迁移只改这些已知列。
pub const USER_COLUMN_TABLES: &[(&str, &str)] = &[
    ("sessions", "user_id"),
    ("spaces", "user_id"),
    ("automations", "owner_user_id"),
    ("automation_delivery_outbox", "owner_user_id"),
];

/// 任何看起来像归属账号的列，用于遗留数据审计（只读）。
const LEFTOVER_COLUMNS: &[&str] = &["user_id", "owner_user_id", "account_id", "uid"];

pub fn open_readonly(db: &Path) -> Result<Connection> {
    if !db.is_file() {
        return Err(CoreError::NotFound(format!(
            "未找到数据库：{}",
            db.display()
        )));
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY
        | OpenFlags::SQLITE_OPEN_URI
        | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(db, flags)?;
    conn.busy_timeout(Duration::from_secs(2))?;
    Ok(conn)
}

pub fn open_readwrite(db: &Path) -> Result<Connection> {
    if !db.is_file() {
        return Err(CoreError::NotFound(format!(
            "未找到数据库：{}",
            db.display()
        )));
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE
        | OpenFlags::SQLITE_OPEN_URI
        | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(db, flags)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    Ok(conn)
}

pub fn table_exists(conn: &Connection, table: &str) -> Result<bool> {
    let found: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1",
            params![table],
            |row| row.get(0),
        )
        .optional()?;
    Ok(found.is_some())
}

pub fn table_columns(conn: &Connection, table: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info(\"{}\")", quote_ident(table)))?;
    let rows = stmt.query_map([], |row| row.get::<_, String>(1))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn has_column(conn: &Connection, table: &str, column: &str) -> Result<bool> {
    Ok(table_columns(conn, table)?
        .iter()
        .any(|c| c.eq_ignore_ascii_case(column)))
}

fn quote_ident(name: &str) -> String {
    name.replace('"', "\"\"")
}

fn value_to_string(value: Value) -> Option<String> {
    match value {
        Value::Text(text) => Some(text),
        Value::Integer(number) => Some(number.to_string()),
        Value::Real(number) => Some(number.to_string()),
        Value::Blob(bytes) => String::from_utf8(bytes).ok(),
        Value::Null => None,
    }
}

/// 数据库中出现过归属的 uid 集合（不含个人目录名）。
pub fn all_uids(conn: &Connection) -> Result<BTreeSet<String>> {
    let mut out = BTreeSet::new();
    for (table, column) in USER_COLUMN_TABLES {
        if !table_exists(conn, table)? || !has_column(conn, table, column)? {
            continue;
        }
        let sql = format!(
            "SELECT DISTINCT \"{col}\" FROM \"{table}\" WHERE \"{col}\" IS NOT NULL AND \"{col}\" != ''",
            col = quote_ident(column),
            table = quote_ident(table)
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([], |row| row.get::<_, Value>(0))?;
        for row in rows {
            if let Some(uid) = value_to_string(row?) {
                let uid = uid.trim();
                if crate::paths::is_valid_uid(uid) {
                    out.insert(uid.to_string());
                }
            }
        }
    }
    Ok(out)
}

pub fn count_rows(conn: &Connection, table: &str, column: &str, uid: &str) -> Result<u64> {
    if !table_exists(conn, table)? || !has_column(conn, table, column)? {
        return Ok(0);
    }
    let sql = format!(
        "SELECT COUNT(*) FROM \"{table}\" WHERE \"{col}\" = ?1",
        table = quote_ident(table),
        col = quote_ident(column)
    );
    let count: i64 = conn.query_row(&sql, params![uid], |row| row.get(0))?;
    Ok(count.max(0) as u64)
}

pub fn session_transport_counts(conn: &Connection, uid: &str) -> Result<(u64, u64, u64)> {
    if !table_exists(conn, "sessions")? || !has_column(conn, "sessions", "user_id")? {
        return Ok((0, 0, 0));
    }
    if !has_column(conn, "sessions", "transport")? {
        let total = count_rows(conn, "sessions", "user_id", uid)?;
        return Ok((0, 0, total));
    }
    let mut stmt = conn.prepare(
        "SELECT COALESCE(transport, '') AS transport, COUNT(*) FROM sessions WHERE user_id = ?1 GROUP BY 1",
    )?;
    let rows = stmt.query_map(params![uid], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
    })?;
    let (mut local, mut cloud, mut other) = (0u64, 0u64, 0u64);
    for row in rows {
        let (transport, count) = row?;
        let count = count.max(0) as u64;
        match transport.trim().to_ascii_lowercase().as_str() {
            "local" => local += count,
            "cloud" => cloud += count,
            _ => other += count,
        }
    }
    Ok((local, cloud, other))
}

pub fn counts_for(conn: &Connection, uid: &str) -> Result<AccountCounts> {
    let (sessions_local, sessions_cloud, sessions_other) = session_transport_counts(conn, uid)?;
    Ok(AccountCounts {
        sessions_local,
        sessions_cloud,
        sessions_other,
        spaces: count_rows(conn, "spaces", "user_id", uid)?,
        automations: count_rows(conn, "automations", "owner_user_id", uid)?,
        automation_delivery_outbox: count_rows(
            conn,
            "automation_delivery_outbox",
            "owner_user_id",
            uid,
        )?,
        session_model_switch_events: count_rows(
            conn,
            "session_model_switch_events",
            "user_id",
            uid,
        )?,
        personal_dir: false,
        storage_personal_dir: false,
        sidebar_snapshot: false,
    })
}

pub fn last_activity(conn: &Connection, uid: &str) -> Result<Option<i64>> {
    if !table_exists(conn, "sessions")? || !has_column(conn, "sessions", "user_id")? {
        return Ok(None);
    }
    let mut best: Option<i64> = None;
    for column in ["last_activity_at", "updated_at", "created_at"] {
        if !has_column(conn, "sessions", column)? {
            continue;
        }
        let sql = format!(
            "SELECT MAX(\"{col}\") FROM sessions WHERE user_id = ?1",
            col = quote_ident(column)
        );
        let value: Option<i64> = conn.query_row(&sql, params![uid], |row| row.get(0))?;
        if let Some(value) = value {
            let ms = normalize_to_ms(value);
            best = Some(best.map_or(ms, |current| current.max(ms)));
        }
    }
    Ok(best)
}

pub fn local_session_ids(conn: &Connection, uid: &str) -> Result<Vec<String>> {
    if !table_exists(conn, "sessions")?
        || !has_column(conn, "sessions", "user_id")?
        || !has_column(conn, "sessions", "transport")?
    {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare(
        "SELECT CAST(id AS TEXT) FROM sessions WHERE user_id = ?1 AND transport = 'local'",
    )?;
    let rows = stmt.query_map(params![uid], |row| row.get::<_, String>(0))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

/// 旧账号本地会话关联的模型切换事件数（迁移时只会改这些事件）。
pub fn switch_events_for_local_sessions(conn: &Connection, uid: &str) -> Result<u64> {
    if !table_exists(conn, "session_model_switch_events")?
        || !table_exists(conn, "sessions")?
        || !has_column(conn, "sessions", "transport")?
    {
        return Ok(0);
    }
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM session_model_switch_events
         WHERE user_id = ?1
           AND session_id IN (SELECT id FROM sessions WHERE user_id = ?1 AND transport = 'local')",
        params![uid],
        |row| row.get(0),
    )?;
    Ok(count.max(0) as u64)
}

pub fn update_switch_events(
    conn: &Connection,
    old_uid: &str,
    new_uid: &str,
    ids: &[String],
) -> Result<u64> {
    if ids.is_empty() || !table_exists(conn, "session_model_switch_events")? {
        return Ok(0);
    }
    let mut updated = 0u64;
    for chunk in ids.chunks(500) {
        let marks = vec!["?"; chunk.len()].join(",");
        let sql = format!(
            "UPDATE session_model_switch_events SET user_id = ?1
             WHERE user_id = ?2 AND session_id IN ({marks})"
        );
        let mut params_vec: Vec<&dyn rusqlite::ToSql> = Vec::with_capacity(chunk.len() + 2);
        params_vec.push(&new_uid);
        params_vec.push(&old_uid);
        for id in chunk {
            params_vec.push(id);
        }
        updated += conn
            .execute(&sql, params_from_iter(params_vec))
            .map(|n| n as u64)?;
    }
    Ok(updated)
}

/// 只迁移本地会话；云端会话留在旧账号。
pub fn update_local_sessions(conn: &Connection, old_uid: &str, new_uid: &str) -> Result<u64> {
    if !table_exists(conn, "sessions")?
        || !has_column(conn, "sessions", "user_id")?
        || !has_column(conn, "sessions", "transport")?
    {
        return Ok(0);
    }
    let changed = conn.execute(
        "UPDATE sessions SET user_id = ?1 WHERE user_id = ?2 AND transport = 'local'",
        params![new_uid, old_uid],
    )?;
    Ok(changed as u64)
}

pub fn update_user_column(
    conn: &Connection,
    table: &str,
    column: &str,
    old_uid: &str,
    new_uid: &str,
) -> Result<u64> {
    if !table_exists(conn, table)? || !has_column(conn, table, column)? {
        return Ok(0);
    }
    let sql = format!(
        "UPDATE \"{table}\" SET \"{col}\" = ?1 WHERE \"{col}\" = ?2",
        table = quote_ident(table),
        col = quote_ident(column)
    );
    let changed = conn.execute(&sql, params![new_uid, old_uid])?;
    Ok(changed as u64)
}

/// 所有“看起来属于该 uid”的遗留行，按表/列汇总；只读审计。
pub fn leftover_rows(conn: &Connection, uid: &str) -> Result<Vec<LeftoverRow>> {
    let mut tables = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
        )?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        for row in rows {
            tables.push(row?);
        }
    }
    let mut out = Vec::new();
    for table in tables {
        let columns = table_columns(conn, &table)?;
        for column in columns {
            if !LEFTOVER_COLUMNS
                .iter()
                .any(|candidate| candidate.eq_ignore_ascii_case(&column))
            {
                continue;
            }
            let sql = format!(
                "SELECT COUNT(*) FROM \"{table}\" WHERE \"{col}\" = ?1",
                table = quote_ident(&table),
                col = quote_ident(&column)
            );
            let count: i64 = conn.query_row(&sql, params![uid], |row| row.get(0))?;
            if count > 0 {
                out.push(LeftoverRow {
                    table: table.clone(),
                    column: column.clone(),
                    count: count as u64,
                    expected: false,
                });
            }
        }
    }
    out.sort_by(|a, b| a.table.cmp(&b.table).then(a.column.cmp(&b.column)));
    Ok(out)
}

/// 可写探测：应用运行时拿不到写锁就拒绝。
pub fn assert_writable(db: &Path) -> Result<()> {
    let conn = Connection::open_with_flags(
        db,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_URI,
    )?;
    conn.busy_timeout(Duration::from_millis(2_000))?;
    let result = conn.execute_batch("BEGIN IMMEDIATE; ROLLBACK;");
    match result {
        Ok(()) => Ok(()),
        Err(err) => Err(CoreError::Refused(format!(
            "数据库被占用（{err}）。请先完全退出 WorkBuddy，再重试"
        ))),
    }
}

/// WAL 合并；busy 表示数据库仍被其他连接占用。
pub fn checkpoint(conn: &Connection) -> Result<()> {
    let (busy, _log, _checkpointed): (i64, i64, i64) =
        conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })?;
    if busy != 0 {
        return Err(CoreError::Refused(
            "数据库正被其他进程占用，无法合并 WAL。请完全退出 WorkBuddy 后重试".to_string(),
        ));
    }
    Ok(())
}

pub fn quick_check(conn: &Connection) -> Result<String> {
    let result: String = conn.query_row("PRAGMA quick_check", [], |row| row.get(0))?;
    Ok(result)
}

/// 备份 affected_rows.json 的兼容结构。
pub fn affected_rows_json(
    old_uid: &str,
    new_uid: &str,
    db_rows: &BTreeMap<String, u64>,
    files: &[crate::models::FileAction],
) -> serde_json::Value {
    serde_json::json!({
        "old_uid": old_uid,
        "new_uid": new_uid,
        "db_rows": db_rows,
        "files": files.iter().map(|f| serde_json::json!({
            "action": match f.action {
                crate::models::FileActionKind::Copied => "copied",
                crate::models::FileActionKind::Merged => "merged",
                crate::models::FileActionKind::KeptTargetSidecar => "kept-target-sidecar",
            },
            "path": f.path,
        })).collect::<Vec<_>>(),
    })
}
