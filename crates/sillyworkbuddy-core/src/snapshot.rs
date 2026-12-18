use std::fs;
use std::path::{Path, PathBuf};
use std::thread::sleep;
use std::time::Duration;

use serde_json::Value;

use crate::error::{CoreError, Result};
use crate::models::CurrentAccount;
use crate::time::parse_datetime_ms;

pub fn account_snapshot_path(data_dir: &Path) -> PathBuf {
    data_dir
        .join("storage")
        .join("skeleton")
        .join("account-snapshot.json")
}

pub fn sidebar_snapshot_path(data_dir: &Path, uid: &str) -> PathBuf {
    data_dir.join(uid).join("sidebar-list-snapshot.json")
}

/// 解析当前登录快照。只读取 `primary`，不碰任何登录凭证。
pub fn parse_current(value: &Value, snapshot_exists: bool) -> Option<CurrentAccount> {
    let primary = value.get("primary")?;
    let uid = primary.get("uid")?.as_str()?.trim();
    if uid.is_empty() {
        return None;
    }
    let nickname = primary
        .get("nickname")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(ToOwned::to_owned);
    let saved_at = primary.get("savedAt").and_then(parse_datetime_ms);
    Some(CurrentAccount {
        uid: uid.to_string(),
        nickname,
        saved_at,
        inferred: false,
        snapshot_exists,
    })
}

pub fn read_current_account(data_dir: &Path) -> Result<Option<CurrentAccount>> {
    let path = account_snapshot_path(data_dir);
    if !path.is_file() {
        return Ok(None);
    }
    let text = fs::read_to_string(&path)?;
    let value: Value = serde_json::from_str(&text)?;
    Ok(parse_current(&value, true))
}

/// 快照可能被 WorkBuddy 半写。读取前后比对长度与修改时间，最多重试 6 次。
pub fn read_current_account_stable(data_dir: &Path) -> Result<Option<CurrentAccount>> {
    let path = account_snapshot_path(data_dir);
    if !path.is_file() {
        return Ok(None);
    }
    let mut last_error: Option<CoreError> = None;
    for attempt in 0..6 {
        let before = match fs::metadata(&path) {
            Ok(meta) => meta,
            Err(err) => {
                last_error = Some(CoreError::Io(err));
                sleep(Duration::from_millis(50));
                continue;
            }
        };
        let text = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(err) => {
                last_error = Some(CoreError::Io(err));
                sleep(Duration::from_millis(50));
                continue;
            }
        };
        let after = fs::metadata(&path)?;
        let stable = before.len() == after.len()
            && before.modified().ok() == after.modified().ok()
            && before.len() as usize == text.len();
        if stable {
            match serde_json::from_str::<Value>(&text) {
                Ok(value) => return Ok(parse_current(&value, true)),
                Err(err) => {
                    last_error = Some(CoreError::Json(err));
                }
            }
        }
        if attempt < 5 {
            sleep(Duration::from_millis(50));
        }
    }
    match last_error {
        Some(err) => Err(err),
        None => Ok(None),
    }
}
