use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::error::{CmdError, CmdResult};
use crate::state::AppState;

/// 目录选择对话框。写操作进行中时不允许切换数据目录。
#[tauri::command]
pub async fn pick_folder(app: AppHandle, state: State<'_, AppState>) -> CmdResult<Option<String>> {
    if state.is_busy() {
        return Err(CmdError::new(
            "REFUSED",
            "有操作正在进行，请等待完成后再切换数据目录",
        ));
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("选择 WorkBuddy 数据目录")
        .pick_folder(move |folder| {
            let path = folder
                .and_then(|picked| picked.into_path().ok())
                .map(|path| path.to_string_lossy().into_owned());
            let _ = tx.send(path);
        });
    match rx.await {
        Ok(path) => Ok(path),
        Err(_) => Ok(None),
    }
}
