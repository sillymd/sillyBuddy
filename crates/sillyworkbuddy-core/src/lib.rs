//! SillyWorkbuddy 核心逻辑：WorkBuddy 本地账号数据迁移、校验、恢复与引导式切换。
//!
//! 本 crate 不依赖 Tauri / GUI，所有账号信息均在运行时从数据目录扫描得出，
//! 不包含任何硬编码的 uid、昵称或本机路径。

pub mod backup;
pub mod db;
pub mod error;
pub mod fsutil;
pub mod launch;
pub mod merge;
pub mod migrate;
pub mod models;
pub mod paths;
pub mod plan;
pub mod processes;
pub mod progress;
pub mod restore;
pub mod scan;
pub mod snapshot;
pub mod switch;
pub mod time;
pub mod verify;

pub use error::{CoreError, Result};

pub const APP_NAME: &str = "SillyWorkbuddy";
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const DB_FILE: &str = "workbuddy.db";

/// 内容可安全合并的 JSON 文件；其余冲突保留目标版本，旧版本存 sidecar。
pub const MERGED_JSON_NAMES: &[&str] = &["skill-picker.json", "conversations.json"];
