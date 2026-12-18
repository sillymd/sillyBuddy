use std::path::{Path, PathBuf};

use crate::backup;
use crate::db;
use crate::error::{CoreError, Result};
use crate::fsutil;
use crate::models::{RestoreOptions, RestoreResult};
use crate::paths;
use crate::processes::{self, ProcessProvider};
use crate::progress::{emit, CancelToken, ProgressSink};
use crate::DB_FILE;

fn validate_backup(data_dir: &Path, backup: &Path) -> Result<()> {
    if !backup.is_dir() {
        return Err(CoreError::NotFound(format!(
            "备份目录不存在：{}",
            backup.display()
        )));
    }
    if !paths::is_within(data_dir, backup) {
        return Err(CoreError::Refused("只允许恢复数据目录内的备份".to_string()));
    }
    let name = backup
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if !name.starts_with(backup::MIGRATE_PREFIX) && !name.starts_with(backup::PRERESTORE_PREFIX) {
        return Err(CoreError::Refused(
            "只能恢复 backup-migrate-* / backup-prerestore-* 目录".to_string(),
        ));
    }
    if !backup.join(DB_FILE).is_file() {
        return Err(CoreError::Refused(
            "备份目录中没有 workbuddy.db，无法恢复".to_string(),
        ));
    }
    Ok(())
}

fn backup_personal_dirs(backup: &Path) -> Vec<PathBuf> {
    backup::all_personal_dirs(backup)
}

/// 恢复备份：先为当前状态再做一份 pre-restore 备份，然后替换数据库与个人目录。
pub fn restore_backup(
    data_dir: &Path,
    options: &RestoreOptions,
    provider: &dyn ProcessProvider,
    progress: &ProgressSink<'_>,
    cancel: &CancelToken,
    operation_id: &str,
) -> Result<RestoreResult> {
    let backup = PathBuf::from(options.backup_dir.trim());
    validate_backup(data_dir, &backup)?;
    emit(
        progress,
        operation_id,
        "preflight",
        3,
        "检查 WorkBuddy 是否已退出…",
    );
    cancel.check()?;

    let running = processes::workbuddy_processes(provider);
    if !running.is_empty() {
        return Err(CoreError::Refused(format!(
            "WorkBuddy 正在运行（{}）。请完全退出后再恢复",
            running.join("、")
        )));
    }

    let current_db = data_dir.join(DB_FILE);
    if current_db.is_file() {
        let conn = db::open_readwrite(&current_db)?;
        db::checkpoint(&conn)?;
    }
    cancel.check()?;

    emit(
        progress,
        operation_id,
        "backup",
        8,
        "正在为当前状态创建安全备份…",
    );
    let pre_restore = backup::create_prerestore_backup(data_dir)?;
    emit(
        progress,
        operation_id,
        "backup",
        25,
        format!("安全备份：{}", pre_restore.display()),
    );
    cancel.check()?;

    emit(progress, operation_id, "database", 35, "正在恢复数据库…");
    fsutil::remove_if_exists(&data_dir.join("workbuddy.db-wal"))?;
    fsutil::remove_if_exists(&data_dir.join("workbuddy.db-shm"))?;
    fsutil::atomic_copy_replace(&backup.join(DB_FILE), &current_db)?;
    let mut warnings = Vec::new();
    if backup.join("workbuddy.db-wal").is_file() {
        fsutil::copy_file(
            &backup.join("workbuddy.db-wal"),
            &data_dir.join("workbuddy.db-wal"),
        )?;
    } else {
        warnings.push(
            "该备份不含 WAL 文件（数据已合并进主数据库），已直接恢复 workbuddy.db。".to_string(),
        );
    }

    let mut restored_personal = 0u64;
    if options.restore_personal {
        emit(progress, operation_id, "files", 55, "正在恢复个人目录…");
        for src in backup_personal_dirs(&backup) {
            let rel = src.strip_prefix(&backup).unwrap_or(&src);
            let dst = data_dir.join(rel);
            fsutil::remove_if_exists(&dst)?;
            fsutil::copy_dir(&src, &dst)?;
            restored_personal += 1;
        }
    } else {
        warnings.push("已跳过个人目录恢复，仅恢复数据库。".to_string());
    }

    let mut restored_settings = false;
    if options.restore_settings && backup.join("settings.json").is_file() {
        fsutil::copy_file(
            &backup.join("settings.json"),
            &data_dir.join("settings.json"),
        )?;
        restored_settings = true;
    }

    emit(
        progress,
        operation_id,
        "finalize",
        85,
        "正在合并 WAL 并检查数据库…",
    );
    let quick_ok = {
        let conn = db::open_readonly(&current_db)?;
        if let Err(err) = db::checkpoint(&conn) {
            warnings.push(format!("WAL 合并失败：{err}"));
        }
        db::quick_check(&conn)
            .map(|value| value.eq_ignore_ascii_case("ok"))
            .unwrap_or(false)
    };

    emit(progress, operation_id, "done", 100, "恢复完成");
    Ok(RestoreResult {
        pre_restore_backup: pre_restore.to_string_lossy().into_owned(),
        restored_db: true,
        restored_personal,
        restored_settings,
        quick_check_ok: quick_ok,
        warnings,
    })
}
