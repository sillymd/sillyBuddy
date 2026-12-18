use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::time::Instant;

use rusqlite::TransactionBehavior;

use crate::backup;
use crate::db;
use crate::error::{CoreError, Result};
use crate::merge;
use crate::models::{LeftoverRow, MigrateResult, MigrationPlan};
use crate::plan;
use crate::processes::{self, ProcessProvider};
use crate::progress::{emit, CancelToken, ProgressSink};
use crate::scan;
use crate::DB_FILE;

pub struct ApplyOptions<'a> {
    pub data_dir: &'a Path,
    pub expected_fingerprint: &'a str,
    pub provider: &'a dyn ProcessProvider,
    pub progress: &'a ProgressSink<'a>,
    pub cancel: &'a CancelToken,
    pub operation_id: &'a str,
}

fn mark_expected(mut rows: Vec<LeftoverRow>, old_cloud_sessions: u64) -> Vec<LeftoverRow> {
    for row in &mut rows {
        row.expected = match row.table.as_str() {
            "sessions" => row.count <= old_cloud_sessions,
            "session_model_switch_events" => true,
            _ => false,
        };
    }
    rows
}

/// 执行迁移：进程检查 → 可写探测 → 指纹复核 → 备份 → 单事务 → 合并文件 → 复扫。
pub fn apply_migration(plan: &MigrationPlan, options: &ApplyOptions<'_>) -> Result<MigrateResult> {
    let started = Instant::now();
    let data_dir = options.data_dir;
    let old_uid = plan.old_uid.as_str();
    let new_uid = plan.new_uid.as_str();
    let op = options.operation_id;

    emit(
        options.progress,
        op,
        "preflight",
        2,
        "检查 WorkBuddy 是否已退出…",
    );
    options.cancel.check()?;

    let running = processes::workbuddy_processes(options.provider);
    if !running.is_empty() {
        return Err(CoreError::Refused(format!(
            "WorkBuddy 正在运行（{}）。请从托盘完全退出后再执行迁移",
            running.join("、")
        )));
    }

    let db_path = data_dir.join(DB_FILE);
    db::assert_writable(&db_path)?;
    options.cancel.check()?;

    emit(options.progress, op, "preflight", 5, "合并 WAL 并复核预览…");
    {
        let conn = db::open_readwrite(&db_path)?;
        db::checkpoint(&conn)?;
    }
    options.cancel.check()?;

    let fingerprint = plan::compute_fingerprint(data_dir, old_uid, new_uid)?;
    if fingerprint != options.expected_fingerprint {
        return Err(CoreError::PlanChanged);
    }

    emit(options.progress, op, "backup", 12, "正在创建迁移备份…");
    let backup_dir = backup::create_migration_backup(data_dir, old_uid, new_uid)?;
    emit(
        options.progress,
        op,
        "backup",
        30,
        format!("备份已写入 {}", backup_dir.display()),
    );
    options.cancel.check()?;

    emit(options.progress, op, "database", 38, "正在迁移数据库归属…");
    let mut db_rows: BTreeMap<String, u64> = BTreeMap::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut conn = db::open_readwrite(&db_path)?;
    {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;

        let (local_now, cloud_now, _) = db::session_transport_counts(&tx, old_uid)?;
        let spaces_now = db::count_rows(&tx, "spaces", "user_id", old_uid)?;
        let automations_now = db::count_rows(&tx, "automations", "owner_user_id", old_uid)?;
        let outbox_now =
            db::count_rows(&tx, "automation_delivery_outbox", "owner_user_id", old_uid)?;
        let expected = &plan.expected;
        if local_now != expected.sessions_local
            || cloud_now != expected.sessions_cloud_stay
            || spaces_now != expected.spaces
            || automations_now != expected.automations
            || outbox_now != expected.automation_delivery_outbox
        {
            return Err(CoreError::PlanChanged);
        }

        let ids = db::local_session_ids(&tx, old_uid)?;
        if ids.len() as u64 != expected.sessions_local {
            return Err(CoreError::PlanChanged);
        }
        let events = db::update_switch_events(&tx, old_uid, new_uid, &ids)?;
        if events != expected.session_model_switch_events {
            return Err(CoreError::PlanChanged);
        }
        db_rows.insert("session_model_switch_events".to_string(), events);

        let sessions = db::update_local_sessions(&tx, old_uid, new_uid)?;
        if sessions != expected.sessions_local {
            return Err(CoreError::PlanChanged);
        }
        db_rows.insert("sessions_local".to_string(), sessions);

        let spaces = db::update_user_column(&tx, "spaces", "user_id", old_uid, new_uid)?;
        if spaces != expected.spaces {
            return Err(CoreError::PlanChanged);
        }
        db_rows.insert("spaces".to_string(), spaces);

        let automations =
            db::update_user_column(&tx, "automations", "owner_user_id", old_uid, new_uid)?;
        if automations != expected.automations {
            return Err(CoreError::PlanChanged);
        }
        db_rows.insert("automations".to_string(), automations);

        let outbox = db::update_user_column(
            &tx,
            "automation_delivery_outbox",
            "owner_user_id",
            old_uid,
            new_uid,
        )?;
        if outbox != expected.automation_delivery_outbox {
            return Err(CoreError::PlanChanged);
        }
        db_rows.insert("automation_delivery_outbox".to_string(), outbox);

        tx.commit()?;
    }

    emit(
        options.progress,
        op,
        "database",
        60,
        "数据库已提交，正在合并 WAL…",
    );
    if let Err(err) = db::checkpoint(&conn) {
        warnings.push(format!("WAL 合并失败（已提交的数据不受影响）：{err}"));
    }
    drop(conn);

    emit(options.progress, op, "files", 66, "正在合并账号个人文件…");
    let (file_actions, partial_errors) = merge::merge_account_files(data_dir, old_uid, new_uid);
    emit(
        options.progress,
        op,
        "files",
        86,
        format!("个人文件处理完成：{} 项", file_actions.len()),
    );

    let affected = db::affected_rows_json(old_uid, new_uid, &db_rows, &file_actions);
    let affected_path = backup_dir.join("affected_rows.json");
    if let Err(err) = fs::write(
        &affected_path,
        format!(
            "{}\n",
            serde_json::to_string_pretty(&affected).unwrap_or_default()
        ),
    ) {
        warnings.push(format!("写入 affected_rows.json 失败：{err}"));
    }

    emit(options.progress, op, "finalize", 92, "正在复核迁移结果…");
    let conn = db::open_readonly(&db_path)?;
    let mut old_counts = db::counts_for(&conn, old_uid)?;
    let mut new_counts = db::counts_for(&conn, new_uid)?;
    scan::attach_dir_flags(data_dir, old_uid, &mut old_counts);
    scan::attach_dir_flags(data_dir, new_uid, &mut new_counts);
    let leftover = mark_expected(
        db::leftover_rows(&conn, old_uid)?,
        old_counts.sessions_cloud,
    );
    drop(conn);

    if old_counts.sessions_cloud > 0 {
        warnings.push(format!(
            "{} 个云端会话仍归旧账号（服务端数据，无法本地迁移）。",
            old_counts.sessions_cloud
        ));
    }
    if new_counts.automations > 0 {
        warnings.push(format!(
            "{} 个自动任务已迁移；重启 WorkBuddy 后请确认其触发时间。",
            new_counts.automations
        ));
    }

    emit(options.progress, op, "done", 100, "迁移完成");
    Ok(MigrateResult {
        backup_dir: backup_dir.to_string_lossy().into_owned(),
        db_rows,
        file_actions,
        partial_errors,
        old_counts,
        new_counts,
        leftover,
        warnings,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}
