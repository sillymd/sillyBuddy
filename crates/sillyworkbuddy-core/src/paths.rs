use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use crate::error::{CoreError, Result};
use crate::DB_FILE;

/// 数据目录候选（按优先级）。仅用于探测本机已存在的 WorkBuddy 数据目录，
/// 不写入任何固定绝对路径；所有候选都由环境变量与用户目录展开而来。
pub fn candidate_data_dirs() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    let mut seen = BTreeSet::new();
    let mut push = |path: PathBuf| {
        let key = path.to_string_lossy().to_lowercase();
        if seen.insert(key) {
            out.push(path);
        }
    };

    if let Ok(value) = std::env::var("WORKBUDDY_DIR") {
        let value = value.trim();
        if !value.is_empty() {
            push(PathBuf::from(value));
        }
    }
    if let Some(home) = dirs::home_dir() {
        push(home.join(".workbuddy"));
        push(
            home.join("Library")
                .join("Application Support")
                .join("WorkBuddy"),
        );
        push(
            home.join("Library")
                .join("Application Support")
                .join("CodeBuddyExtension"),
        );
    }
    if let Some(data) = dirs::data_dir() {
        push(data.join("WorkBuddy"));
        push(data.join("CodeBuddyExtension"));
    }
    if let Some(local) = dirs::data_local_dir() {
        push(local.join("WorkBuddy"));
        push(local.join("CodeBuddyExtension"));
    }
    out
}

/// 找到第一个包含 workbuddy.db 的候选目录；设置了 WORKBUDDY_DIR 时优先采用。
pub fn discover_data_dir() -> Option<PathBuf> {
    if let Ok(value) = std::env::var("WORKBUDDY_DIR") {
        let value = value.trim();
        if !value.is_empty() {
            return Some(PathBuf::from(value));
        }
    }
    candidate_data_dirs()
        .into_iter()
        .find(|dir| dir.join(DB_FILE).is_file())
}

pub fn resolve_data_dir(explicit: Option<&str>) -> Result<PathBuf> {
    let dir = match explicit.map(str::trim).filter(|s| !s.is_empty()) {
        Some(path) => PathBuf::from(path),
        None => discover_data_dir().ok_or_else(|| {
            CoreError::NotFound(
                "未自动找到 WorkBuddy 数据目录，请手动选择包含 workbuddy.db 的目录".to_string(),
            )
        })?,
    };
    if !dir.is_dir() {
        return Err(CoreError::NotFound(format!(
            "数据目录不存在：{}",
            dir.display()
        )));
    }
    if !dir.join(DB_FILE).is_file() {
        return Err(CoreError::NotFound(format!(
            "数据目录中未找到 {}：{}",
            DB_FILE,
            dir.display()
        )));
    }
    Ok(dir)
}

/// uid 只允许字母数字、`-`、`_`，避免把目录名里的异常内容当成账号。
pub fn is_valid_uid(uid: &str) -> bool {
    let uid = uid.trim();
    !uid.is_empty()
        && uid.len() <= 128
        && uid
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn normalize_uid(uid: &str) -> String {
    uid.trim().to_string()
}

pub fn is_within(parent: &Path, child: &Path) -> bool {
    let parent = parent
        .canonicalize()
        .unwrap_or_else(|_| parent.to_path_buf());
    let child = child.canonicalize().unwrap_or_else(|_| child.to_path_buf());
    child.starts_with(parent)
}

/// 相对数据目录的展示路径，统一使用 `/`。
pub fn relative_display(base: &Path, path: &Path) -> String {
    let rel = path.strip_prefix(base).unwrap_or(path);
    rel.components()
        .map(|part| part.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

/// 递归统计目录大小（符号链接不跟随）。
pub fn dir_size(path: &Path) -> u64 {
    let mut total = 0u64;
    for entry in walkdir::WalkDir::new(path).follow_links(false) {
        let Ok(entry) = entry else { continue };
        if entry.file_type().is_file() {
            if let Ok(meta) = entry.metadata() {
                total = total.saturating_add(meta.len());
            }
        }
    }
    total
}
