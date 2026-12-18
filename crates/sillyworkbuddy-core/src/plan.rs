use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use crate::db;
use crate::error::{CoreError, Result};
use crate::merge;
use crate::models::{MigrationPlan, PlanCounts, PlanWarning};
use crate::paths;
use crate::scan;
use crate::time;
use crate::DB_FILE;

fn hash_value<T: Hash>(hasher: &mut impl Hasher, value: &T) {
    value.hash(hasher);
}

fn dir_signature(hasher: &mut impl Hasher, dir: &Path) {
    if !dir.is_dir() {
        hash_value(hasher, &0u8);
        return;
    }
    hash_value(hasher, &1u8);
    for entry in walkdir::WalkDir::new(dir).follow_links(false) {
        let Ok(entry) = entry else { continue };
        if !entry.file_type().is_file() {
            continue;
        }
        let rel = entry.path().strip_prefix(dir).unwrap_or(entry.path());
        hash_value(hasher, &rel.to_string_lossy().to_string());
        if let Ok(meta) = entry.metadata() {
            hash_value(hasher, &meta.len());
            if let Ok(modified) = meta.modified() {
                if let Ok(duration) = modified.duration_since(UNIX_EPOCH) {
                    hash_value(hasher, &duration.as_nanos());
                }
            }
        }
    }
}

/// 预览指纹：数据库文件尺寸/修改时间、双方计数、个人目录文件签名。
pub fn compute_fingerprint(data_dir: &Path, old_uid: &str, new_uid: &str) -> Result<String> {
    let db_path = data_dir.join(DB_FILE);
    let meta = fs::metadata(&db_path)?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    hash_value(&mut hasher, &meta.len());
    if let Ok(modified) = meta.modified() {
        if let Ok(duration) = modified.duration_since(UNIX_EPOCH) {
            hash_value(&mut hasher, &duration.as_nanos());
        }
    }
    let conn = db::open_readonly(&db_path)?;
    let old = db::counts_for(&conn, old_uid)?;
    let new = db::counts_for(&conn, new_uid)?;
    let events = db::switch_events_for_local_sessions(&conn, old_uid)?;
    hash_value(&mut hasher, &old);
    hash_value(&mut hasher, &new);
    hash_value(&mut hasher, &events);
    drop(conn);

    for uid in [old_uid, new_uid] {
        for dir in personal_dirs(data_dir, uid) {
            dir_signature(&mut hasher, &dir);
        }
    }
    Ok(format!("{:016x}", hasher.finish()))
}

fn personal_dirs(data_dir: &Path, uid: &str) -> [PathBuf; 2] {
    [
        data_dir.join(format!("user-{uid}-personal")),
        data_dir
            .join("storage")
            .join(format!("user-{uid}-personal")),
    ]
}

/// 构建迁移预览；全程只读，不写任何文件。
pub fn build_plan(data_dir: &Path, old_uid: &str, new_uid: &str) -> Result<MigrationPlan> {
    let old_uid = paths::normalize_uid(old_uid);
    let new_uid = paths::normalize_uid(new_uid);
    if !paths::is_valid_uid(&old_uid) || !paths::is_valid_uid(&new_uid) {
        return Err(CoreError::InvalidInput("账号 uid 不合法".to_string()));
    }
    if old_uid == new_uid {
        return Err(CoreError::InvalidInput(
            "源账号与目标账号不能相同".to_string(),
        ));
    }
    let db_path = data_dir.join(DB_FILE);
    if !db_path.is_file() {
        return Err(CoreError::NotFound(format!("数据目录中未找到 {}", DB_FILE)));
    }

    let conn = db::open_readonly(&db_path)?;
    let mut old_counts = db::counts_for(&conn, &old_uid)?;
    let mut new_counts = db::counts_for(&conn, &new_uid)?;
    scan::attach_dir_flags(data_dir, &old_uid, &mut old_counts);
    scan::attach_dir_flags(data_dir, &new_uid, &mut new_counts);
    let switch_events = db::switch_events_for_local_sessions(&conn, &old_uid)?;
    drop(conn);

    if old_counts.movable_rows() == 0 {
        return Err(CoreError::Refused(
            "源账号没有可迁移的数据（uid 可能不正确，或迁移已完成）".to_string(),
        ));
    }

    let expected = PlanCounts {
        sessions_local: old_counts.sessions_local,
        sessions_cloud_stay: old_counts.sessions_cloud,
        spaces: old_counts.spaces,
        automations: old_counts.automations,
        automation_delivery_outbox: old_counts.automation_delivery_outbox,
        session_model_switch_events: switch_events,
    };

    let (file_actions, file_conflicts) = merge::preview_merge(data_dir, &old_uid, &new_uid)?;

    let mut warnings = Vec::new();
    if old_counts.sessions_local == 0 {
        warnings.push(PlanWarning {
            code: "NO_LOCAL_SESSIONS".to_string(),
            message: "源账号没有本地会话，只有空间/自动任务会迁移。".to_string(),
        });
    }
    if old_counts.sessions_cloud > 0 {
        warnings.push(PlanWarning {
            code: "CLOUD_SESSIONS_STAY".to_string(),
            message: format!(
                "{} 个云端会话保存在 WorkBuddy 服务端，仍归旧账号，无法本地迁移。",
                old_counts.sessions_cloud
            ),
        });
    }
    if old_counts.automations > 0 {
        warnings.push(PlanWarning {
            code: "AUTOMATIONS_MIGRATE".to_string(),
            message: format!(
                "{} 个自动任务会归到新账号；已到期的任务可能在 WorkBuddy 重启后立即触发，建议先确认。",
                old_counts.automations
            ),
        });
    }
    if file_conflicts > 0 {
        warnings.push(PlanWarning {
            code: "FILE_CONFLICTS".to_string(),
            message: format!(
                "{file_conflicts} 个个人文件与目标账号冲突：保留目标版本，旧版本另存为 .from-old-* 副本。"
            ),
        });
    }
    if new_counts.sessions_local > 0 || new_counts.spaces > 0 {
        warnings.push(PlanWarning {
            code: "TARGET_HAS_DATA".to_string(),
            message: "目标账号已有数据，迁移会与其合并（目标账号优先）。".to_string(),
        });
    }

    let fingerprint = compute_fingerprint(data_dir, &old_uid, &new_uid)?;

    Ok(MigrationPlan {
        data_dir: data_dir.to_string_lossy().into_owned(),
        db_path: db_path.to_string_lossy().into_owned(),
        old_uid,
        new_uid,
        old: old_counts,
        new: new_counts,
        expected,
        file_actions,
        file_conflicts,
        warnings,
        fingerprint,
        built_at: time::now_ms(),
    })
}
