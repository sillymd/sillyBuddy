#![allow(dead_code)]

use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use tempfile::TempDir;

use sillyworkbuddy_core::processes::ProcessProvider;

pub const OLD: &str = "test-old-account";
pub const NEW: &str = "test-new-account";
pub const THIRD: &str = "test-third-account";
pub const DIR_ONLY: &str = "test-dir-only-account";

pub struct Fixture {
    _temp: TempDir,
    pub data_dir: PathBuf,
    pub old: String,
    pub new: String,
    pub third: String,
    pub dir_only: String,
}

pub struct FakeProvider(pub Vec<String>);

impl ProcessProvider for FakeProvider {
    fn process_names(&self) -> Vec<String> {
        self.0.clone()
    }
}

pub fn provider(names: &[&str]) -> FakeProvider {
    FakeProvider(names.iter().map(|name| name.to_string()).collect())
}

impl Fixture {
    pub fn new() -> Self {
        Self::with_decoy(true)
    }

    pub fn clean() -> Self {
        Self::with_decoy(false)
    }

    fn with_decoy(decoy: bool) -> Self {
        let temp = TempDir::new().expect("tempdir");
        let data_dir = temp.path().join("data");
        fs::create_dir_all(&data_dir).expect("data dir");
        let old = OLD.to_string();
        let new = NEW.to_string();
        let third = THIRD.to_string();
        let dir_only = DIR_ONLY.to_string();
        create_db(&data_dir.join("workbuddy.db"), decoy);
        create_personal_dirs(&data_dir, &old, &new, &third, &dir_only);
        Self {
            _temp: temp,
            data_dir,
            old,
            new,
            third,
            dir_only,
        }
    }

    pub fn db(&self) -> PathBuf {
        self.data_dir.join("workbuddy.db")
    }

    pub fn open(&self) -> Connection {
        Connection::open(self.db()).expect("open fixture db")
    }

    pub fn db_bytes(&self) -> Vec<u8> {
        fs::read(self.db()).expect("read db bytes")
    }

    pub fn scan(&self) -> sillyworkbuddy_core::models::ScanResult {
        sillyworkbuddy_core::scan::scan(&self.data_dir).expect("scan")
    }

    pub fn plan(&self) -> sillyworkbuddy_core::models::MigrationPlan {
        sillyworkbuddy_core::plan::build_plan(&self.data_dir, &self.old, &self.new).expect("plan")
    }
}

fn create_db(path: &Path, decoy: bool) {
    let conn = Connection::open(path).expect("create db");
    conn.execute_batch(
        r#"
        CREATE TABLE sessions (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            transport TEXT NOT NULL,
            last_activity_at INTEGER,
            updated_at INTEGER
        );
        CREATE TABLE spaces (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT);
        CREATE TABLE automations (id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, state TEXT);
        CREATE TABLE automation_delivery_outbox (id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL);
        CREATE TABLE session_model_switch_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL,
            session_id TEXT NOT NULL
        );
        CREATE TABLE accounts (account_id TEXT, name TEXT);
        CREATE TABLE local_skills (id TEXT PRIMARY KEY, name TEXT);
        "#,
    )
    .expect("schema");

    {
        let mut stmt = conn
            .prepare("INSERT INTO sessions (id, user_id, transport, last_activity_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)")
            .unwrap();
        for index in 0..3 {
            stmt.execute((
                format!("old-local-{index}"),
                OLD,
                "local",
                1_700_000_000i64 + index as i64,
                1_700_000_000i64 + index as i64,
            ))
            .unwrap();
        }
        for index in 0..2 {
            stmt.execute((
                format!("old-cloud-{index}"),
                OLD,
                "cloud",
                1_700_000_100i64,
                1_700_000_100i64,
            ))
            .unwrap();
        }
        stmt.execute((
            "new-local-0",
            NEW,
            "local",
            1_700_000_500_000i64,
            1_700_000_500_000i64,
        ))
        .unwrap();
        for index in 0..2 {
            stmt.execute((
                format!("third-cloud-{index}"),
                THIRD,
                "cloud",
                1_650_000_000i64,
                1_650_000_000i64,
            ))
            .unwrap();
        }
    }

    conn.execute(
        "INSERT INTO spaces (id, user_id, name) VALUES ('space-old-1', ?1, '旧空间一')",
        (OLD,),
    )
    .unwrap();
    conn.execute(
        "INSERT INTO spaces (id, user_id, name) VALUES ('space-old-2', ?1, '旧空间二')",
        (OLD,),
    )
    .unwrap();
    conn.execute(
        "INSERT INTO spaces (id, user_id, name) VALUES ('space-new-1', ?1, '新空间')",
        (NEW,),
    )
    .unwrap();
    conn.execute(
        "INSERT INTO automations (id, owner_user_id, state) VALUES ('auto-old-1', ?1, 'ACTIVE')",
        (OLD,),
    )
    .unwrap();
    conn.execute(
        "INSERT INTO automation_delivery_outbox (id, owner_user_id) VALUES ('outbox-old-1', ?1)",
        (OLD,),
    )
    .unwrap();
    conn.execute(
        "INSERT INTO automation_delivery_outbox (id, owner_user_id) VALUES ('outbox-old-2', ?1)",
        (OLD,),
    )
    .unwrap();

    {
        let mut stmt = conn
            .prepare(
                "INSERT INTO session_model_switch_events (user_id, session_id) VALUES (?1, ?2)",
            )
            .unwrap();
        for index in 0..3 {
            let session = format!("old-local-{index}");
            stmt.execute((OLD, session.as_str())).unwrap();
            stmt.execute((OLD, session.as_str())).unwrap();
        }
        stmt.execute((OLD, "old-cloud-0")).unwrap();
        stmt.execute((NEW, "new-local-0")).unwrap();
        stmt.execute((THIRD, "third-cloud-0")).unwrap();
    }

    if decoy {
        conn.execute(
            "INSERT INTO accounts (account_id, name) VALUES (?1, 'decoy')",
            (OLD,),
        )
        .unwrap();
    }
    conn.execute(
        "INSERT INTO accounts (account_id, name) VALUES (?1, 'target')",
        (NEW,),
    )
    .unwrap();
    conn.execute(
        "INSERT INTO local_skills (id, name) VALUES ('skill-1', 'device-global')",
        [],
    )
    .unwrap();
}

fn write(path: &Path, text: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    fs::write(path, text).unwrap();
}

fn create_personal_dirs(data_dir: &Path, old: &str, new: &str, third: &str, dir_only: &str) {
    let old_dir = data_dir.join(format!("user-{old}-personal"));
    write(&old_dir.join("BOOTSTRAP.md"), "old bootstrap");
    write(&old_dir.join("MEMORY.md"), "old memory");
    write(&old_dir.join("中文资料.md"), "中文内容");
    write(&old_dir.join("workspace-state.json"), r#"{"state":"old"}"#);

    let new_dir = data_dir.join(format!("user-{new}-personal"));
    write(&new_dir.join("BOOTSTRAP.md"), "new bootstrap");
    write(&new_dir.join("workspace-state.json"), r#"{"state":"new"}"#);

    let old_storage = data_dir
        .join("storage")
        .join(format!("user-{old}-personal"))
        .join("global");
    write(
        &old_storage.join("skill-picker.json"),
        r#"{"items":["old-skill"],"onlyOld":true}"#,
    );
    write(
        &old_storage.join("conversations.json"),
        r#"{"items":[{"id":"old-pin"}]}"#,
    );
    let new_storage = data_dir
        .join("storage")
        .join(format!("user-{new}-personal"))
        .join("global");
    write(
        &new_storage.join("skill-picker.json"),
        r#"{"items":["new-skill"]}"#,
    );
    write(
        &new_storage.join("conversations.json"),
        r#"{"items":[{"id":"new-pin"}]}"#,
    );

    write(
        &data_dir
            .join("storage")
            .join("skeleton")
            .join("account-snapshot.json"),
        &format!(
            r#"{{"primary":{{"uid":"{new}","nickname":"测试昵称","savedAt":1700000600000}}}}"#
        ),
    );
    write(
        &data_dir.join(new).join("sidebar-list-snapshot.json"),
        r#"{"items":[{"kind":"session"},{"kind":"space","isPinned":true}]}"#,
    );
    write(
        &data_dir.join(third).join("sidebar-list-snapshot.json"),
        r#"{"items":[{"kind":"session"}]}"#,
    );
    write(
        &data_dir
            .join(format!("user-{dir_only}-personal"))
            .join("MEMORY.md"),
        "dir only",
    );
    write(&data_dir.join("settings.json"), "{}");
}
