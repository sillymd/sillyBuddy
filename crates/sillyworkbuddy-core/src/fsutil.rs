use std::fs;
use std::path::Path;

use crate::error::Result;

pub fn copy_file(src: &Path, dst: &Path) -> Result<()> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::copy(src, dst)?;
    Ok(())
}

pub fn copy_dir(src: &Path, dst: &Path) -> Result<()> {
    if !src.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(dst)?;
    for entry in walkdir::WalkDir::new(src).follow_links(false) {
        let entry = entry.map_err(std::io::Error::from)?;
        let rel = entry
            .path()
            .strip_prefix(src)
            .map_err(|_| std::io::Error::other("路径不在源目录内"))?;
        if rel.as_os_str().is_empty() {
            continue;
        }
        let target = dst.join(rel);
        if entry.file_type().is_dir() {
            fs::create_dir_all(&target)?;
        } else if entry.file_type().is_file() {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

pub fn remove_if_exists(path: &Path) -> Result<()> {
    if !path.exists() {
        return Ok(());
    }
    if path.is_dir() {
        fs::remove_dir_all(path)?;
    } else {
        fs::remove_file(path)?;
    }
    Ok(())
}

/// 先写临时文件再替换，降低部分写入导致数据库损坏的概率。
pub fn atomic_copy_replace(src: &Path, dst: &Path) -> Result<()> {
    let parent = dst
        .parent()
        .ok_or_else(|| std::io::Error::other("目标路径没有父目录"))?;
    fs::create_dir_all(parent)?;
    let file_name = dst
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "workbuddy.db".to_string());
    let tmp = parent.join(format!(".{file_name}.restore-tmp"));
    remove_if_exists(&tmp)?;
    fs::copy(src, &tmp)?;
    match fs::rename(&tmp, dst) {
        Ok(()) => Ok(()),
        Err(_) => {
            remove_if_exists(dst)?;
            fs::rename(&tmp, dst)?;
            Ok(())
        }
    }
}

pub fn same_bytes(a: &Path, b: &Path) -> bool {
    match (
        fs::metadata(a).map(|meta| meta.len()),
        fs::metadata(b).map(|meta| meta.len()),
    ) {
        (Ok(la), Ok(lb)) if la == lb => fs::read(a)
            .map(|ba| fs::read(b).map(|bb| ba == bb).unwrap_or(false))
            .unwrap_or(false),
        _ => false,
    }
}
