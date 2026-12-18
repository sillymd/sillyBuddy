mod common;

use std::fs;
use std::path::PathBuf;

use common::Fixture;
use sillyworkbuddy_core::migrate::{apply_migration, ApplyOptions};
use sillyworkbuddy_core::models::{MigrationProgress, RestoreOptions};
use sillyworkbuddy_core::progress::CancelToken;
use sillyworkbuddy_core::restore::restore_backup;

fn run_migration(
    fixture: &Fixture,
) -> Result<sillyworkbuddy_core::models::MigrateResult, sillyworkbuddy_core::CoreError> {
    let plan = fixture.plan();
    let progress_fn = |_progress: MigrationProgress| {};
    let progress: &(dyn Fn(MigrationProgress) + Send + Sync) = &progress_fn;
    let provider = common::provider(&[]);
    let cancel = CancelToken::new();
    let options = ApplyOptions {
        data_dir: &fixture.data_dir,
        expected_fingerprint: &plan.fingerprint,
        provider: &provider,
        progress,
        cancel: &cancel,
        operation_id: "test-op",
    };
    apply_migration(&plan, &options)
}

fn run_restore(fixture: &Fixture, backup: &str) -> sillyworkbuddy_core::models::RestoreResult {
    let progress_fn = |_progress: MigrationProgress| {};
    let progress: &(dyn Fn(MigrationProgress) + Send + Sync) = &progress_fn;
    let provider = common::provider(&[]);
    let cancel = CancelToken::new();
    let options = RestoreOptions {
        backup_dir: backup.to_string(),
        restore_personal: true,
        restore_settings: false,
    };
    restore_backup(
        &fixture.data_dir,
        &options,
        &provider,
        progress,
        &cancel,
        "test-restore",
    )
    .expect("restore")
}

fn scalar(conn: &rusqlite::Connection, sql: &str, uid: &str) -> i64 {
    conn.query_row(sql, (uid,), |row| row.get(0)).unwrap()
}

#[test]
fn test_apply_moves_local_only_and_merges_files() {
    let fixture = Fixture::new();
    let result = run_migration(&fixture).expect("migration");
    assert_eq!(result.db_rows["sessions_local"], 3);
    assert_eq!(result.db_rows["spaces"], 2);
    assert_eq!(result.db_rows["automations"], 1);
    assert_eq!(result.db_rows["automation_delivery_outbox"], 2);
    assert_eq!(result.db_rows["session_model_switch_events"], 6);

    let conn = fixture.open();
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM sessions WHERE user_id=?1 AND transport='local'",
            &fixture.old
        ),
        0
    );
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM sessions WHERE user_id=?1 AND transport='cloud'",
            &fixture.old
        ),
        2
    );
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM sessions WHERE user_id=?1 AND transport='local'",
            &fixture.new
        ),
        4
    );
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM spaces WHERE user_id=?1",
            &fixture.new
        ),
        3
    );
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM automations WHERE owner_user_id=?1",
            &fixture.new
        ),
        1
    );
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM session_model_switch_events WHERE user_id=?1",
            &fixture.new
        ),
        7
    );
    // 诱饵表（account_id）不在迁移白名单内，必须原样保留。
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM accounts WHERE account_id=?1",
            &fixture.old
        ),
        1
    );
    drop(conn);

    let backup = PathBuf::from(&result.backup_dir);
    assert!(backup.join("workbuddy.db").is_file());
    assert!(backup.join("affected_rows.json").is_file());
    assert!(backup
        .join(format!("user-{}-personal", fixture.old))
        .is_dir());
    assert!(backup
        .join(format!("storage/user-{}-personal", fixture.new))
        .is_dir());

    let new_dir = fixture
        .data_dir
        .join(format!("user-{}-personal", fixture.new));
    assert_eq!(
        fs::read_to_string(new_dir.join("BOOTSTRAP.md")).unwrap(),
        "new bootstrap"
    );
    assert_eq!(
        fs::read_to_string(new_dir.join("MEMORY.md")).unwrap(),
        "old memory"
    );
    let sidecar = new_dir.join("BOOTSTRAP.from-old-test-old.md");
    assert!(sidecar.is_file());

    let merged: serde_json::Value = serde_json::from_str(
        &fs::read_to_string(fixture.data_dir.join("storage").join(format!(
            "user-{}-personal/global/skill-picker.json",
            fixture.new
        )))
        .unwrap(),
    )
    .unwrap();
    assert_eq!(
        merged["items"],
        serde_json::json!(["new-skill", "old-skill"])
    );
    assert_eq!(merged["onlyOld"], true);

    let leftover_accounts = result
        .leftover
        .iter()
        .find(|row| row.table == "accounts")
        .expect("decoy leftover");
    assert!(!leftover_accounts.expected);
    let sessions_left = result
        .leftover
        .iter()
        .find(|row| row.table == "sessions")
        .expect("cloud sessions leftover");
    assert!(sessions_left.expected);

    let report = sillyworkbuddy_core::verify::verify(&fixture.data_dir, &fixture.old, &fixture.new)
        .expect("verify");
    assert!(!report.ok, "decoy table must fail verification");

    let conn = fixture.open();
    conn.execute(
        "DELETE FROM accounts WHERE account_id = ?1",
        (&fixture.old,),
    )
    .unwrap();
    drop(conn);
    let report = sillyworkbuddy_core::verify::verify(&fixture.data_dir, &fixture.old, &fixture.new)
        .expect("verify");
    assert!(report.ok, "report: {}", report.summary);
    assert!(report.items.iter().any(|item| item.key == "automations"
        && item.status == sillyworkbuddy_core::models::VerifyStatus::Warn));
    assert!(report
        .items
        .iter()
        .any(|item| item.key == "cloud_retained" && item.detail.contains("2 个云端会话")));
}

#[test]
fn test_apply_refuses_when_workbuddy_running() {
    let fixture = Fixture::new();
    let plan = fixture.plan();
    let before = fixture.db_bytes();
    let progress_fn = |_progress: MigrationProgress| {};
    let progress: &(dyn Fn(MigrationProgress) + Send + Sync) = &progress_fn;
    let provider = common::provider(&["WorkBuddy.exe", "WorkBuddy Remote Service"]);
    let cancel = CancelToken::new();
    let options = ApplyOptions {
        data_dir: &fixture.data_dir,
        expected_fingerprint: &plan.fingerprint,
        provider: &provider,
        progress,
        cancel: &cancel,
        operation_id: "test-refuse",
    };
    let error = apply_migration(&plan, &options).unwrap_err();
    assert_eq!(error.code(), "REFUSED");
    assert_eq!(
        fixture.db_bytes(),
        before,
        "refused migration must not write"
    );
}

#[test]
fn test_apply_rejects_stale_plan() {
    let fixture = Fixture::new();
    let plan = fixture.plan();
    let conn = fixture.open();
    conn.execute(
        "INSERT INTO sessions (id, user_id, transport, last_activity_at, updated_at) VALUES ('drift', ?1, 'local', 1, 1)",
        (&fixture.old,),
    )
    .unwrap();
    drop(conn);

    let progress_fn = |_progress: MigrationProgress| {};
    let progress: &(dyn Fn(MigrationProgress) + Send + Sync) = &progress_fn;
    let provider = common::provider(&[]);
    let cancel = CancelToken::new();
    let options = ApplyOptions {
        data_dir: &fixture.data_dir,
        expected_fingerprint: &plan.fingerprint,
        provider: &provider,
        progress,
        cancel: &cancel,
        operation_id: "test-drift",
    };
    let error = apply_migration(&plan, &options).unwrap_err();
    assert_eq!(error.code(), "PLAN_CHANGED");
    let conn = fixture.open();
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM sessions WHERE user_id=?1 AND transport='local'",
            &fixture.old
        ),
        4
    );
}

#[test]
fn test_transaction_failure_rolls_back_ownership() {
    let fixture = Fixture::new();
    // 触发器必须在构建预览之前创建，否则预览指纹会先因 schema 变化而被判定为 PLAN_CHANGED。
    let conn = fixture.open();
    conn.execute_batch(&format!(
        "CREATE TRIGGER fail_sessions BEFORE UPDATE ON sessions WHEN OLD.user_id = '{}' BEGIN SELECT RAISE(ABORT, 'boom'); END;",
        fixture.old
    ))
    .unwrap();
    drop(conn);
    let plan = fixture.plan();

    let progress_fn = |_progress: MigrationProgress| {};
    let progress: &(dyn Fn(MigrationProgress) + Send + Sync) = &progress_fn;
    let provider = common::provider(&[]);
    let cancel = CancelToken::new();
    let options = ApplyOptions {
        data_dir: &fixture.data_dir,
        expected_fingerprint: &plan.fingerprint,
        provider: &provider,
        progress,
        cancel: &cancel,
        operation_id: "test-rollback",
    };
    let error = apply_migration(&plan, &options).unwrap_err();
    assert_eq!(error.code(), "DB_ERROR");

    let conn = fixture.open();
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM sessions WHERE user_id=?1 AND transport='local'",
            &fixture.old
        ),
        3
    );
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM spaces WHERE user_id=?1",
            &fixture.old
        ),
        2
    );
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM session_model_switch_events WHERE user_id=?1",
            &fixture.old
        ),
        7
    );
}

#[test]
fn test_restore_returns_ownership_and_personal_files() {
    let fixture = Fixture::clean();
    let result = run_migration(&fixture).expect("migration");
    let backups = sillyworkbuddy_core::backup::list_backups(&fixture.data_dir).unwrap();
    assert_eq!(backups.len(), 1);
    assert_eq!(
        backups[0].kind,
        sillyworkbuddy_core::models::BackupKind::Migrate
    );

    let restore = run_restore(&fixture, &result.backup_dir);
    assert!(restore.restored_db);
    assert!(restore.quick_check_ok);
    // 迁移备份包含新旧两个账号各自的 user-<uid>-personal 与 storage/user-<uid>-personal 共 4 个目录。
    assert_eq!(restore.restored_personal, 4);
    assert!(PathBuf::from(&restore.pre_restore_backup).is_dir());

    let conn = fixture.open();
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM sessions WHERE user_id=?1 AND transport='local'",
            &fixture.old
        ),
        3
    );
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM sessions WHERE user_id=?1 AND transport='local'",
            &fixture.new
        ),
        1
    );
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM spaces WHERE user_id=?1",
            &fixture.old
        ),
        2
    );
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM automations WHERE owner_user_id=?1",
            &fixture.old
        ),
        1
    );
    drop(conn);

    let new_dir = fixture
        .data_dir
        .join(format!("user-{}-personal", fixture.new));
    assert_eq!(
        fs::read_to_string(new_dir.join("BOOTSTRAP.md")).unwrap(),
        "new bootstrap"
    );
    assert!(!new_dir.join("MEMORY.md").exists());
    assert!(!new_dir.join("BOOTSTRAP.from-old-test-old.md").exists());

    let backups = sillyworkbuddy_core::backup::list_backups(&fixture.data_dir).unwrap();
    assert_eq!(backups.len(), 2);
}

#[test]
fn test_restore_rejects_backup_outside_data_dir() {
    let fixture = Fixture::clean();
    let outside = fixture
        .data_dir
        .parent()
        .unwrap()
        .join("backup-migrate-outside");
    fs::create_dir_all(&outside).unwrap();
    fs::copy(fixture.db(), outside.join("workbuddy.db")).unwrap();

    let progress_fn = |_progress: MigrationProgress| {};
    let progress: &(dyn Fn(MigrationProgress) + Send + Sync) = &progress_fn;
    let provider = common::provider(&[]);
    let cancel = CancelToken::new();
    let options = RestoreOptions {
        backup_dir: outside.to_string_lossy().into_owned(),
        restore_personal: true,
        restore_settings: false,
    };
    let error = restore_backup(
        &fixture.data_dir,
        &options,
        &provider,
        progress,
        &cancel,
        "test-outside",
    )
    .unwrap_err();
    assert_eq!(error.code(), "REFUSED");
}

#[test]
fn test_restore_replays_backed_up_wal() {
    let fixture = Fixture::clean();
    let backup = fixture.data_dir.join("backup-migrate-waltest");
    fs::create_dir_all(&backup).unwrap();
    fs::copy(fixture.db(), backup.join("workbuddy.db")).unwrap();

    {
        let conn = fixture.open();
        conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;")
            .unwrap();
        conn.execute(
            "INSERT INTO spaces (id, user_id, name) VALUES ('wal-space', ?1, 'WAL 空间')",
            (&fixture.old,),
        )
        .unwrap();
        let wal = fixture.data_dir.join("workbuddy.db-wal");
        assert!(
            wal.is_file(),
            "WAL file should exist while connection is open"
        );
        fs::copy(&wal, backup.join("workbuddy.db-wal")).unwrap();
    }

    let restore = run_restore(&fixture, &backup.to_string_lossy());
    assert!(restore.quick_check_ok);
    let conn = fixture.open();
    assert_eq!(
        scalar(
            &conn,
            "SELECT COUNT(*) FROM spaces WHERE user_id=?1",
            &fixture.old
        ),
        3
    );
    drop(conn);
}

#[test]
fn test_restore_old_backup_without_wal_warns() {
    let fixture = Fixture::clean();
    let backup = fixture.data_dir.join("backup-migrate-oldformat");
    fs::create_dir_all(&backup).unwrap();
    fs::copy(fixture.db(), backup.join("workbuddy.db")).unwrap();
    let restore = run_restore(&fixture, &backup.to_string_lossy());
    assert!(restore
        .warnings
        .iter()
        .any(|warning| warning.contains("不含 WAL")));
}
