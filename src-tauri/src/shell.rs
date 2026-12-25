//! Cửa sổ, lượt chụp, phím tắt và khay hệ thống.

use crate::{
    capture::{self, Shot},
    lock, platform,
    settings::{label, MODES},
    AppState, Context,
};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    io::Write,
    sync::atomic::{AtomicU64, Ordering::SeqCst},
    time::{Duration, Instant},
};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    window::Color, AppHandle, Emitter, LogicalSize, Manager, Monitor, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_opener::OpenerExt;

const TRAY: &str = "main";

pub fn state(app: &AppHandle) -> tauri::State<'_, AppState> {
    app.state::<AppState>()
}

/// Mở cửa sổ và chụp phải chạy ngoài luồng chính, nếu không Windows bị treo.
pub fn spawn(app: &AppHandle, f: impl FnOnce(AppHandle) + Send + 'static) {
    let app = app.clone();
    std::thread::spawn(move || f(app));
}

pub fn show_error(app: &AppHandle, message: &str, detail: &str) {
    eprintln!("{message} {detail}");
    let log = state(app).data_dir.join("errors.log");
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(log) {
        let _ = writeln!(file, "{} {message} {detail}", chrono::Local::now().format("%F %T"));
    }
    app.dialog().message(format!("{message}\n\n{detail}")).title("Screen Short").kind(MessageDialogKind::Error).show(|_| {});
}

// ---------------------------------------------------------------- Cửa sổ

type Builder<'a> = WebviewWindowBuilder<'a, tauri::Wry, AppHandle>;

fn open(app: &AppHandle, context: Context, title: &str, setup: impl FnOnce(Builder) -> Builder) -> Option<WebviewWindow> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let kind = context.kind;
    let label = format!("{kind}-{}", COUNTER.fetch_add(1, SeqCst));
    lock(&state(app).contexts).insert(label.clone(), context);
    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(format!("pages/{kind}.html").into()))
        .title(title)
        // Trang tự báo khi vẽ xong rồi mới hiện, để không chớp trắng
        .visible(false)
        .disable_drag_drop_handler();
    if let Some(dir) = &state(app).webview_dir {
        builder = builder.data_directory(dir.clone());
        // Bài thử điều khiển app qua cổng này. Chỉ mở khi dữ liệu đã tách riêng để thử.
        #[cfg(windows)]
        if let Some(port) = std::env::var("SCREENSHORT_TEST_PORT").ok().and_then(|p| p.parse::<u16>().ok()) {
            builder = builder.additional_browser_args(&format!(
                "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
            ));
        }
    }
    match setup(builder).build() {
        Ok(win) => Some(win),
        Err(e) => {
            lock(&state(app).contexts).remove(&label);
            show_error(app, "Không mở được cửa sổ.", &e.to_string());
            None
        }
    }
}

/// Giữ một cửa sổ ẩn để trình duyệt nhúng luôn chạy sẵn.
/// Không có nó, lần chụp đầu trên Windows phải chờ vài giây, các lần sau chậm gấp đôi.
pub fn keep_warm(app: &AppHandle) {
    open(app, Context { kind: "warm", ..Default::default() }, "Screen Short", |b| b.inner_size(1.0, 1.0).skip_taskbar(true).focused(false));
}

pub fn labels(app: &AppHandle, kind: &str) -> Vec<String> {
    lock(&state(app).contexts).iter().filter(|(_, c)| c.kind == kind).map(|(l, _)| l.clone()).collect()
}

fn existing(app: &AppHandle, kind: &str) -> Option<WebviewWindow> {
    labels(app, kind).first().and_then(|l| app.get_webview_window(l))
}

pub fn focus(win: &WebviewWindow) {
    let _ = win.show();
    let _ = win.unminimize();
    let _ = win.set_focus();
}

fn open_single(app: &AppHandle, kind: &'static str, title: &str, size: (f64, f64), min: (f64, f64), data: Value) {
    if let Some(win) = existing(app, kind) {
        return focus(&win);
    }
    open(app, Context { kind, data, ..Default::default() }, title, |b| {
        b.inner_size(size.0, size.1).min_inner_size(min.0, min.1).center()
    });
}

pub fn open_settings(app: &AppHandle, welcome: bool) {
    open_single(app, "settings", "Cài đặt Screen Short", (640.0, 720.0), (520.0, 480.0), json!({ "welcome": welcome }));
}

pub fn open_history(app: &AppHandle) {
    open_single(app, "history", "Lịch sử ảnh", (960.0, 680.0), (560.0, 400.0), json!({}));
}

fn cursor_monitor(app: &AppHandle) -> Option<Monitor> {
    let at = app.cursor_position().ok();
    at.and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
        .or_else(|| app.available_monitors().ok()?.into_iter().next())
}

pub fn open_editor(app: &AppHandle, history_id: &str) {
    let open_ids: Vec<_> = lock(&state(app).contexts)
        .iter()
        .filter(|(_, c)| c.kind == "editor" && c.data["historyId"] == history_id)
        .map(|(l, _)| l.clone())
        .collect();
    if let Some(win) = open_ids.first().and_then(|l| app.get_webview_window(l)) {
        return focus(&win);
    }
    let area = cursor_monitor(app).map(|m| m.work_area().size.to_logical::<f64>(m.scale_factor()));
    let area = area.unwrap_or(LogicalSize::new(1280.0, 800.0));
    let data = json!({ "historyId": history_id });
    open(app, Context { kind: "editor", data, ..Default::default() }, "Sửa ảnh", |b| {
        b.inner_size((area.width - 40.0).min(1240.0), (area.height - 80.0).min(820.0)).min_inner_size(760.0, 480.0).center()
    });
}

pub fn open_text(app: &AppHandle, png: Vec<u8>, history_id: Option<String>) {
    let data = json!({ "historyId": history_id });
    open(app, Context { kind: "text", data, blob: Some(png), ..Default::default() }, "Chữ trong ảnh", |b| {
        b.inner_size(520.0, 460.0).min_inner_size(360.0, 280.0).center()
    });
}

pub fn close_all(app: &AppHandle, kind: &str) {
    for label in labels(app, kind) {
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.destroy();
        }
    }
}

/// Cửa sổ nhỏ không viền, không giành bàn phím. place nhận vùng làm việc và kích thước tính bằng pixel thật.
fn open_floating(app: &AppHandle, kind: &'static str, data: Value, size: (f64, f64), place: impl Fn(&Monitor, PhysicalPosition<i32>) -> PhysicalPosition<i32>) {
    let Some(monitor) = cursor_monitor(app) else { return };
    let win = open(app, Context { kind, data, ..Default::default() }, "Screen Short", |b| {
        b.inner_size(size.0, size.1)
            .decorations(false)
            .resizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .focused(false)
            .focusable(false)
            .accept_first_mouse(true)
    });
    if let Some(win) = win {
        let k = monitor.scale_factor();
        let real = PhysicalPosition::new((size.0 * k) as i32, (size.1 * k) as i32);
        let _ = win.set_position(place(&monitor, real));
        let _ = win.set_size(LogicalSize::new(size.0, size.1));
    }
}

pub fn open_toast(app: &AppHandle, history_id: &str, saved_path: Option<String>) {
    close_all(app, "toast");
    let data = json!({ "historyId": history_id, "savedPath": saved_path });
    open_floating(app, "toast", data, (280.0, 230.0), |m, size| {
        let area = m.work_area();
        let gap = (16.0 * m.scale_factor()) as i32;
        PhysicalPosition::new(
            area.position.x + area.size.width as i32 - size.x - gap,
            area.position.y + area.size.height as i32 - size.y - gap,
        )
    });
}

/// Trả về true nếu chưa được đóng ngay.
pub fn on_close(app: &AppHandle, label: &str) -> bool {
    {
        let state = state(app);
        let mut contexts = lock(&state.contexts);
        let Some(c) = contexts.get_mut(label) else { return false };
        if c.kind != "editor" || c.closing {
            return false;
        }
        c.closing = true;
    }
    // Lưu nốt thay đổi rồi mới đóng; quá 5 giây thì thôi chờ
    let _ = app.emit_to(label, "editor:flush", ());
    let label = label.to_string();
    spawn(app, move |app| {
        std::thread::sleep(Duration::from_secs(5));
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.destroy();
        }
    });
    true
}

pub fn on_destroyed(app: &AppHandle, label: &str) {
    let kind = lock(&state(app).contexts).remove(label).map(|c| c.kind);
    // Đóng một lớp phủ bằng Alt+F4 cũng phải gỡ hết các lớp phủ
    if kind == Some("overlay") {
        end_capture(app);
    }
    if state(app).quitting.load(SeqCst) && labels(app, "editor").is_empty() {
        app.exit(0);
    }
}

fn quit(app: &AppHandle) {
    state(app).quitting.store(true, SeqCst);
    let editors = labels(app, "editor");
    if editors.is_empty() {
        return app.exit(0);
    }
    for win in editors.iter().filter_map(|l| app.get_webview_window(l)) {
        let _ = win.close();
    }
}

// ---------------------------------------------------------------- Chụp

pub fn capture_arg(args: impl Iterator<Item = String>) -> Option<&'static str> {
    args.filter_map(|a| a.strip_prefix("--capture=").map(str::to_string)).find_map(|m| known_mode(&m))
}

pub fn known_mode(mode: &str) -> Option<&'static str> {
    MODES.into_iter().find(|m| *m == mode)
}

pub fn start_capture(app: &AppHandle, mode: &'static str) {
    spawn(app, move |app| {
        if state(&app).capturing.swap(true, SeqCst) {
            return;
        }
        let started = run_capture(&app, mode).unwrap_or_else(|e| {
            show_error(&app, "Không chụp được màn hình.", &e);
            false
        });
        if !started {
            end_capture(&app);
        }
    });
}

/// Trả về true nếu lớp phủ đã mở và lượt chụp còn tiếp tục.
fn run_capture(app: &AppHandle, mode: &str) -> Result<bool, String> {
    if !platform::has_screen_permission() {
        ask_permission(app);
        return Ok(false);
    }
    if !labels(app, "toast").is_empty() {
        close_all(app, "toast");
        std::thread::sleep(Duration::from_millis(80));
    }
    if mode == "window" {
        open_single(app, "picker", "Chọn cửa sổ để chụp", (900.0, 640.0), (480.0, 360.0), json!({}));
        return Ok(false);
    }
    if mode == "delay" && !countdown(app) {
        return Ok(false);
    }
    open_overlays(app, mode, capture::grab_screens(app)?);
    Ok(!labels(app, "overlay").is_empty())
}

fn ask_permission(app: &AppHandle) {
    let open = app
        .dialog()
        .message("Mở Cài đặt hệ thống > Quyền riêng tư & Bảo mật > Ghi màn hình, bật Screen Short rồi mở lại app.")
        .title("Screen Short cần quyền ghi màn hình")
        .buttons(MessageDialogButtons::OkCancelCustom("Mở cài đặt".into(), "Để sau".into()))
        .blocking_show();
    if open {
        let url = "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";
        let _ = app.opener().open_url(url, None::<&str>);
    }
}

fn countdown(app: &AppHandle) -> bool {
    let state = state(app);
    let seconds = lock(&state.settings).data["delaySeconds"].as_u64().unwrap_or(3);
    state.cancel_countdown.store(false, SeqCst);
    open_floating(app, "countdown", json!({ "seconds": seconds }), (120.0, 120.0), |m, size| {
        let area = m.work_area();
        let top = (40.0 * m.scale_factor()) as i32;
        PhysicalPosition::new(area.position.x + (area.size.width as i32 - size.x) / 2, area.position.y + top)
    });
    let _ = app.global_shortcut().on_shortcut("Escape", |app, _, _| crate::shell::state(app).cancel_countdown.store(true, SeqCst));
    let end = Instant::now() + Duration::from_secs(seconds);
    while Instant::now() < end && !state.cancel_countdown.load(SeqCst) {
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = app.global_shortcut().unregister("Escape");
    close_all(app, "countdown");
    std::thread::sleep(Duration::from_millis(120)); // chờ cửa sổ đếm ngược biến mất hẳn
    !state.cancel_countdown.load(SeqCst)
}

fn open_overlays(app: &AppHandle, mode: &str, shots: Vec<Shot>) {
    let last = match mode {
        "repeat" => lock(&state(app).settings).data["lastRegion"].clone(),
        _ => Value::Null,
    };
    let last_id = last["displayId"].as_i64().filter(|id| shots.iter().any(|s| s.id == *id));
    let under_cursor = cursor_monitor(app).and_then(|m| shots.iter().find(|s| s.position == *m.position()).map(|s| s.id));
    let active = last_id.or(under_cursor).unwrap_or(shots[0].id);

    for shot in shots {
        let (width, height) = shot.image.dimensions();
        let logical = shot.size.to_logical::<f64>(shot.scale);
        let mine = shot.id == active;
        let region = match (mine, mode) {
            (true, "screen") => json!({ "x": 0, "y": 0, "width": logical.width, "height": logical.height }),
            (true, _) if last_id.is_some() => last.clone(),
            _ => Value::Null,
        };
        let context = Context {
            kind: "overlay",
            data: json!({
                "mode": mode, "region": region, "locked": !mine && (mode == "screen" || last_id.is_some()),
                "width": width, "height": height, "displayId": shot.id, "displayWidth": logical.width,
            }),
            blob: Some(shot.image.into_raw()),
            active: mine,
            closing: false,
        };
        let at = shot.position.to_logical::<f64>(shot.scale);
        let win = open(app, context, "Screen Short", |b| {
            b.position(at.x, at.y)
                .inner_size(logical.width, logical.height)
                .decorations(false)
                .resizable(false)
                .shadow(false)
                .skip_taskbar(true)
                .always_on_top(true)
                .visible_on_all_workspaces(true)
                .accept_first_mouse(true)
                .background_color(Color(0, 0, 0, 255))
        });
        if let Some(win) = win {
            // Đặt lại theo pixel thật: các màn hình có thể khác tỷ lệ phóng
            let _ = win.set_position(shot.position);
            let _ = win.set_size(shot.size);
            platform::cover_screen(&win);
        }
    }
}

pub fn end_capture(app: &AppHandle) {
    close_all(app, "overlay");
    state(app).capturing.store(false, SeqCst);
}

// ---------------------------------------------------------------- Lịch sử

pub fn history_changed(app: &AppHandle) {
    for label in labels(app, "history") {
        let _ = app.emit_to(label, "history:changed", ());
    }
}

pub fn prune_history(app: &AppHandle, new_id: &str) {
    let state = state(app);
    let mut keep: HashSet<String> = lock(&state.contexts)
        .values()
        .filter(|c| c.kind == "editor")
        .filter_map(|c| c.data["historyId"].as_str().map(str::to_string))
        .collect();
    keep.insert(new_id.to_string());
    let limit = lock(&state.settings).data["historyLimit"].as_u64().unwrap_or(200) as usize;
    state.history.prune(limit, &keep);
}

// ---------------------------------------------------------------- Phím tắt và khay hệ thống

pub fn register_shortcuts(app: &AppHandle) {
    let state = state(app);
    let _ = app.global_shortcut().unregister_all();
    let mut errors = vec![];
    let mut used = HashSet::new();
    for mode in MODES {
        let key = lock(&state.settings).data["shortcuts"][mode].as_str().unwrap_or_default().to_string();
        if key.is_empty() {
            continue;
        }
        let handler = move |app: &AppHandle, _: &_, event: tauri_plugin_global_shortcut::ShortcutEvent| {
            if event.state == ShortcutState::Pressed {
                start_capture(app, mode);
            }
        };
        if !used.insert(key.clone()) || app.global_shortcut().on_shortcut(key.as_str(), handler).is_err() {
            errors.push(mode);
        }
    }
    *lock(&state.shortcut_errors) = errors;
}

pub fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let settings = lock(&state(app).settings).data.clone();
    let errors = lock(&state(app).shortcut_errors).clone();
    let mut menu = MenuBuilder::new(app);
    for mode in MODES {
        let title = match mode {
            "delay" => format!("{} {} giây", label(mode), settings["delaySeconds"]),
            _ => label(mode).to_string(),
        };
        let mut item = MenuItemBuilder::with_id(mode, &title);
        let key = settings["shortcuts"][mode].as_str().unwrap_or_default();
        if !key.is_empty() && !errors.contains(&mode) {
            item = item.accelerator(key);
        }
        // Phím không viết được trên menu thì vẫn giữ mục đó, chỉ bỏ phần ghi phím
        menu = match item.build(app) {
            Ok(item) => menu.item(&item),
            Err(_) => menu.item(&MenuItemBuilder::with_id(mode, &title).build(app)?),
        };
    }
    let menu = menu
        .separator()
        .text("history", "Lịch sử ảnh")
        .text("folder", "Mở thư mục lưu")
        .text("settings", "Cài đặt")
        .separator()
        .text("quit", "Thoát")
        .build()?;

    if let Some(tray) = app.tray_by_id(TRAY) {
        return tray.set_menu(Some(menu));
    }
    let icon = if cfg!(target_os = "macos") {
        tauri::include_image!("../assets/trayTemplate@2x.png")
    } else {
        tauri::include_image!("../assets/tray@2x.png")
    };
    let builder = TrayIconBuilder::with_id(TRAY);
    let builder = if cfg!(target_os = "macos") { builder.icon_templated(icon) } else { builder.icon(icon) };
    builder
        .tooltip("Screen Short")
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(|app, event| match event.id().as_ref() {
            "history" => spawn(app, |app| open_history(&app)),
            "settings" => spawn(app, |app| open_settings(&app, false)),
            "folder" => {
                let dir = lock(&state(app).settings).str("saveDir");
                let _ = std::fs::create_dir_all(&dir);
                let _ = app.opener().open_path(dir, None::<&str>);
            }
            "quit" => quit(app),
            other => {
                if let Some(mode) = known_mode(other) {
                    // Chờ menu đóng để không dính vào ảnh
                    spawn(app, move |app| {
                        std::thread::sleep(Duration::from_millis(250));
                        start_capture(&app, mode);
                    });
                }
            }
        })
        .on_tray_icon_event(|tray, event| {
            let left_up = matches!(event, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. });
            if left_up && !cfg!(target_os = "macos") {
                start_capture(tray.app_handle(), "region");
            }
        })
        .build(app)?;
    Ok(())
}

pub fn apply_autostart(app: &AppHandle) {
    // Bản đang phát triển hoặc chạy thử không được tự ghi vào máy
    if cfg!(debug_assertions) || state(app).webview_dir.is_some() {
        return;
    }
    let wanted = lock(&state(app).settings).flag("openAtLogin");
    let auto = app.autolaunch();
    if auto.is_enabled().unwrap_or(false) != wanted {
        let _ = if wanted { auto.enable() } else { auto.disable() };
    }
}

