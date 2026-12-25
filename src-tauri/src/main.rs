#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod capture;
mod commands;
mod files;
mod history;
mod packed;
mod platform;
mod settings;
mod shell;

use serde_json::json;
use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
    sync::{atomic::AtomicBool, Mutex, MutexGuard},
};
use tauri::{AppHandle, Manager, RunEvent, WindowEvent};

/// Dữ liệu gắn với một cửa sổ đang mở.
#[derive(Default)]
pub struct Context {
    pub kind: &'static str,
    pub data: serde_json::Value,
    /// Ảnh lớn gửi riêng cho cửa sổ: ảnh màn hình (RGBA) hoặc ảnh cần đọc chữ (PNG).
    pub blob: Option<Vec<u8>>,
    /// Lớp phủ sẽ nhận bàn phím.
    pub active: bool,
    /// Cửa sổ sửa đang lưu nốt trước khi đóng.
    pub closing: bool,
}

pub struct AppState {
    pub settings: Mutex<settings::Settings>,
    pub history: history::History,
    pub contexts: Mutex<HashMap<String, Context>>,
    /// Đang có một lần chụp diễn ra.
    pub capturing: AtomicBool,
    pub quitting: AtomicBool,
    pub cancel_countdown: AtomicBool,
    pub save_tokens: Mutex<HashMap<String, (PathBuf, String)>>,
    pub shortcut_errors: Mutex<Vec<&'static str>>,
    pub clipboard: Mutex<Option<arboard::Clipboard>>,
    pub data_dir: PathBuf,
    /// Chỉ dùng khi chạy thử: tách riêng dữ liệu của trình duyệt.
    pub webview_dir: Option<PathBuf>,
}

/// Khoá không chết theo một luồng bị lỗi.
pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn copy_dir(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() { copy_dir(&entry.path(), &target)? } else { fs::copy(entry.path(), target).map(|_| ())? }
    }
    Ok(())
}

/// Bản 1 (Electron) lưu ở chỗ khác: mang cài đặt và lịch sử sang, bản cũ giữ nguyên.
fn import_old_version(old: &Path, new: &Path) {
    if new.join("settings.json").exists() || !old.join("settings.json").exists() {
        return;
    }
    let copy = || -> io::Result<()> {
        if old.join("history").exists() {
            copy_dir(&old.join("history"), &new.join("history"))?;
        }
        fs::create_dir_all(new)?;
        fs::copy(old.join("settings.json"), new.join("settings.json")).map(|_| ())
    };
    if let Err(e) = copy() {
        eprintln!("Không chuyển được dữ liệu bản cũ: {e}");
    }
}

fn setup(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let test_dir = std::env::var_os("SCREENSHORT_DATA").map(PathBuf::from);
    let data_dir = match &test_dir {
        Some(dir) => dir.clone(),
        None => app.path().app_data_dir()?,
    };
    if test_dir.is_none() {
        import_old_version(&app.path().config_dir()?.join("Screen Short"), &data_dir);
    }
    fs::create_dir_all(&data_dir)?;
    let pictures = app.path().picture_dir().or_else(|_| app.path().home_dir())?;
    let defaults = settings::defaults(cfg!(target_os = "macos"), &pictures);
    app.manage(AppState {
        settings: Mutex::new(settings::Settings::load(data_dir.join("settings.json"), defaults)),
        history: history::History::new(data_dir.join("history")),
        contexts: Mutex::default(),
        capturing: AtomicBool::new(false),
        quitting: AtomicBool::new(false),
        cancel_countdown: AtomicBool::new(false),
        save_tokens: Mutex::default(),
        shortcut_errors: Mutex::default(),
        clipboard: Mutex::default(),
        webview_dir: test_dir.map(|d| d.join("webview")),
        data_dir,
    });
    shell::register_shortcuts(app);
    shell::build_tray(app)?;
    shell::apply_autostart(app);
    shell::spawn(app, |app| shell::keep_warm(&app));

    if let Some(mode) = shell::capture_arg(std::env::args()) {
        shell::start_capture(app, mode);
    } else {
        let state = app.state::<AppState>();
        let first = !lock(&state.settings).flag("welcomed");
        if first {
            lock(&state.settings).update(&json!({ "welcomed": true }))?;
            shell::spawn(app, |app| shell::open_settings(&app, true));
        }
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| match shell::capture_arg(args.into_iter()) {
            Some(mode) => shell::start_capture(app, mode),
            None => shell::spawn(app, |app| shell::open_history(&app)),
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(tauri_plugin_autostart::Builder::new().arg("--hidden").build())
        .invoke_handler(tauri::generate_handler![
            commands::init,
            commands::page_ready,
            commands::close_window,
            commands::report_error,
            commands::window_blob,
            commands::overlay_claim,
            commands::overlay_hide,
            commands::overlay_done,
            commands::windows_list,
            commands::windows_pick,
            commands::copy_image,
            commands::copy_text,
            commands::ask_save_path,
            commands::write_file,
            commands::reveal_file,
            commands::open_text,
            commands::text_found,
            commands::history_add,
            commands::history_update,
            commands::history_load,
            commands::history_result,
            commands::history_thumb,
            commands::history_list,
            commands::history_remove,
            commands::history_edit,
            commands::start_drag,
            commands::settings_get,
            commands::settings_set,
            commands::settings_pick_dir,
            commands::shortcuts_pause,
            commands::capture,
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            setup(app.handle())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                if shell::on_close(window.app_handle(), window.label()) {
                    api.prevent_close();
                }
            }
            WindowEvent::Destroyed => shell::on_destroyed(window.app_handle(), window.label()),
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("Không khởi động được Screen Short")
        .run(|app, event| match event {
            // Đóng hết cửa sổ thì vẫn chạy ngầm ở khay hệ thống
            RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { has_visible_windows: false, .. } => shell::spawn(app, |app| shell::open_history(&app)),
            _ => {
                let _ = app;
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chuyen_du_lieu_ban_cu_mot_lan() {
        let root = std::env::temp_dir().join(format!("ss-old-{}", std::process::id()));
        let (old, new) = (root.join("old"), root.join("new"));
        import_old_version(&old, &new);
        assert!(!new.exists());
        fs::create_dir_all(old.join("history/a")).unwrap();
        fs::write(old.join("history/a/base.png"), "x").unwrap();
        fs::write(old.join("settings.json"), "1").unwrap();
        import_old_version(&old, &new);
        assert_eq!(fs::read_to_string(new.join("history/a/base.png")).unwrap(), "x");
        fs::write(old.join("settings.json"), "2").unwrap();
        import_old_version(&old, &new);
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), "1");
        fs::remove_dir_all(root).unwrap();
    }
}
