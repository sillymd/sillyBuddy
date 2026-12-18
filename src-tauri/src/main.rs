#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod dialog;
mod error;
mod events;
mod state;

use tauri::{Emitter, Manager, WindowEvent};

use crate::state::AppState;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::LogDir { file_name: None },
                ))
                .target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::Stdout,
                ))
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::get_default_data_dir,
            commands::get_app_info,
            commands::scan_accounts,
            commands::build_plan,
            commands::apply_migration,
            commands::cancel_operation,
            commands::verify_migration,
            commands::list_backups,
            commands::restore_backup,
            commands::current_account,
            commands::check_workbuddy_running,
            commands::launch_workbuddy,
            commands::start_account_watch,
            commands::cancel_account_watch,
            commands::open_path,
            dialog::pick_folder,
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppState>();
                if state.is_busy() {
                    api.prevent_close();
                    let _ = window.emit(events::CLOSE_BLOCKED, ());
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("启动 SillyWorkbuddy 失败");
}
