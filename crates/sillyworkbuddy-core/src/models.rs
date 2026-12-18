use serde::{Deserialize, Serialize};

/// 单个账号在本地数据库与目录中的可迁移数据统计。
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountCounts {
    pub sessions_local: u64,
    pub sessions_cloud: u64,
    pub sessions_other: u64,
    pub spaces: u64,
    pub automations: u64,
    pub automation_delivery_outbox: u64,
    pub session_model_switch_events: u64,
    pub personal_dir: bool,
    pub storage_personal_dir: bool,
    pub sidebar_snapshot: bool,
}

impl AccountCounts {
    /// 会被迁移重新归属的行数（不含只随本地会话迁移的模型切换事件）。
    pub fn movable_rows(&self) -> u64 {
        self.sessions_local + self.spaces + self.automations + self.automation_delivery_outbox
    }

    pub fn total_sessions(&self) -> u64 {
        self.sessions_local + self.sessions_cloud + self.sessions_other
    }
}

/// 运行期扫描出的一个账号。昵称只可能来自当前登录快照。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub uid: String,
    pub nickname: Option<String>,
    pub counts: AccountCounts,
    /// 最近活动时间，毫秒时间戳。
    pub last_activity: Option<i64>,
    pub likely_current: bool,
}

/// 从 storage/skeleton/account-snapshot.json 读到的当前登录账号。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurrentAccount {
    pub uid: String,
    pub nickname: Option<String>,
    /// 快照保存时间，毫秒时间戳。
    pub saved_at: Option<i64>,
    /// true 表示快照缺失，根据最近活动时间推断。
    pub inferred: bool,
    pub snapshot_exists: bool,
}

/// 数据目录扫描结果。所有内容均为运行时得出。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub data_dir: String,
    pub db_path: String,
    pub db_present: bool,
    pub accounts: Vec<Account>,
    pub current: Option<CurrentAccount>,
    pub warnings: Vec<String>,
    pub scanned_at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FileActionKind {
    Copied,
    Merged,
    KeptTargetSidecar,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileAction {
    pub action: FileActionKind,
    /// 相对数据目录的展示路径（统一使用 `/`）。
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanWarning {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanCounts {
    pub sessions_local: u64,
    pub sessions_cloud_stay: u64,
    pub spaces: u64,
    pub automations: u64,
    pub automation_delivery_outbox: u64,
    pub session_model_switch_events: u64,
}

/// 迁移预览。构建过程完全只读。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationPlan {
    pub data_dir: String,
    pub db_path: String,
    pub old_uid: String,
    pub new_uid: String,
    pub old: AccountCounts,
    pub new: AccountCounts,
    pub expected: PlanCounts,
    pub file_actions: Vec<FileAction>,
    pub file_conflicts: u64,
    pub warnings: Vec<PlanWarning>,
    pub fingerprint: String,
    pub built_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeftoverRow {
    pub table: String,
    pub column: String,
    pub count: u64,
    /// true 表示该遗留属于预期（如云端会话）。
    pub expected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrateResult {
    pub backup_dir: String,
    pub db_rows: std::collections::BTreeMap<String, u64>,
    pub file_actions: Vec<FileAction>,
    pub partial_errors: Vec<String>,
    pub old_counts: AccountCounts,
    pub new_counts: AccountCounts,
    pub leftover: Vec<LeftoverRow>,
    pub warnings: Vec<String>,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VerifyStatus {
    Pass,
    Warn,
    Fail,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyItem {
    pub key: String,
    pub label: String,
    pub status: VerifyStatus,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyReport {
    pub old_uid: String,
    pub new_uid: String,
    pub old_counts: AccountCounts,
    pub new_counts: AccountCounts,
    pub leftover: Vec<LeftoverRow>,
    pub items: Vec<VerifyItem>,
    pub summary: String,
    pub ok: bool,
    pub generated_at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BackupKind {
    Migrate,
    Prerestore,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub name: String,
    pub path: String,
    pub kind: BackupKind,
    /// 毫秒时间戳。
    pub created_at: i64,
    pub size_bytes: u64,
    pub has_wal: bool,
    pub has_settings: bool,
    pub old_uid: Option<String>,
    pub new_uid: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreOptions {
    pub backup_dir: String,
    #[serde(default = "default_true")]
    pub restore_personal: bool,
    #[serde(default)]
    pub restore_settings: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    pub pre_restore_backup: String,
    pub restored_db: bool,
    pub restored_personal: u64,
    pub restored_settings: bool,
    pub quick_check_ok: bool,
    pub warnings: Vec<String>,
}

/// 引导式切换的检测状态。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum SwitchState {
    Waiting,
    SignedOut,
    Changed {
        uid: String,
        nickname: Option<String>,
    },
    SameAccountReturned {
        uid: String,
    },
    Timeout,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationProgress {
    pub operation_id: String,
    pub stage: String,
    pub percent: u8,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataDirInfo {
    pub path: Option<String>,
    pub candidates: Vec<String>,
}
