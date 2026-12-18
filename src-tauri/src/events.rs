use tauri::{AppHandle, Emitter};

use sillyworkbuddy_core::models::MigrationProgress;

pub const MIGRATION_PROGRESS: &str = "migration-progress";
pub const RESTORE_PROGRESS: &str = "restore-progress";
pub const SWITCH_STATE: &str = "switch-state";
pub const CLOSE_BLOCKED: &str = "close-blocked";

pub fn emit_progress(app: &AppHandle, event: &str, progress: &MigrationProgress) {
    if let Err(err) = app.emit(event, progress) {
        log::warn!("发送进度事件失败：{err}");
    }
}

pub fn emit_switch_state(app: &AppHandle, state: &sillyworkbuddy_core::models::SwitchState) {
    if let Err(err) = app.emit(SWITCH_STATE, state) {
        log::warn!("发送切换状态事件失败：{err}");
    }
}
