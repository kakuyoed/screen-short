//! Các lệnh mà giao diện được gọi.

use crate::{
    capture, files, history::Update, lock,
    packed::{bytes, pack, respond, unpack},
    settings::{label, FORMATS, MODES},
    shell::{self, state},
};
use serde_json::{json, Map, Value};
use std::{fs, path::PathBuf, time::Duration};
use tauri::{
    ipc::{Request, Response},
    AppHandle, Emitter, Manager, WebviewWindow,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_global_shortcut::GlobalShortcutExt;
use tauri_plugin_opener::OpenerExt;

type Result<T> = std::result::Result<T, String>;

fn text(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Một trường trong dữ liệu của cửa sổ đang gọi.
fn own(app: &AppHandle, win: &WebviewWindow, key: &str) -> Option<String> {
    lock(&state(app).contexts).get(win.label())?.data[key].as_str().map(str::to_string)
}

fn own_history(app: &AppHandle, win: &WebviewWindow) -> Result<String> {
    own(app, win, "historyId").ok_or_else(|| "Cửa sổ này không có ảnh".into())
}

// ---------------------------------------------------------------- Chung

#[tauri::command(async)]
pub fn init(app: AppHandle, win: WebviewWindow) -> Result<Value> {
    let state = state(&app);
    let mut data = lock(&state.contexts).get(win.label()).map(|c| c.data.clone()).ok_or("Cửa sổ lạ")?;
    data["settings"] = lock(&state.settings).data.clone();
    data["platform"] = json!(if cfg!(target_os = "macos") { "darwin" } else if cfg!(windows) { "win32" } else { "linux" });
    Ok(data)
}

/// Trang đã vẽ xong: giờ mới hiện cửa sổ.
#[tauri::command(async)]
pub fn page_ready(app: AppHandle, win: WebviewWindow) -> Result<()> {
    let (kind, active) = lock(&state(&app).contexts).get(win.label()).map(|c| (c.kind, c.active)).ok_or("Cửa sổ lạ")?;
    match kind {
        "toast" => win.show().map_err(text)?,
        "countdown" => {
            win.show().map_err(text)?;
            // Chỉ đặt được sau khi cửa sổ đã hiện
            win.set_ignore_cursor_events(true).map_err(text)?;
        }
        "overlay" if !active => win.show().map_err(text)?,
        _ => shell::focus(&win),
    }
    Ok(())
}

#[tauri::command(async)]
pub fn close_window(win: WebviewWindow) -> Result<()> {
    win.close().map_err(text)
}

#[tauri::command(async)]
pub fn report_error(app: AppHandle, message: String, detail: String) {
    shell::show_error(&app, &message, &detail);
}

/// Ảnh lớn đi kèm cửa sổ, chỉ lấy được một lần để giải phóng bộ nhớ.
#[tauri::command(async)]
pub fn window_blob(app: AppHandle, win: WebviewWindow) -> Result<Response> {
    let blob = lock(&state(&app).contexts).get_mut(win.label()).and_then(|c| c.blob.take());
    blob.map(Response::new).ok_or_else(|| "Không có ảnh".into())
}

// ---------------------------------------------------------------- Lớp phủ

#[tauri::command(async)]
pub fn overlay_claim(app: AppHandle, win: WebviewWindow) {
    for other in shell::labels(&app, "overlay").iter().filter(|l| *l != win.label()) {
        let _ = app.emit_to(other, "overlay:locked", ());
    }
}

#[tauri::command(async)]
pub fn overlay_hide(app: AppHandle) {
    for win in shell::labels(&app, "overlay").iter().filter_map(|l| app.get_webview_window(l)) {
        let _ = win.hide();
    }
}

#[tauri::command(async)]
pub fn overlay_done(app: AppHandle, win: WebviewWindow, request: Request<'_>) -> Result<()> {
    let data = bytes(&request)?;
    let (done, blobs) = unpack(&data)?;
    if let Some(region) = done["region"].as_object() {
        let mut region: Map<String, Value> = region.clone();
        let id = lock(&state(&app).contexts).get(win.label()).map(|c| c.data["displayId"].clone());
        region.insert("displayId".into(), id.unwrap_or_default());
        lock(&state(&app).settings).update(&json!({ "lastRegion": region }))?;
    }
    shell::end_capture(&app);
    let id = done["historyId"].as_str();
    if let Some(png) = blobs.first() {
        shell::open_text(&app, png.to_vec(), id.map(str::to_string));
    } else if let Some(id) = id {
        if done["edit"] == true {
            shell::open_editor(&app, id);
        } else if done["toast"] == true && lock(&state(&app).settings).flag("showToast") {
            shell::open_toast(&app, id, done["savedPath"].as_str().map(str::to_string));
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- Chọn cửa sổ

#[tauri::command(async)]
pub fn windows_list() -> Result<Response> {
    let list = capture::list_windows()?;
    let info: Vec<Value> = list.iter().map(|w| json!({ "id": w.id, "name": w.name })).collect();
    let thumbs: Vec<&[u8]> = list.iter().map(|w| w.thumb.as_slice()).collect();
    Ok(respond(json!({ "list": info }), &thumbs))
}

#[tauri::command(async)]
pub fn windows_pick(app: AppHandle, win: WebviewWindow, id: u32) -> Result<bool> {
    // Ẩn đi để không che cửa sổ cần chụp
    let _ = win.hide();
    std::thread::sleep(Duration::from_millis(200));
    let Some(image) = capture::grab_window(id) else {
        shell::focus(&win);
        return Ok(false);
    };
    let (w, h) = image.dimensions();
    let unit = win.scale_factor().unwrap_or(1.0);
    let png = capture::encode_png(&image)?;
    let thumb = capture::encode_png(&capture::thumbnail(&image, 480))?;
    let doc = json!({ "v": 1, "unit": unit, "crop": { "x": 0, "y": 0, "w": w, "h": h }, "shapes": [], "beauty": null, "scale": 1 });
    let id = add_history(&app, (w as u64, h as u64), &png, &doc, &png, &thumb)?;
    put_image(&app, image)?;
    let _ = win.destroy();
    shell::open_editor(&app, &id);
    Ok(true)
}

// ---------------------------------------------------------------- Clipboard

fn with_clipboard<T>(app: &AppHandle, f: impl Fn(&mut arboard::Clipboard) -> std::result::Result<T, arboard::Error>) -> Result<T> {
    let state = state(app);
    let mut slot = lock(&state.clipboard);
    let mut last = String::new();
    // App khác có thể đang giữ clipboard trong chốc lát
    for _ in 0..8 {
        if slot.is_none() {
            match arboard::Clipboard::new() {
                Ok(c) => *slot = Some(c),
                Err(e) => last = e.to_string(),
            }
        }
        if let Some(clipboard) = slot.as_mut() {
            match f(clipboard) {
                Ok(v) => return Ok(v),
                Err(e) => last = e.to_string(),
            }
        }
        *slot = None;
        std::thread::sleep(Duration::from_millis(60));
    }
    Err(format!("Không copy được: {last}"))
}

fn put_image(app: &AppHandle, image: image::RgbaImage) -> Result<()> {
    let (width, height) = (image.width() as usize, image.height() as usize);
    let raw = image.into_raw();
    with_clipboard(app, |c| c.set_image(arboard::ImageData { width, height, bytes: raw.as_slice().into() }))
}

#[tauri::command(async)]
pub fn copy_image(app: AppHandle, request: Request<'_>) -> Result<()> {
    put_image(&app, capture::decode_png(&bytes(&request)?)?)
}

#[tauri::command(async)]
pub fn copy_text(app: AppHandle, text: String) -> Result<()> {
    with_clipboard(&app, |c| c.set_text(text.as_str()))
}

// ---------------------------------------------------------------- Lưu file

#[tauri::command(async)]
pub fn ask_save_path(app: AppHandle, win: WebviewWindow, name: Option<String>) -> Result<Option<Value>> {
    let (dir, format, pattern) = {
        let state = state(&app);
        let s = lock(&state.settings);
        (PathBuf::from(s.str("saveDir")), s.str("format"), s.str("filePattern"))
    };
    fs::create_dir_all(&dir).map_err(text)?;
    let name = files::format_name(name.as_deref().unwrap_or(&pattern), chrono::Local::now());
    let mut dialog = app.dialog().file().set_title("Lưu ảnh").set_directory(&dir).set_file_name(format!("{name}.{format}"));
    if win.is_visible().unwrap_or(false) {
        dialog = dialog.set_parent(&win);
    }
    let mut order = vec![format.as_str()];
    order.extend(FORMATS.iter().filter(|f| **f != format));
    for f in order {
        dialog = match f {
            "png" => dialog.add_filter("Ảnh PNG", &["png"]),
            "jpg" => dialog.add_filter("Ảnh JPG", &["jpg", "jpeg"]),
            "webp" => dialog.add_filter("Ảnh WebP", &["webp"]),
            _ => dialog.add_filter("Tài liệu PDF", &["pdf"]),
        };
    }
    let Some(mut file) = dialog.blocking_save_file().and_then(|f| f.into_path().ok()) else { return Ok(None) };
    let mut ext = file.extension().map(|e| e.to_string_lossy().to_lowercase().replace("jpeg", "jpg")).unwrap_or_default();
    if !FORMATS.contains(&ext.as_str()) {
        // Hộp thoại chưa hỏi ghi đè cho tên có thêm đuôi, nên tự tránh trùng
        let base = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or(name);
        file = files::unique_path(file.parent().unwrap_or(&dir), &base, &format);
        ext = format;
    }
    let token = format!("{}-{}", chrono::Local::now().timestamp_micros(), win.label());
    lock(&state(&app).save_tokens).insert(token.clone(), (file, ext.clone()));
    Ok(Some(json!({ "token": token, "format": ext })))
}

#[tauri::command(async)]
pub fn write_file(app: AppHandle, request: Request<'_>) -> Result<String> {
    let data = bytes(&request)?;
    let (meta, blobs) = unpack(&data)?;
    let content = *blobs.first().ok_or("Thiếu dữ liệu ảnh")?;
    let format = meta["format"].as_str().filter(|f| FORMATS.contains(f)).ok_or("Định dạng không hỗ trợ")?;
    let state = state(&app);
    let file = if let Some(token) = meta["token"].as_str() {
        let (file, ext) = lock(&state.save_tokens).remove(token).ok_or("Phiên lưu đã hết hạn")?;
        if ext != format {
            return Err("Định dạng không khớp".into());
        }
        file
    } else {
        let (dir, pattern) = {
            let s = lock(&state.settings);
            (PathBuf::from(s.str("saveDir")), s.str("filePattern"))
        };
        fs::create_dir_all(&dir).map_err(text)?;
        files::unique_path(&dir, &files::format_name(meta["name"].as_str().unwrap_or(&pattern), chrono::Local::now()), format)
    };
    // Trình duyệt trên Mac không tạo được WebP nên phần này luôn làm ở đây
    let encoded = match meta["rgba"].as_bool() {
        Some(true) => Some(encode_webp(content, &meta)?),
        _ => None,
    };
    fs::write(&file, encoded.as_deref().unwrap_or(content)).map_err(|e| format!("Không ghi được {}: {e}", file.display()))?;
    Ok(file.to_string_lossy().into_owned())
}

fn encode_webp(rgba: &[u8], meta: &Value) -> Result<Vec<u8>> {
    let side = |k: &str| meta[k].as_u64().unwrap_or(0) as u32;
    let (w, h) = (side("width"), side("height"));
    if w == 0 || h == 0 || rgba.len() != w as usize * h as usize * 4 {
        return Err("Dữ liệu ảnh không khớp kích thước".into());
    }
    let quality = meta["quality"].as_f64().unwrap_or(92.0) as f32;
    let out = webp::Encoder::from_rgba(rgba, w, h).encode_simple(false, quality);
    out.map(|m| m.to_vec()).map_err(|e| format!("Không tạo được WebP: {e:?}. WebP chỉ nhận ảnh tối đa 16383 pixel mỗi chiều."))
}

#[tauri::command(async)]
pub fn reveal_file(app: AppHandle, win: WebviewWindow) -> Result<()> {
    match own(&app, &win, "savedPath") {
        Some(path) => app.opener().reveal_item_in_dir(path).map_err(text),
        None => Ok(()),
    }
}

// ---------------------------------------------------------------- Lấy chữ

#[tauri::command(async)]
pub fn open_text(app: AppHandle, win: WebviewWindow, request: Request<'_>) -> Result<()> {
    let id = own(&app, &win, "historyId");
    shell::open_text(&app, bytes(&request)?, id);
    Ok(())
}

/// Ghi chữ vào lịch sử để tìm lại ảnh theo nội dung.
#[tauri::command(async)]
pub fn text_found(app: AppHandle, win: WebviewWindow, text: String) -> Result<()> {
    let Some(id) = own(&app, &win, "historyId") else { return Ok(()) };
    state(&app).history.update(&id, Update { meta: Some(json!({ "text": text })), ..Default::default() })?;
    shell::history_changed(&app);
    Ok(())
}

// ---------------------------------------------------------------- Lịch sử

fn add_history(app: &AppHandle, size: (u64, u64), base: &[u8], doc: &Value, result: &[u8], thumb: &[u8]) -> Result<String> {
    let name = files::format_name(&lock(&state(app).settings).str("filePattern"), chrono::Local::now());
    let id = state(app).history.add(&name, size, base, doc, result, thumb)?;
    shell::prune_history(app, &id);
    shell::history_changed(app);
    Ok(id)
}

fn size_of(meta: &Value) -> (u64, u64) {
    (meta["width"].as_u64().unwrap_or(0), meta["height"].as_u64().unwrap_or(0))
}

#[tauri::command(async)]
pub fn history_add(app: AppHandle, request: Request<'_>) -> Result<String> {
    let data = bytes(&request)?;
    let (meta, blobs) = unpack(&data)?;
    let [base, result, thumb] = blobs[..] else { return Err("Thiếu dữ liệu ảnh".into()) };
    add_history(&app, size_of(&meta), base, &meta["doc"], result, thumb)
}

#[tauri::command(async)]
pub fn history_update(app: AppHandle, win: WebviewWindow, request: Request<'_>) -> Result<()> {
    let id = own_history(&app, &win)?;
    let data = bytes(&request)?;
    let (meta, blobs) = unpack(&data)?;
    let mut update = Update { doc: Some(&meta["doc"]), ..Default::default() };
    if let [result, thumb] = blobs[..] {
        let (width, height) = size_of(&meta);
        update = Update { result: Some(result), thumb: Some(thumb), meta: Some(json!({ "width": width, "height": height })), ..update };
    }
    state(&app).history.update(&id, update)?;
    if !blobs.is_empty() {
        shell::history_changed(&app);
    }
    Ok(())
}

fn load(app: &AppHandle, id: &str, image: &str) -> Result<Response> {
    let state = state(app);
    let h = &state.history;
    let info = json!({ "doc": h.json(id, "doc.json")?, "meta": h.json(id, "meta.json")? });
    Ok(Response::new(pack(info, &[&h.read(id, image)?])))
}

#[tauri::command(async)]
pub fn history_load(app: AppHandle, win: WebviewWindow) -> Result<Response> {
    load(&app, &own_history(&app, &win)?, "base.png")
}

#[tauri::command(async)]
pub fn history_result(app: AppHandle, id: String) -> Result<Response> {
    load(&app, &id, "result.png")
}

#[tauri::command(async)]
pub fn history_thumb(app: AppHandle, id: String) -> Result<Response> {
    state(&app).history.read(&id, "thumb.png").map(Response::new)
}

#[tauri::command(async)]
pub fn history_list(app: AppHandle) -> Vec<Value> {
    state(&app).history.list()
}

#[tauri::command(async)]
pub fn history_remove(app: AppHandle, win: WebviewWindow, ids: Vec<String>) -> Result<bool> {
    let question = if ids.len() > 1 { format!("Xóa {} ảnh khỏi lịch sử?", ids.len()) } else { "Xóa ảnh này khỏi lịch sử?".into() };
    let sure = app
        .dialog()
        .message(format!("{question}\nFile bạn đã lưu ra ngoài không bị ảnh hưởng."))
        .title("Xóa ảnh")
        .kind(MessageDialogKind::Warning)
        .parent(&win)
        .buttons(MessageDialogButtons::OkCancelCustom("Xóa".into(), "Giữ lại".into()))
        .blocking_show();
    if !sure {
        return Ok(false);
    }
    let open: Vec<String> = lock(&state(&app).contexts)
        .iter()
        .filter(|(_, c)| c.kind == "editor" && c.data["historyId"].as_str().is_some_and(|id| ids.iter().any(|i| i == id)))
        .map(|(l, _)| l.clone())
        .collect();
    for w in open.iter().filter_map(|l| app.get_webview_window(l)) {
        let _ = w.destroy();
    }
    for id in &ids {
        state(&app).history.remove(id)?;
    }
    shell::history_changed(&app);
    Ok(true)
}

#[tauri::command(async)]
pub fn history_edit(app: AppHandle, id: String) -> Result<()> {
    state(&app).history.file(&id, "")?;
    shell::open_editor(&app, &id);
    Ok(())
}

/// Kéo ảnh thả sang app khác. Gọi khi người dùng đang giữ chuột.
#[tauri::command(async)]
pub fn start_drag(app: AppHandle, win: WebviewWindow, id: String) -> Result<()> {
    let state = state(&app);
    let h = &state.history;
    let name = h.json(&id, "meta.json")?["name"].as_str().unwrap_or("Chup").to_string();
    let dir = std::env::temp_dir().join("screen-short");
    fs::create_dir_all(&dir).map_err(text)?;
    let file = dir.join(format!("{}.png", files::format_name(&name, chrono::Local::now())));
    fs::copy(h.file(&id, "result.png")?, &file).map_err(text)?;
    let thumb = capture::thumbnail(&capture::decode_png(&h.read(&id, "thumb.png")?)?, 128);
    let icon = drag::Image::Raw(capture::encode_png(&thumb)?);
    let target = win.clone();
    win.run_on_main_thread(move || {
        #[cfg(target_os = "linux")]
        let Ok(handle) = target.gtk_window() else { return };
        #[cfg(not(target_os = "linux"))]
        let handle = target;
        if let Err(e) = drag::start_drag(&handle, drag::DragItem::Files(vec![file]), icon, |_, _| {}, drag::Options::default()) {
            eprintln!("Không kéo được ảnh: {e}");
        }
    })
    .map_err(text)
}

// ---------------------------------------------------------------- Cài đặt

fn settings_view(app: &AppHandle) -> Value {
    let state = state(app);
    let labels: Vec<Value> = MODES.iter().map(|m| json!([m, label(m)])).collect();
    let errors = lock(&state.shortcut_errors).clone();
    let settings = lock(&state.settings).data.clone();
    json!({ "settings": settings, "shortcutErrors": errors, "labels": labels, "version": app.package_info().version.to_string() })
}

#[tauri::command(async)]
pub fn settings_get(app: AppHandle) -> Value {
    settings_view(&app)
}

#[tauri::command(async)]
pub fn settings_set(app: AppHandle, patch: Value) -> Result<Value> {
    lock(&state(&app).settings).update(&patch)?;
    let changed = |key: &str| patch.get(key).is_some();
    if changed("shortcuts") {
        shell::register_shortcuts(&app);
    }
    if changed("shortcuts") || changed("delaySeconds") {
        shell::build_tray(&app).map_err(text)?;
    }
    if changed("openAtLogin") {
        shell::apply_autostart(&app);
    }
    Ok(settings_view(&app))
}

#[tauri::command(async)]
pub fn settings_pick_dir(app: AppHandle, win: WebviewWindow) -> Result<Value> {
    let current = lock(&state(&app).settings).str("saveDir");
    let picked = app.dialog().file().set_parent(&win).set_directory(current).blocking_pick_folder();
    if let Some(dir) = picked.and_then(|p| p.into_path().ok()) {
        lock(&state(&app).settings).update(&json!({ "saveDir": dir }))?;
    }
    Ok(settings_view(&app))
}

#[tauri::command(async)]
pub fn shortcuts_pause(app: AppHandle, paused: bool) {
    if paused {
        let _ = app.global_shortcut().unregister_all();
    } else {
        shell::register_shortcuts(&app);
    }
}

#[tauri::command(async)]
pub fn capture(app: AppHandle, mode: String) {
    if let Some(mode) = shell::known_mode(&mode) {
        shell::start_capture(&app, mode);
    }
}

