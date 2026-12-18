use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::error::Result;
use crate::fsutil;
use crate::models::{BackupInfo, BackupKind};
use crate::paths;
use crate::time::{normalize_to_ms, now_ms, stamp_from_ms};
use crate::DB_FILE;

pub const MIGRATE_PREFIX: &str = "backup-migrate-";
pub const PRERESTORE_PREFIX: &str = "backup-prerestore-";

fn unique_backup_dir(data_dir: &Path, prefix: &str) -> PathBuf {
    let base = format!("{prefix}{}", stamp_from_ms(now_ms()));
    let mut candidate = data_dir.join(&base);
    let mut index = 2;
    while candidate.exists() {
        candidate = data_dir.join(format!("{base}-{index}"));
        index += 1;
    }
    candidate
}

pub fn create_migration_backup(data_dir: &Path, old_uid: &str, new_uid: &str) -> Result<PathBuf> {
    let backup = unique_backup_dir(data_dir, MIGRATE_PREFIX);
    fs::create_dir_all(&backup)?;
    copy_db_files(data_dir, &backup)?;
    let settings = data_dir.join("settings.json");
    if settings.is_file() {
        fsutil::copy_file(&settings, &backup.join("settings.json"))?;
    }
    for uid in [old_uid, new_uid] {
        for src in personal_dirs(data_dir, uid) {
            if src.is_dir() {
                let rel = src.strip_prefix(data_dir).unwrap_or(&src);
                fsutil::copy_dir(&src, &backup.join(rel))?;
            }
        }
    }
    Ok(backup)
}

pub fn create_prerestore_backup(data_dir: &Path) -> Result<PathBuf> {
    let backup = unique_backup_dir(data_dir, PRERESTORE_PREFIX);
    fs::create_dir_all(&backup)?;
    copy_db_files(data_dir, &backup)?;
    let settings = data_dir.join("settings.json");
    if settings.is_file() {
        fsutil::copy_file(&settings, &backup.join("settings.json"))?;
    }
    for src in all_personal_dirs(data_dir) {
        let rel = src.strip_prefix(data_dir).unwrap_or(&src);
        fsutil::copy_dir(&src, &backup.join(rel))?;
    }
    Ok(backup)
}

fn copy_db_files(data_dir: &Path, backup: &Path) -> Result<()> {
    for name in [
        DB_FILE,
        "workbuddy.db-wal",
        "workbuddy.db-shm",
        "settings.json",
    ] {
        let src = data_dir.join(name);
        if src.is_file() {
            fsutil::copy_file(&src, &backup.join(name))?;
        }
    }
    Ok(())
}

fn personal_dirs(data_dir: &Path, uid: &str) -> [PathBuf; 2] {
    [
        data_dir.join(format!("user-{uid}-personal")),
        data_dir
            .join("storage")
            .join(format!("user-{uid}-personal")),
    ]
}

/// 本机出现的所有账号个人目录（用于 pre-restore 安全备份）。
pub fn all_personal_dirs(data_dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for root in [data_dir.to_path_buf(), data_dir.join("storage")] {
        let Ok(entries) = fs::read_dir(&root) else {
            continue;
        };
        for entry in entries.flatten() {
            if !entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with("user-") && name.ends_with("-personal") {
                out.push(entry.path());
            }
        }
    }
    out.sort();
    out
}

fn read_affected(path: &Path) -> Option<(Option<String>, Option<String>)> {
    let text = fs::read_to_string(path).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    let old = value
        .get("old_uid")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let new = value
        .get("new_uid")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    Some((old, new))
}

pub fn list_backups(data_dir: &Path) -> Result<Vec<BackupInfo>> {
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(data_dir) else {
        return Ok(out);
    };
    for entry in entries.flatten() {
        if !entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let kind = if name.starts_with(MIGRATE_PREFIX) {
            BackupKind::Migrate
        } else if name.starts_with(PRERESTORE_PREFIX) {
            BackupKind::Prerestore
        } else {
            continue;
        };
        let path = entry.path();
        if !path.join(DB_FILE).is_file() {
            continue;
        }
        let created_at = entry
            .metadata()
            .ok()
            .and_then(|meta| meta.modified().ok())
            .and_then(|modified| modified.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_millis() as i64)
            .map(normalize_to_ms)
            .unwrap_or_else(now_ms);
        let (old_uid, new_uid) =
            read_affected(&path.join("affected_rows.json")).unwrap_or((None, None));
        out.push(BackupInfo {
            name,
            path: path.to_string_lossy().into_owned(),
            kind,
            created_at,
            size_bytes: paths::dir_size(&path),
            has_wal: path.join("workbuddy.db-wal").is_file(),
            has_settings: path.join("settings.json").is_file(),
            old_uid,
            new_uid,
        });
    }
    out.sort_by(|a, b| {
        b.created_at
            .cmp(&a.created_at)
            .then_with(|| b.name.cmp(&a.name))
    });
    Ok(out)
}
