use std::path::{Path, PathBuf};
use std::process::Command;

use crate::error::{CoreError, Result};

const WINDOWS_EXE_NAMES: &[&str] = &[
    "WorkBuddy.exe",
    "WorkBuddy-app.exe",
    "WorkBuddy Desktop.exe",
];

#[cfg(windows)]
fn registry_launchers() -> Vec<PathBuf> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};
    use winreg::RegKey;

    let mut out = Vec::new();
    let roots = [
        (
            HKEY_CURRENT_USER,
            "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ),
        (
            HKEY_CURRENT_USER,
            "Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ),
        (
            HKEY_LOCAL_MACHINE,
            "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ),
        (
            HKEY_LOCAL_MACHINE,
            "Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ),
    ];
    for (hive, path) in roots {
        let Ok(key) = RegKey::predef(hive).open_subkey_with_flags(path, KEY_READ) else {
            continue;
        };
        for name in key.enum_keys().flatten() {
            let Ok(sub) = key.open_subkey_with_flags(&name, KEY_READ) else {
                continue;
            };
            let display: String = sub.get_value("DisplayName").unwrap_or_default();
            let install: String = sub.get_value("InstallLocation").unwrap_or_default();
            let icon: String = sub.get_value("DisplayIcon").unwrap_or_default();
            if !format!("{display} {install}")
                .to_ascii_lowercase()
                .contains("workbuddy")
            {
                continue;
            }
            let icon_path = icon
                .trim_matches('"')
                .split(',')
                .next()
                .unwrap_or("")
                .trim()
                .to_string();
            if !icon_path.is_empty() {
                out.push(PathBuf::from(icon_path));
            }
            if !install.trim().is_empty() {
                for exe in WINDOWS_EXE_NAMES {
                    out.push(PathBuf::from(&install).join(exe));
                }
            }
        }
    }
    out
}

#[cfg(not(windows))]
fn registry_launchers() -> Vec<PathBuf> {
    Vec::new()
}

fn candidate_launchers() -> Vec<PathBuf> {
    let mut out = Vec::new();

    #[cfg(windows)]
    {
        for env_key in [
            "LOCALAPPDATA",
            "ProgramFiles",
            "ProgramFiles(x86)",
            "ProgramW6432",
        ] {
            if let Some(base) = std::env::var_os(env_key) {
                let base = PathBuf::from(base);
                for exe in WINDOWS_EXE_NAMES {
                    out.push(base.join("Programs").join("WorkBuddy").join(exe));
                    out.push(base.join("WorkBuddy").join(exe));
                }
            }
        }
        if let Some(home) = dirs::home_dir() {
            for exe in WINDOWS_EXE_NAMES {
                out.push(
                    home.join("AppData")
                        .join("Local")
                        .join("Programs")
                        .join("WorkBuddy")
                        .join(exe),
                );
            }
        }
        out.extend(registry_launchers());
    }

    #[cfg(target_os = "macos")]
    {
        out.push(PathBuf::from("/Applications/WorkBuddy.app"));
        out.push(PathBuf::from("/Applications/WorkBuddy Desktop.app"));
        if let Some(home) = dirs::home_dir() {
            out.push(home.join("Applications").join("WorkBuddy.app"));
            out.push(home.join("Applications").join("WorkBuddy Desktop.app"));
        }
    }

    out
}

/// 可注入存在性判断，便于跨平台单元测试。
pub fn first_existing(
    candidates: impl IntoIterator<Item = PathBuf>,
    exists: impl Fn(&Path) -> bool,
) -> Option<PathBuf> {
    candidates.into_iter().find(|path| exists(path))
}

pub fn discover_launcher() -> Option<PathBuf> {
    first_existing(candidate_launchers(), |path| path.exists())
}

/// 启动已安装的 WorkBuddy。找不到时返回通用指引，不猜测路径。
pub fn launch_workbuddy() -> Result<String> {
    if let Some(launcher) = discover_launcher() {
        #[cfg(target_os = "macos")]
        {
            if launcher.extension().map(|e| e == "app").unwrap_or(false) {
                Command::new("open")
                    .arg(&launcher)
                    .spawn()
                    .map_err(|err| CoreError::Io(err))?;
                return Ok(launcher.to_string_lossy().into_owned());
            }
        }
        Command::new(&launcher).spawn()?;
        return Ok(launcher.to_string_lossy().into_owned());
    }

    #[cfg(target_os = "macos")]
    {
        match Command::new("open").args(["-a", "WorkBuddy"]).spawn() {
            Ok(_) => return Ok("WorkBuddy".to_string()),
            Err(_) => {
                return Err(CoreError::Unsupported(
                    "未找到 WorkBuddy 应用，请从启动台或应用程序文件夹手动打开".to_string(),
                ))
            }
        }
    }

    #[cfg(windows)]
    {
        Err(CoreError::Unsupported(
            "未自动找到 WorkBuddy 安装位置，请从开始菜单或桌面快捷方式手动启动".to_string(),
        ))
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Err(CoreError::Unsupported(
            "当前平台暂不支持自动启动，请手动打开 WorkBuddy".to_string(),
        ))
    }
}
