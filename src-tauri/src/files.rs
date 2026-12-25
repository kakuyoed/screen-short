use chrono::{DateTime, Local};
use std::path::{Path, PathBuf};

pub fn format_name(pattern: &str, date: DateTime<Local>) -> String {
    let mut name = pattern.to_string();
    for (key, fmt) in [("{yyyy}", "%Y"), ("{MM}", "%m"), ("{dd}", "%d"), ("{HH}", "%H"), ("{mm}", "%M"), ("{ss}", "%S")] {
        name = name.replace(key, &date.format(fmt).to_string());
    }
    // Các ký tự Windows không cho phép trong tên file
    let name: String = name.chars().map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '-' } else { c }).collect();
    let name = name.trim_end_matches(['.', ' ']).trim();
    if name.is_empty() { "Chup".into() } else { name.into() }
}

/// Không bao giờ ghi đè file cũ: trùng tên thì thêm (2), (3)...
pub fn unique_path(dir: &Path, name: &str, ext: &str) -> PathBuf {
    let mut candidate = dir.join(format!("{name}.{ext}"));
    let mut i = 2;
    while candidate.exists() {
        candidate = dir.join(format!("{name} ({i}).{ext}"));
        i += 1;
    }
    candidate
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn ten_file() {
        let d = Local.with_ymd_and_hms(2026, 1, 5, 7, 8, 9).unwrap();
        assert_eq!(format_name("A_{yyyy}-{MM}-{dd}_{HH}{mm}{ss}", d), "A_2026-01-05_070809");
        assert_eq!(format_name("../x:y?", d), "..-x-y-");
        assert_eq!(format_name("...", d), "Chup");
    }

    #[test]
    fn khong_ghi_de() {
        let dir = std::env::temp_dir().join(format!("ss-file-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.png"), "").unwrap();
        assert_eq!(unique_path(&dir, "a", "png"), dir.join("a (2).png"));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
