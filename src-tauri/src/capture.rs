use image::{codecs::png::{CompressionType, FilterType, PngEncoder}, ExtendedColorType, ImageEncoder, RgbaImage};
use tauri::{AppHandle, PhysicalPosition, PhysicalSize};

pub struct Shot {
    pub id: i64,
    pub position: PhysicalPosition<i32>,
    pub size: PhysicalSize<u32>,
    pub scale: f64,
    pub image: RgbaImage,
}

/// Mã màn hình theo vị trí, giữ nguyên qua các lần mở app nếu không đổi cách xếp màn hình.
fn monitor_id(p: &PhysicalPosition<i32>) -> i64 {
    p.x as i64 * 100_000 + p.y as i64
}

/// Chụp mọi màn hình ở độ phân giải thật.
pub fn grab_screens(app: &AppHandle) -> Result<Vec<Shot>, String> {
    let sources = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let mut shots = vec![];
    for (i, m) in app.available_monitors().map_err(|e| e.to_string())?.into_iter().enumerate() {
        let (position, scale) = (*m.position(), m.scale_factor());
        // macOS báo vị trí theo điểm, Windows theo pixel thật
        let unit = if cfg!(target_os = "macos") { scale } else { 1.0 };
        let same = |s: &&xcap::Monitor| {
            let near = |a: i32, b: i32| (a as f64 * unit - b as f64).abs() < 2.0;
            matches!((s.x(), s.y()), (Ok(x), Ok(y)) if near(x, position.x) && near(y, position.y))
        };
        let Some(source) = sources.iter().find(same).or_else(|| sources.get(i)) else { continue };
        let image = source.capture_image().map_err(|e| e.to_string())?;
        shots.push(Shot { id: monitor_id(&position), position, size: *m.size(), scale, image });
    }
    if shots.is_empty() { Err("Không chụp được màn hình nào".into()) } else { Ok(shots) }
}

pub struct Listed {
    pub id: u32,
    pub name: String,
    pub thumb: Vec<u8>,
}

pub fn list_windows() -> Result<Vec<Listed>, String> {
    let own = std::process::id();
    let mut list = vec![];
    for w in xcap::Window::all().map_err(|e| e.to_string())? {
        if w.pid().is_ok_and(|p| p == own) || w.is_minimized().unwrap_or(false) {
            continue;
        }
        let title = w.title().unwrap_or_default();
        // Bỏ các cửa sổ ẩn của hệ thống: không tên hoặc quá nhỏ
        if title.trim().is_empty() || w.width().unwrap_or(0) < 60 || w.height().unwrap_or(0) < 40 {
            continue;
        }
        let (Ok(id), Ok(image)) = (w.id(), w.capture_image()) else { continue };
        if image.width() == 0 || image.height() == 0 {
            continue;
        }
        list.push(Listed { id, name: title, thumb: encode_png(&thumbnail(&image, 480))? });
    }
    Ok(list)
}

pub fn grab_window(id: u32) -> Option<RgbaImage> {
    let w = xcap::Window::all().ok()?.into_iter().find(|w| w.id().is_ok_and(|i| i == id))?;
    if w.is_minimized().unwrap_or(false) {
        return None;
    }
    w.capture_image().ok().filter(|i| i.width() > 0 && i.height() > 0)
}

pub fn thumbnail(image: &RgbaImage, max: u32) -> RgbaImage {
    let k = (max as f64 / image.width().max(image.height()) as f64).min(1.0);
    let side = |v: u32| ((v as f64 * k).round() as u32).max(1);
    image::imageops::thumbnail(image, side(image.width()), side(image.height()))
}

pub fn encode_png(image: &RgbaImage) -> Result<Vec<u8>, String> {
    let mut out = vec![];
    PngEncoder::new_with_quality(&mut out, CompressionType::Fast, FilterType::Adaptive)
        .write_image(image.as_raw(), image.width(), image.height(), ExtendedColorType::Rgba8)
        .map_err(|e| e.to_string())?;
    Ok(out)
}

pub fn decode_png(bytes: &[u8]) -> Result<RgbaImage, String> {
    image::load_from_memory_with_format(bytes, image::ImageFormat::Png)
        .map(|i| i.into_rgba8())
        .map_err(|_| "Ảnh không hợp lệ".into())
}
