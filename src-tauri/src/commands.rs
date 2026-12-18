use std::path::PathBuf;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, State};

use sillyworkbuddy_core::models::{
    AppInfo, BackupInfo, CurrentAccount, DataDirInfo, MigrateResult, MigrationPlan,
    MigrationProgress, RestoreOptions, RestoreResult, ScanResult, SwitchState, VerifyReport,
};
use sillyworkbuddy_core::processes::{self, SystemProcessProvider};
use sillyworkbuddy_core::progress::{CancelToken, ProgressSink};
use sillyworkbuddy_core::switch::{self, SwitchMonitor};
use sillyworkbuddy_core::{backup, launch, migrate, paths, plan, restore, scan, snapshot, verify};

use crate::error::{join_error, CmdError, CmdResult};
use crate::events;
use crate::state::AppState;

const WATCH_TIMEOUT: Duration = Duration::from_secs(300);

fn resolve_dir(data_dir: Option<&str>) -> CmdResult<PathBuf> {
    paths::resolve_data_dir(data_dir).map_err(CmdError::from)
}

// ---------------------------------------------------------------------------
// 基础信息
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn get_default_data_dir() -> CmdResult<DataDirInfo> {
    let join = tauri::async_runtime::spawn_blocking(|| {
        let path = paths::discover_data_dir().map(|p| p.to_string_lossy().into_owned());
        let candidates = paths::candidate_data_dirs()
            .into_iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect();
        DataDirInfo { path, candidates }
    });
    join.await.map_err(join_error)
}

#[tauri::command]
pub fn get_app_info() -> CmdResult<AppInfo> {
    Ok(AppInfo {
        name: sillyworkbuddy_core::APP_NAME.to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
    })
}

// ---------------------------------------------------------------------------
// 扫描与预览
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn scan_accounts(data_dir: Option<String>) -> CmdResult<ScanResult> {
    let join = tauri::async_runtime::spawn_blocking(move || -> CmdResult<ScanResult> {
        let dir = resolve_dir(data_dir.as_deref())?;
        scan::scan(&dir).map_err(CmdError::from)
    });
    join.await.map_err(join_error)?
}

#[tauri::command]
pub async fn build_plan(
    data_dir: Option<String>,
    old_uid: String,
    new_uid: String,
) -> CmdResult<MigrationPlan> {
    let join = tauri::async_runtime::spawn_blocking(move || -> CmdResult<MigrationPlan> {
        let dir = resolve_dir(data_dir.as_deref())?;
        plan::build_plan(
            &dir,
            paths::normalize_uid(&old_uid).as_str(),
            paths::normalize_uid(&new_uid).as_str(),
        )
        .map_err(CmdError::from)
    });
    join.await.map_err(join_error)?
}

// ---------------------------------------------------------------------------
// 迁移
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn apply_migration(
    app: AppHandle,
    state: State<'_, AppState>,
    plan: MigrationPlan,
) -> CmdResult<MigrateResult> {
    let dir = resolve_dir(Some(&plan.data_dir))?;
    if !paths::is_valid_uid(&plan.old_uid) || !paths::is_valid_uid(&plan.new_uid) {
        return Err(CmdError::new("INVALID_INPUT", "迁移计划中的账号标识不合法"));
    }
    let op_id = state.next_op_id("migrate");
    let cancel_token = state.begin_operation(&op_id).map_err(CmdError::from)?;

    let app_for_task = app.clone();
    let op_for_task = op_id.clone();
    let join = tauri::async_runtime::spawn_blocking(move || {
        let emit_progress = |p: MigrationProgress| {
            events::emit_progress(&app_for_task, events::MIGRATION_PROGRESS, &p);
        };
        let sink: &ProgressSink<'_> = &emit_progress;
        let options = migrate::ApplyOptions {
            data_dir: &dir,
            expected_fingerprint: &plan.fingerprint,
            provider: &SystemProcessProvider,
            progress: sink,
            cancel: &cancel_token,
            operation_id: &op_for_task,
        };
        migrate::apply_migration(&plan, &options)
    });
    let joined = join.await;
    state.finish_operation(&op_id);

    match joined {
        Ok(result) => result.map_err(CmdError::from),
        Err(err) => Err(join_error(err)),
    }
}

#[tauri::command]
pub fn cancel_operation(state: State<'_, AppState>) -> CmdResult<bool> {
    Ok(state.cancel_operation())
}

// ---------------------------------------------------------------------------
// 校验与备份
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn verify_migration(
    data_dir: Option<String>,
    old_uid: String,
    new_uid: String,
) -> CmdResult<VerifyReport> {
    let join = tauri::async_runtime::spawn_blocking(move || -> CmdResult<VerifyReport> {
        let dir = resolve_dir(data_dir.as_deref())?;
        verify::verify(
            &dir,
            paths::normalize_uid(&old_uid).as_str(),
            paths::normalize_uid(&new_uid).as_str(),
        )
        .map_err(CmdError::from)
    });
    join.await.map_err(join_error)?
}

#[tauri::command]
pub async fn list_backups(data_dir: Option<String>) -> CmdResult<Vec<BackupInfo>> {
    let join = tauri::async_runtime::spawn_blocking(move || -> CmdResult<Vec<BackupInfo>> {
        let dir = resolve_dir(data_dir.as_deref())?;
        backup::list_backups(&dir).map_err(CmdError::from)
    });
    join.await.map_err(join_error)?
}

#[tauri::command]
pub async fn restore_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    data_dir: Option<String>,
    options: RestoreOptions,
) -> CmdResult<RestoreResult> {
    let dir = resolve_dir(data_dir.as_deref())?;
    let op_id = state.next_op_id("restore");
    let cancel_token = state.begin_operation(&op_id).map_err(CmdError::from)?;

    let app_for_task = app.clone();
    let op_for_task = op_id.clone();
    let join = tauri::async_runtime::spawn_blocking(move || {
        let emit_progress = |p: MigrationProgress| {
            events::emit_progress(&app_for_task, events::RESTORE_PROGRESS, &p);
        };
        let sink: &ProgressSink<'_> = &emit_progress;
        restore::restore_backup(
            &dir,
            &options,
            &SystemProcessProvider,
            sink,
            &cancel_token,
            &op_for_task,
        )
    });
    let joined = join.await;
    state.finish_operation(&op_id);

    match joined {
        Ok(result) => result.map_err(CmdError::from),
        Err(err) => Err(join_error(err)),
    }
}

// ---------------------------------------------------------------------------
// 当前账号与 WorkBuddy 进程
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn current_account(data_dir: Option<String>) -> CmdResult<Option<CurrentAccount>> {
    let join =
        tauri::async_runtime::spawn_blocking(move || -> CmdResult<Option<CurrentAccount>> {
            let dir = resolve_dir(data_dir.as_deref())?;
            snapshot::read_current_account_stable(&dir).map_err(CmdError::from)
        });
    join.await.map_err(join_error)?
}

#[tauri::command]
pub async fn check_workbuddy_running() -> CmdResult<Vec<String>> {
    let join = tauri::async_runtime::spawn_blocking(|| {
        processes::workbuddy_processes(&SystemProcessProvider)
    });
    join.await.map_err(join_error)
}

#[tauri::command]
pub async fn launch_workbuddy() -> CmdResult<String> {
    let join = tauri::async_runtime::spawn_blocking(launch::launch_workbuddy);
    join.await.map_err(join_error)?.map_err(CmdError::from)
}

// ---------------------------------------------------------------------------
// 引导式切换监听
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn start_account_watch(
    app: AppHandle,
    state: State<'_, AppState>,
    data_dir: Option<String>,
    initial_uid: Option<String>,
) -> CmdResult<()> {
    let dir = resolve_dir(data_dir.as_deref())?;

    let explicit = initial_uid
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let start_uid = match explicit {
        Some(uid) => uid,
        None => {
            let dir_for_read = dir.clone();
            let current = tauri::async_runtime::spawn_blocking(move || {
                snapshot::read_current_account_stable(&dir_for_read)
            })
            .await
            .map_err(join_error)?
            .map_err(CmdError::from)?;
            match current {
                Some(account) => account.uid,
                None => {
                    return Err(CmdError::new(
                        "INVALID_INPUT",
                        "未检测到当前登录账号，请先在 WorkBuddy 中登录后再开始检测",
                    ))
                }
            }
        }
    };
    let start_uid = paths::normalize_uid(&start_uid);
    if !paths::is_valid_uid(&start_uid) {
        return Err(CmdError::new("INVALID_INPUT", "当前账号标识不合法"));
    }

    let watch_id = state.next_watch_id();
    let cancel = CancelToken::new();
    state.set_watch(watch_id, cancel.clone());

    events::emit_switch_state(&app, &SwitchState::Waiting);

    let app_for_task = app.clone();
    tauri::async_runtime::spawn(async move {
        let started = Instant::now();
        let mut monitor = SwitchMonitor::new(start_uid);
        let mut last: Option<SwitchState> = Some(SwitchState::Waiting);

        loop {
            if cancel.is_cancelled() {
                events::emit_switch_state(&app_for_task, &SwitchState::Cancelled);
                break;
            }
            if started.elapsed() >= WATCH_TIMEOUT {
                events::emit_switch_state(&app_for_task, &SwitchState::Timeout);
                break;
            }

            let dir_for_read = dir.clone();
            let observed = tauri::async_runtime::spawn_blocking(move || {
                snapshot::read_current_account_stable(&dir_for_read)
            })
            .await;

            let account = match observed {
                Ok(Ok(account)) => account,
                Ok(Err(err)) => {
                    log::warn!("读取当前账号失败：{err}");
                    None
                }
                Err(err) => {
                    log::warn!("读取当前账号任务异常：{err}");
                    None
                }
            };

            if let Some(next) = monitor.observe(account.as_ref()) {
                let terminal = matches!(
                    next,
                    SwitchState::Changed { .. } | SwitchState::SameAccountReturned { .. }
                );
                if last.as_ref() != Some(&next) {
                    events::emit_switch_state(&app_for_task, &next);
                    last = Some(next);
                }
                if terminal {
                    break;
                }
            }

            tokio::time::sleep(switch::poll_interval(started.elapsed())).await;
        }

        app_for_task.state::<AppState>().clear_watch(watch_id);
    });

    Ok(())
}

#[tauri::command]
pub fn cancel_account_watch(state: State<'_, AppState>) -> CmdResult<bool> {
    Ok(state.cancel_watch())
}

// ---------------------------------------------------------------------------
// 打开受限路径
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn open_path(app: AppHandle, path: String, data_dir: Option<String>) -> CmdResult<()> {
    let target = PathBuf::from(path.trim());
    if target.as_os_str().is_empty() {
        return Err(CmdError::new("INVALID_INPUT", "路径不能为空"));
    }
    if !target.exists() {
        return Err(CmdError::new(
            "NOT_FOUND",
            format!("路径不存在：{}", target.display()),
        ));
    }
    let canonical = target.canonicalize().map_err(CmdError::from)?;

    let mut allowed = false;
    if let Ok(dir) = paths::resolve_data_dir(data_dir.as_deref()) {
        if paths::is_within(&dir, &canonical) {
            allowed = true;
        }
    }
    if !allowed {
        if let Ok(log_dir) = app.path().app_log_dir() {
            if log_dir.exists() && paths::is_within(&log_dir, &canonical) {
                allowed = true;
            }
        }
    }
    if !allowed {
        return Err(CmdError::new(
            "REFUSED",
            "只允许打开数据目录、备份目录或日志目录内的路径",
        ));
    }

    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_path(canonical.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|err| CmdError::new("OPENER_ERROR", format!("无法打开路径：{err}")))
}
