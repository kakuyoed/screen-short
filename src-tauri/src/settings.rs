use serde_json::{json, Map, Value};
use std::{fs, path::{Path, PathBuf}};

pub const MODES: [&str; 6] = ["region", "screen", "window", "repeat", "delay", "ocr"];
pub const FORMATS: [&str; 4] = ["png", "jpg", "webp", "pdf"];

pub fn label(mode: &str) -> &'static str {
    match mode {
        "region" => "Chụp vùng chọn",
        "screen" => "Chụp toàn màn hình",
        "window" => "Chụp cửa sổ",
        "repeat" => "Chụp lại vùng cũ",
        "delay" => "Chụp hẹn giờ",
        _ => "Lấy chữ trong ảnh",
    }
}

pub fn defaults(mac: bool, pictures: &Path) -> Value {
    // Trên Mac, Cmd+Shift+3/4/5 đã thuộc về hệ thống nên dùng Option+Shift.
    let prefix = if mac { "Alt+Shift+" } else { "Control+Shift+" };
    let shortcuts: Map<String, Value> =
        MODES.iter().enumerate().map(|(i, m)| (m.to_string(), json!(format!("{prefix}{}", i + 1)))).collect();
    json!({
        "shortcuts": shortcuts,
        "saveDir": pictures.join("Screen Short"),
        "format": "png",
        "quality": 92,
        "filePattern": "Chup_{yyyy}-{MM}-{dd}_{HH}-{mm}-{ss}",
        "delaySeconds": 3,
        "copyOnSave": true,
        "saveOnCopy": false,
        "showToast": true,
        "openAtLogin": false,
        "historyLimit": 200,
        "welcomed": false,
        "lastRegion": null,
        "style": {
            "color": "#e5342b", "width": 4, "fill": false, "fontSize": 22, "textStyle": "plain", "stepSize": 16,
            "hlColor": "#ffe14d", "hlWidth": 20, "blurMode": "pixel", "blurAmount": 12
        },
        "beauty": { "on": false, "bg": "sunset", "padding": 48, "radius": 12, "shadow": 50 }
    })
}

fn same_type(a: &Value, b: &Value) -> bool {
    std::mem::discriminant(a) == std::mem::discriminant(b)
}

fn valid(key: &str, value: &Value, current: &Value) -> bool {
    let between = |min: f64, max: f64| value.as_f64().is_some_and(|v| v >= min && v <= max);
    match key {
        "saveDir" => value.as_str().is_some_and(|s| !s.is_empty()),
        "format" => value.as_str().is_some_and(|s| FORMATS.contains(&s)),
        "quality" => between(10.0, 100.0),
        "filePattern" => value.as_str().is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 120),
        "delaySeconds" => matches!(value.as_u64(), Some(3 | 5 | 10)),
        "historyLimit" => between(10.0, 2000.0),
        "lastRegion" => {
            value.is_null() || ["displayId", "x", "y", "width", "height"].iter().all(|k| value[k].is_number())
        }
        _ => same_type(value, current),
    }
}

/// Gộp dữ liệu lạ vào cài đặt hiện tại; giá trị sai kiểu thì bỏ qua.
pub fn merge(base: &Value, patch: &Value) -> Value {
    let mut out = base.clone();
    let (Some(target), Some(patch)) = (out.as_object_mut(), patch.as_object()) else { return out };
    for (key, current) in target.iter_mut() {
        let Some(value) = patch.get(key) else { continue };
        if let Some(group) = current.as_object_mut().filter(|_| key != "lastRegion") {
            for (k, v) in group.iter_mut() {
                if let Some(new) = value.get(k).filter(|new| same_type(new, v)) {
                    *v = new.clone();
                }
            }
        } else if valid(key, value, current) {
            *current = value.clone();
        }
    }
    out
}

pub struct Settings {
    file: PathBuf,
    pub data: Value,
}

impl Settings {
    pub fn load(file: PathBuf, defaults: Value) -> Self {
        let data = match fs::read_to_string(&file).map(|s| serde_json::from_str::<Value>(&s)) {
            Ok(Ok(saved)) => merge(&defaults, &saved),
            _ => defaults,
        };
        Self { file, data }
    }

    pub fn update(&mut self, patch: &Value) -> Result<(), String> {
        self.data = merge(&self.data, patch);
        let tmp = self.file.with_extension("tmp");
        let write = || -> std::io::Result<()> {
            fs::create_dir_all(self.file.parent().unwrap_or(Path::new(".")))?;
            fs::write(&tmp, serde_json::to_vec_pretty(&self.data)?)?;
            fs::rename(&tmp, &self.file)
        };
        write().map_err(|e| format!("Không ghi được cài đặt: {e}"))
    }

    pub fn str(&self, key: &str) -> String {
        self.data[key].as_str().unwrap_or_default().to_string()
    }

    pub fn flag(&self, key: &str) -> bool {
        self.data[key].as_bool().unwrap_or(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bo_qua_gia_tri_sai() {
        let base = defaults(false, Path::new("/p"));
        let m = merge(&base, &json!({
            "format": "exe", "quality": 500, "delaySeconds": 5, "la": 1,
            "style": { "width": "to", "color": "#000000", "la": 1 }, "lastRegion": { "x": 1 }
        }));
        assert_eq!(m["format"], "png");
        assert_eq!(m["quality"], 92);
        assert_eq!(m["delaySeconds"], 5);
        assert_eq!(m["style"]["width"], 4);
        assert_eq!(m["style"]["color"], "#000000");
        assert!(m.get("la").is_none() && m["style"].get("la").is_none());
        assert!(m["lastRegion"].is_null());
        assert_eq!(defaults(true, Path::new("/p"))["shortcuts"]["region"], "Alt+Shift+1");
    }

    #[test]
    fn vung_cu_ghi_de_duoc_nhieu_lan() {
        let base = defaults(false, Path::new("/p"));
        let region = |x: i32| json!({ "lastRegion": { "displayId": 1, "x": x, "y": 0, "width": 5, "height": 5 } });
        let once = merge(&base, &region(1));
        assert_eq!(merge(&once, &region(2))["lastRegion"]["x"], 2);
    }

    #[test]
    fn con_nguyen_sau_khi_mo_lai() {
        let dir = std::env::temp_dir().join(format!("ss-set-{}", std::process::id()));
        let file = dir.join("s.json");
        let d = || defaults(false, Path::new("/p"));
        Settings::load(file.clone(), d()).update(&json!({ "format": "webp" })).unwrap();
        assert_eq!(Settings::load(file.clone(), d()).data["format"], "webp");
        fs::write(&file, "{hỏng").unwrap();
        assert_eq!(Settings::load(file, d()).data["format"], "png");
        fs::remove_dir_all(dir).unwrap();
    }
}
