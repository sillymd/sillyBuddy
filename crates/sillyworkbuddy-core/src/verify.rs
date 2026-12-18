use std::path::Path;

use crate::db;
use crate::error::Result;
use crate::models::{LeftoverRow, VerifyItem, VerifyReport, VerifyStatus};
use crate::paths;
use crate::scan;
use crate::time::now_ms;
use crate::DB_FILE;

fn classify(mut rows: Vec<LeftoverRow>, old_cloud_sessions: u64) -> Vec<LeftoverRow> {
    for row in &mut rows {
        row.expected = match row.table.as_str() {
            "sessions" => row.count <= old_cloud_sessions,
            "session_model_switch_events" => true,
            _ => false,
        };
    }
    rows
}

pub fn verify(data_dir: &Path, old_uid: &str, new_uid: &str) -> Result<VerifyReport> {
    let old_uid = paths::normalize_uid(old_uid);
    let new_uid = paths::normalize_uid(new_uid);
    if old_uid == new_uid {
        return Err(crate::error::CoreError::InvalidInput(
            "校验的源账号与目标账号不能相同".to_string(),
        ));
    }
    let db_path = data_dir.join(DB_FILE);
    let conn = db::open_readonly(&db_path)?;

    let mut old_counts = db::counts_for(&conn, &old_uid)?;
    let mut new_counts = db::counts_for(&conn, &new_uid)?;
    scan::attach_dir_flags(data_dir, &old_uid, &mut old_counts);
    scan::attach_dir_flags(data_dir, &new_uid, &mut new_counts);

    let leftover = classify(
        db::leftover_rows(&conn, &old_uid)?,
        old_counts.sessions_cloud,
    );
    let quick = db::quick_check(&conn).unwrap_or_else(|err| format!("检查失败：{err}"));

    let mut items = Vec::new();
    items.push(VerifyItem {
        key: "old_local_zero".to_string(),
        label: "旧账号本地会话已清空".to_string(),
        status: if old_counts.sessions_local == 0 {
            VerifyStatus::Pass
        } else {
            VerifyStatus::Fail
        },
        detail: format!("旧账号仍剩 {} 条本地会话", old_counts.sessions_local),
    });

    let took_over = new_counts.sessions_local + new_counts.spaces + new_counts.automations > 0;
    items.push(VerifyItem {
        key: "new_took_over".to_string(),
        label: "新账号已接管迁移数据".to_string(),
        status: if took_over {
            VerifyStatus::Pass
        } else {
            VerifyStatus::Warn
        },
        detail: format!(
            "本地会话 {} · 空间 {} · 自动任务 {}",
            new_counts.sessions_local, new_counts.spaces, new_counts.automations
        ),
    });

    items.push(VerifyItem {
        key: "cloud_retained".to_string(),
        label: "云端会话保留在旧账号".to_string(),
        status: VerifyStatus::Pass,
        detail: if old_counts.sessions_cloud > 0 {
            format!(
                "{} 个云端会话归 WorkBuddy 服务端，无法本地迁移",
                old_counts.sessions_cloud
            )
        } else {
            "源账号没有云端会话".to_string()
        },
    });

    let unexpected: Vec<&LeftoverRow> = leftover.iter().filter(|row| !row.expected).collect();
    items.push(VerifyItem {
        key: "leftover".to_string(),
        label: "旧账号遗留数据可解释".to_string(),
        status: if unexpected.is_empty() {
            VerifyStatus::Pass
        } else {
            VerifyStatus::Fail
        },
        detail: if unexpected.is_empty() {
            "只剩预期的云端会话与其模型切换事件".to_string()
        } else {
            unexpected
                .iter()
                .map(|row| format!("{}.{}: {}", row.table, row.column, row.count))
                .collect::<Vec<_>>()
                .join("；")
        },
    });

    items.push(VerifyItem {
        key: "quick_check".to_string(),
        label: "数据库完整性".to_string(),
        status: if quick.eq_ignore_ascii_case("ok") {
            VerifyStatus::Pass
        } else {
            VerifyStatus::Fail
        },
        detail: quick,
    });

    items.push(VerifyItem {
        key: "sidebar".to_string(),
        label: "新账号侧栏快照".to_string(),
        status: if new_counts.sidebar_snapshot {
            VerifyStatus::Pass
        } else {
            VerifyStatus::Warn
        },
        detail: if new_counts.sidebar_snapshot {
            "已存在，重启 WorkBuddy 后会自动刷新".to_string()
        } else {
            "尚未生成，启动 WorkBuddy 并等待侧栏加载后再刷新".to_string()
        },
    });

    items.push(VerifyItem {
        key: "automations".to_string(),
        label: "自动任务触发时间".to_string(),
        status: if new_counts.automations > 0 {
            VerifyStatus::Warn
        } else {
            VerifyStatus::Pass
        },
        detail: if new_counts.automations > 0 {
            format!(
                "{} 个自动任务已归新账号，请确认没有到期任务立即执行",
                new_counts.automations
            )
        } else {
            "没有迁移自动任务".to_string()
        },
    });

    items.push(VerifyItem {
        key: "personal".to_string(),
        label: "个人记忆与偏好".to_string(),
        status: if new_counts.personal_dir {
            VerifyStatus::Pass
        } else if old_counts.personal_dir {
            VerifyStatus::Warn
        } else {
            VerifyStatus::Pass
        },
        detail: if new_counts.personal_dir {
            "新账号个人目录存在".to_string()
        } else {
            "未发现新账号个人目录；若旧账号有记忆文件，请检查迁移备份".to_string()
        },
    });

    let warnings = items
        .iter()
        .filter(|item| item.status == VerifyStatus::Warn)
        .count();
    let failures = items
        .iter()
        .filter(|item| item.status == VerifyStatus::Fail)
        .count();
    let summary = if failures > 0 {
        format!("存在 {failures} 项失败，请查看详情或从备份恢复")
    } else if warnings > 0 {
        format!("迁移完成，有 {warnings} 项需要人工确认")
    } else {
        "全部检查通过".to_string()
    };

    Ok(VerifyReport {
        old_uid,
        new_uid,
        old_counts,
        new_counts,
        leftover,
        items,
        ok: failures == 0,
        summary,
        generated_at: now_ms(),
    })
}
