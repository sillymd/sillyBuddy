use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::error::Result;
use crate::fsutil;
use crate::models::{FileAction, FileActionKind};
use crate::paths;

/// 目标账号优先、列表去重合并。列表顺序：目标在前，旧账号补充。
pub fn union_merge(old: &Value, new: &Value) -> Value {
    match (old, new) {
        (Value::Object(old_map), Value::Object(new_map)) => {
            let mut out = new_map.clone();
            for (key, old_value) in old_map {
                match out.get(key) {
                    Some(new_value) => {
                        let merged = union_merge(old_value, new_value);
                        out.insert(key.clone(), merged);
                    }
                    None => {
                        out.insert(key.clone(), old_value.clone());
                    }
                }
            }
            Value::Object(out)
        }
        (Value::Array(old_items), Value::Array(new_items)) => {
            let mut seen = std::collections::BTreeSet::new();
            let mut out = Vec::new();
            for item in new_items.iter().chain(old_items.iter()) {
                let key = serde_json::to_string(item).unwrap_or_default();
                if seen.insert(key) {
                    out.push(item.clone());
                }
            }
            Value::Array(out)
        }
        _ => new.clone(),
    }
}

fn merge_json_file(src: &Path, dst: &Path) -> Result<bool> {
    let old: Value = match fs::read_to_string(src)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
    {
        Some(value) => value,
        None => return Ok(false),
    };
    let new: Value = match fs::read_to_string(dst)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
    {
        Some(value) => value,
        None => return Ok(false),
    };
    let merged = union_merge(&old, &new);
    let formatted = format!("{}\n", serde_json::to_string_pretty(&merged)?);
    fs::write(dst, formatted)?;
    Ok(true)
}

fn sidecar_path(target: &Path, old_uid: &str) -> PathBuf {
    let stem = target
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "file".to_string());
    let extension = target
        .extension()
        .map(|s| format!(".{}", s.to_string_lossy()))
        .unwrap_or_default();
    let short_uid: String = old_uid.chars().take(8).collect();
    target.with_file_name(format!("{stem}.from-old-{short_uid}{extension}"))
}

pub fn preview_merge(
    data_dir: &Path,
    old_uid: &str,
    new_uid: &str,
) -> Result<(Vec<FileAction>, u64)> {
    let mut actions = Vec::new();
    let mut conflicts = 0u64;
    for (src, dst) in personal_dir_pairs(data_dir, old_uid, new_uid) {
        if !src.is_dir() {
            continue;
        }
        for entry in walkdir::WalkDir::new(&src).follow_links(false) {
            let entry = entry.map_err(std::io::Error::from)?;
            if !entry.file_type().is_file() {
                continue;
            }
            let rel = match entry.path().strip_prefix(&src) {
                Ok(rel) => rel,
                Err(_) => continue,
            };
            let target = dst.join(rel);
            if !target.exists() {
                actions.push(FileAction {
                    action: FileActionKind::Copied,
                    path: paths::relative_display(data_dir, &target),
                });
                continue;
            }
            if fsutil::same_bytes(entry.path(), &target) {
                continue;
            }
            let name = entry
                .path()
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            if crate::MERGED_JSON_NAMES.contains(&name.as_str())
                && both_parse_as_json(entry.path(), &target)
            {
                actions.push(FileAction {
                    action: FileActionKind::Merged,
                    path: paths::relative_display(data_dir, &target),
                });
            } else {
                conflicts += 1;
                let sidecar = sidecar_path(&target, old_uid);
                actions.push(FileAction {
                    action: FileActionKind::KeptTargetSidecar,
                    path: paths::relative_display(data_dir, &sidecar),
                });
            }
        }
    }
    actions.sort_by(|a, b| a.path.cmp(&b.path));
    Ok((actions, conflicts))
}

fn both_parse_as_json(a: &Path, b: &Path) -> bool {
    fs::read_to_string(a)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .is_some()
        && fs::read_to_string(b)
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .is_some()
}

/// 实际合并账号文件；单个文件失败只记录，不中断其余文件。
pub fn merge_account_files(
    data_dir: &Path,
    old_uid: &str,
    new_uid: &str,
) -> (Vec<FileAction>, Vec<String>) {
    let mut actions = Vec::new();
    let mut errors = Vec::new();
    for (src, dst) in personal_dir_pairs(data_dir, old_uid, new_uid) {
        if !src.is_dir() {
            continue;
        }
        for entry in walkdir::WalkDir::new(&src).follow_links(false) {
            let entry = match entry {
                Ok(entry) => entry,
                Err(err) => {
                    errors.push(err.to_string());
                    continue;
                }
            };
            if !entry.file_type().is_file() {
                continue;
            }
            let rel = match entry.path().strip_prefix(&src) {
                Ok(rel) => rel,
                Err(_) => continue,
            };
            let target = dst.join(rel);
            let shown = paths::relative_display(data_dir, &target);
            if !target.exists() {
                match fsutil::copy_file(entry.path(), &target) {
                    Ok(()) => actions.push(FileAction {
                        action: FileActionKind::Copied,
                        path: shown,
                    }),
                    Err(err) => errors.push(format!("{shown}: {err}")),
                }
                continue;
            }
            if fsutil::same_bytes(entry.path(), &target) {
                continue;
            }
            let name = entry
                .path()
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            if crate::MERGED_JSON_NAMES.contains(&name.as_str()) {
                match merge_json_file(entry.path(), &target) {
                    Ok(true) => {
                        actions.push(FileAction {
                            action: FileActionKind::Merged,
                            path: shown,
                        });
                        continue;
                    }
                    Ok(false) => {}
                    Err(err) => errors.push(format!("{shown}: {err}")),
                }
            }
            let sidecar = sidecar_path(&target, old_uid);
            match fsutil::copy_file(entry.path(), &sidecar) {
                Ok(()) => actions.push(FileAction {
                    action: FileActionKind::KeptTargetSidecar,
                    path: paths::relative_display(data_dir, &sidecar),
                }),
                Err(err) => errors.push(format!("{shown}: {err}")),
            }
        }
    }
    actions.sort_by(|a, b| a.path.cmp(&b.path));
    (actions, errors)
}

fn personal_dir_pairs(data_dir: &Path, old_uid: &str, new_uid: &str) -> [(PathBuf, PathBuf); 2] {
    [
        (
            data_dir.join(format!("user-{old_uid}-personal")),
            data_dir.join(format!("user-{new_uid}-personal")),
        ),
        (
            data_dir
                .join("storage")
                .join(format!("user-{old_uid}-personal")),
            data_dir
                .join("storage")
                .join(format!("user-{new_uid}-personal")),
        ),
    ]
}
