mod common;

use common::Fixture;
use sillyworkbuddy_core::models::FileActionKind;
use sillyworkbuddy_core::{merge, plan};

#[test]
fn test_scan_finds_accounts_from_db_and_directories() {
    let fixture = Fixture::new();
    let result = fixture.scan();

    let old = result
        .accounts
        .iter()
        .find(|account| account.uid == fixture.old)
        .expect("old account");
    assert_eq!(old.counts.sessions_local, 3);
    assert_eq!(old.counts.sessions_cloud, 2);
    assert_eq!(old.counts.spaces, 2);
    assert_eq!(old.counts.automations, 1);
    assert_eq!(old.counts.automation_delivery_outbox, 2);
    assert_eq!(old.counts.session_model_switch_events, 7);
    assert!(old.counts.personal_dir);
    assert!(old.counts.storage_personal_dir);

    let new = result
        .accounts
        .iter()
        .find(|account| account.uid == fixture.new)
        .expect("new account");
    assert!(new.likely_current);
    assert_eq!(new.nickname.as_deref(), Some("测试昵称"));
    assert_eq!(new.counts.sessions_local, 1);
    assert!(new.counts.sidebar_snapshot);

    let current = result.current.expect("current account");
    assert_eq!(current.uid, fixture.new);
    assert!(!current.inferred);

    let dir_only = result
        .accounts
        .iter()
        .find(|account| account.uid == fixture.dir_only)
        .expect("directory-only account");
    assert_bytes_zero(dir_only);
}

fn assert_bytes_zero(account: &sillyworkbuddy_core::models::Account) {
    assert_eq!(account.counts.movable_rows(), 0);
    assert_eq!(account.counts.total_sessions(), 0);
    assert!(account.counts.personal_dir);
}

#[test]
fn test_scan_normalizes_seconds_and_milliseconds() {
    let fixture = Fixture::new();
    let result = fixture.scan();
    let old = result
        .accounts
        .iter()
        .find(|account| account.uid == fixture.old)
        .unwrap();
    let new = result
        .accounts
        .iter()
        .find(|account| account.uid == fixture.new)
        .unwrap();
    assert!(new.last_activity.unwrap() > old.last_activity.unwrap());
    // 旧账号最近的会话是云端会话（秒时间戳），应被换算为毫秒。
    assert_eq!(old.last_activity, Some(1_700_000_100_000));
    assert_eq!(new.last_activity, Some(1_700_000_500_000));
}

#[test]
fn test_plan_matches_preview_without_writing() {
    let fixture = Fixture::new();
    let db_before = fixture.db_bytes();
    let bootstrap_before = std::fs::read(
        fixture
            .data_dir
            .join(format!("user-{}-personal/BOOTSTRAP.md", fixture.new)),
    )
    .unwrap();

    let plan = fixture.plan();
    assert_eq!(plan.old_uid, fixture.old);
    assert_eq!(plan.new_uid, fixture.new);
    assert_eq!(plan.expected.sessions_local, 3);
    assert_eq!(plan.expected.sessions_cloud_stay, 2);
    assert_eq!(plan.expected.spaces, 2);
    assert_eq!(plan.expected.automations, 1);
    assert_eq!(plan.expected.automation_delivery_outbox, 2);
    assert_eq!(plan.expected.session_model_switch_events, 6);

    assert!(plan.file_actions.iter().any(
        |action| action.action == FileActionKind::Copied && action.path.ends_with("MEMORY.md")
    ));
    assert!(plan.file_actions.iter().any(|action| {
        action.action == FileActionKind::Merged
            && action
                .path
                .ends_with("storage/user-test-new-account-personal/global/skill-picker.json")
    }));
    assert!(plan
        .file_actions
        .iter()
        .any(|action| action.action == FileActionKind::KeptTargetSidecar
            && action.path.contains(".from-old-test-old")));
    assert_eq!(plan.file_conflicts, 2);

    assert_eq!(
        fixture.db_bytes(),
        db_before,
        "plan must not modify the database"
    );
    let bootstrap_after = std::fs::read(
        fixture
            .data_dir
            .join(format!("user-{}-personal/BOOTSTRAP.md", fixture.new)),
    )
    .unwrap();
    assert_eq!(
        bootstrap_after, bootstrap_before,
        "plan must not modify personal files"
    );
    assert!(!plan.fingerprint.is_empty());
}

#[test]
fn test_fingerprint_is_stable_and_changes_with_data() {
    let fixture = Fixture::new();
    let first = plan::compute_fingerprint(&fixture.data_dir, &fixture.old, &fixture.new).unwrap();
    let second = plan::compute_fingerprint(&fixture.data_dir, &fixture.old, &fixture.new).unwrap();
    assert_eq!(first, second);

    let conn = fixture.open();
    conn.execute(
        "INSERT INTO sessions (id, user_id, transport, last_activity_at, updated_at) VALUES ('drift', ?1, 'local', 1, 1)",
        (&fixture.old,),
    )
    .unwrap();
    drop(conn);
    let third = plan::compute_fingerprint(&fixture.data_dir, &fixture.old, &fixture.new).unwrap();
    assert_ne!(first, third);
}

#[test]
fn test_plan_rejects_same_account_and_empty_source() {
    let fixture = Fixture::new();
    let same = plan::build_plan(&fixture.data_dir, &fixture.old, &fixture.old);
    assert!(same.is_err());

    let empty = plan::build_plan(&fixture.data_dir, &fixture.dir_only, &fixture.new);
    assert!(empty.is_err());
}

#[test]
fn test_union_merge_target_wins_and_preserves_order() {
    let old = serde_json::json!({
        "a": 1,
        "list": ["old-1", "shared"],
        "nested": {"x": "old", "onlyOld": true}
    });
    let new = serde_json::json!({
        "a": 2,
        "list": ["new-1", "shared"],
        "nested": {"x": "new"}
    });
    let merged = merge::union_merge(&old, &new);
    assert_eq!(merged["a"], 2);
    assert_eq!(
        merged["list"],
        serde_json::json!(["new-1", "shared", "old-1"])
    );
    assert_eq!(merged["nested"]["x"], "new");
    assert_eq!(merged["nested"]["onlyOld"], true);
}
