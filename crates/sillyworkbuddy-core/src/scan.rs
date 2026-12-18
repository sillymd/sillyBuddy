use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use crate::db;
use crate::error::Result;
use crate::models::{Account, AccountCounts, CurrentAccount, ScanResult};
use crate::paths;
use crate::snapshot;
use crate::time;
use crate::DB_FILE;

/// 把个人目录 / 侧栏快照的存在状态补进计数。
pub fn attach_dir_flags(data_dir: &Path, uid: &str, counts: &mut AccountCounts) {
    counts.personal_dir = data_dir.join(format!("user-{uid}-personal")).is_dir();
    counts.storage_personal_dir = data_dir
        .join("storage")
        .join(format!("user-{uid}-personal"))
        .is_dir();
    counts.sidebar_snapshot = snapshot::sidebar_snapshot_path(data_dir, uid).is_file();
}

fn uid_from_personal_name(name: &str) -> Option<String> {
    let uid = name.strip_prefix("user-")?.strip_suffix("-personal")?;
    paths::is_valid_uid(uid).then(|| uid.to_string())
}

fn collect_dir_uids(data_dir: &Path, out: &mut BTreeSet<String>) {
    if let Ok(entries) = fs::read_dir(data_dir) {
        for entry in entries.flatten() {
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if !file_type.is_dir() {
                continue;
            }
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if let Some(uid) = uid_from_personal_name(&name) {
                out.insert(uid);
            } else if paths::is_valid_uid(&name)
                && snapshot::sidebar_snapshot_path(data_dir, &name).is_file()
            {
                out.insert(name.into_owned());
            }
        }
    }
    let storage = data_dir.join("storage");
    if let Ok(entries) = fs::read_dir(&storage) {
        for entry in entries.flatten() {
            if !entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                continue;
            }
            let name = entry.file_name();
            if let Some(uid) = uid_from_personal_name(&name.to_string_lossy()) {
                out.insert(uid);
            }
        }
    }
}

/// 扫描数据目录：账号、计数、当前登录者全部运行时得出。
pub fn scan(data_dir: &Path) -> Result<ScanResult> {
    let db_path = data_dir.join(DB_FILE);
    if !db_path.is_file() {
        return Err(crate::error::CoreError::NotFound(format!(
            "数据目录中未找到 {}：{}",
            DB_FILE,
            data_dir.display()
        )));
    }

    let conn = db::open_readonly(&db_path)?;
    let mut uids = db::all_uids(&conn)?;
    collect_dir_uids(data_dir, &mut uids);

    let mut warnings = Vec::new();
    let mut current = match snapshot::read_current_account_stable(data_dir) {
        Ok(current) => current,
        Err(err) => {
            warnings.push(format!(
                "当前登录快照读取失败（{}），已改为根据最近活动推断。",
                err
            ));
            None
        }
    };
    if let Some(account) = &current {
        if paths::is_valid_uid(&account.uid) {
            uids.insert(account.uid.clone());
        }
    }

    let mut accounts = Vec::new();
    for uid in uids {
        let mut counts = db::counts_for(&conn, &uid)?;
        attach_dir_flags(data_dir, &uid, &mut counts);
        let last_activity = db::last_activity(&conn, &uid)?;
        let nickname = current
            .as_ref()
            .filter(|account| account.uid == uid)
            .and_then(|account| account.nickname.clone());
        accounts.push(Account {
            uid,
            nickname,
            counts,
            last_activity,
            likely_current: false,
        });
    }

    if current.is_none() {
        if let Some(best) = accounts
            .iter()
            .filter(|account| account.last_activity.is_some())
            .max_by_key(|account| account.last_activity)
        {
            current = Some(CurrentAccount {
                uid: best.uid.clone(),
                nickname: None,
                saved_at: best.last_activity,
                inferred: true,
                snapshot_exists: false,
            });
        }
    }

    if let Some(account) = &current {
        for candidate in &mut accounts {
            candidate.likely_current = candidate.uid == account.uid;
            if candidate.likely_current && candidate.nickname.is_none() {
                candidate.nickname = account.nickname.clone();
            }
        }
    }

    accounts.sort_by(|a, b| {
        b.likely_current
            .cmp(&a.likely_current)
            .then_with(|| {
                b.last_activity
                    .unwrap_or_default()
                    .cmp(&a.last_activity.unwrap_or_default())
            })
            .then_with(|| b.counts.movable_rows().cmp(&a.counts.movable_rows()))
            .then_with(|| a.uid.cmp(&b.uid))
    });

    if accounts.is_empty() {
        warnings.push("数据库中还没有任何账号数据。".to_string());
    }
    if let Some(account) = &current {
        if account.inferred {
            warnings.push(
                "未找到 account-snapshot.json，当前账号是从最近活动推断的，仅供参考。".to_string(),
            );
        }
    } else if !accounts.is_empty() {
        warnings.push("未能确定当前登录账号，请以 WorkBuddy 内的账号页为准。".to_string());
    }

    Ok(ScanResult {
        data_dir: data_dir.to_string_lossy().into_owned(),
        db_path: db_path.to_string_lossy().into_owned(),
        db_present: true,
        accounts,
        current,
        warnings,
        scanned_at: time::now_ms(),
    })
}
