mod common;

use std::path::PathBuf;
use std::time::Duration;

use common::provider;
use sillyworkbuddy_core::launch;
use sillyworkbuddy_core::models::{CurrentAccount, SwitchState};
use sillyworkbuddy_core::processes;
use sillyworkbuddy_core::switch::{self, SwitchMonitor};

fn account(uid: &str) -> CurrentAccount {
    CurrentAccount {
        uid: uid.to_string(),
        nickname: Some("昵称".to_string()),
        saved_at: Some(1),
        inferred: false,
        snapshot_exists: true,
    }
}

#[test]
fn test_process_filter_excludes_services_and_self() {
    let names = processes::workbuddy_processes(&provider(&[
        "WorkBuddy.exe",
        "WorkBuddy Remote Service",
        "WorkBuddy Update Service",
        "SillyWorkbuddy.exe",
        "chrome.exe",
    ]));
    assert_eq!(names, vec!["WorkBuddy.exe".to_string()]);
}

#[test]
fn test_launcher_first_existing_is_injectable() {
    let chosen = launch::first_existing(
        vec![
            PathBuf::from("/missing/one"),
            PathBuf::from("/present/two"),
            PathBuf::from("/present/three"),
        ],
        |path| path.to_string_lossy().contains("/present/"),
    )
    .expect("launcher");
    assert_eq!(chosen, PathBuf::from("/present/two"));

    assert!(launch::first_existing(vec![PathBuf::from("/missing/one")], |_path| false).is_none());
}

#[test]
fn test_switch_monitor_requires_two_signed_out_observations() {
    let mut monitor = SwitchMonitor::new("uid-a");
    assert_eq!(monitor.observe(None), None);
    assert!(matches!(
        monitor.observe(None),
        Some(SwitchState::SignedOut)
    ));
}

#[test]
fn test_switch_monitor_detects_changed_account() {
    let mut monitor = SwitchMonitor::new("uid-a");
    let changed = monitor.observe(Some(&account("uid-b")));
    match changed {
        Some(SwitchState::Changed { uid, nickname }) => {
            assert_eq!(uid, "uid-b");
            assert_eq!(nickname.as_deref(), Some("昵称"));
        }
        other => panic!("expected changed, got {other:?}"),
    }
}

#[test]
fn test_switch_monitor_reports_same_account_after_sign_out() {
    let mut monitor = SwitchMonitor::new("uid-a");
    assert!(monitor.observe(None).is_none());
    assert!(matches!(
        monitor.observe(None),
        Some(SwitchState::SignedOut)
    ));
    assert!(matches!(
        monitor.observe(Some(&account("uid-a"))),
        Some(SwitchState::SameAccountReturned { .. })
    ));
}

#[test]
fn test_switch_monitor_stays_quiet_while_same_account() {
    let mut monitor = SwitchMonitor::new("uid-a");
    assert!(monitor.observe(Some(&account("uid-a"))).is_none());
    assert!(monitor.observe(Some(&account("uid-a"))).is_none());
}

#[test]
fn test_switch_poll_interval_ramps_down() {
    assert_eq!(
        switch::poll_interval(Duration::from_secs(0)),
        Duration::from_secs(1)
    );
    assert_eq!(
        switch::poll_interval(Duration::from_secs(29)),
        Duration::from_secs(1)
    );
    assert_eq!(
        switch::poll_interval(Duration::from_secs(31)),
        Duration::from_secs(2)
    );
}
