use serde_json::{json, Value};
use std::{collections::HashSet, fs, path::PathBuf, sync::atomic::{AtomicU32, Ordering}};

/// Mỗi ảnh là một thư mục: base.png (ảnh gốc), doc.json (các nét vẽ),
/// result.png (ảnh đã sửa), thumb.png, meta.json.
pub struct History {
    pub dir: PathBuf,
    counter: AtomicU32,
}

#[derive(Default)]
pub struct Update<'a> {
    pub doc: Option<&'a Value>,
    pub result: Option<&'a [u8]>,
    pub thumb: Option<&'a [u8]>,
    pub meta: Option<Value>,
}

/// 13 chữ số thời gian, gạch nối, 8 ký tự hex.
fn is_id(id: &str) -> bool {
    id.len() == 22
        && id.bytes().enumerate().all(|(i, b)| match i {
            0..=12 => b.is_ascii_digit(),
            13 => b == b'-',
            _ => b.is_ascii_digit() || (b'a'..=b'f').contains(&b),
        })
}

fn text(e: impl std::fmt::Display) -> String {
    format!("Lịch sử ảnh: {e}")
}

impl History {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir, counter: AtomicU32::new(0) }
    }

    pub fn file(&self, id: &str, name: &str) -> Result<PathBuf, String> {
        if !is_id(id) {
            return Err("Mã ảnh không hợp lệ".into());
        }
        Ok(self.dir.join(id).join(name))
    }

    pub fn add(&self, name: &str, size: (u64, u64), base: &[u8], doc: &Value, result: &[u8], thumb: &[u8]) -> Result<String, String> {
        let now = chrono::Local::now().timestamp_millis();
        let unique = std::process::id().wrapping_mul(0x9E37_79B1) ^ self.counter.fetch_add(1, Ordering::Relaxed);
        let id = format!("{now:013}-{unique:08x}");
        fs::create_dir_all(self.dir.join(&id)).map_err(text)?;
        fs::write(self.file(&id, "base.png")?, base).map_err(text)?;
        let meta = json!({ "id": id, "name": name, "createdAt": now, "width": size.0, "height": size.1, "text": "" });
        self.update(&id, Update { doc: Some(doc), result: Some(result), thumb: Some(thumb), meta: Some(meta) })?;
        Ok(id)
    }

    pub fn update(&self, id: &str, u: Update) -> Result<(), String> {
        if let Some(doc) = u.doc {
            fs::write(self.file(id, "doc.json")?, doc.to_string()).map_err(text)?;
        }
        if let Some(bytes) = u.result {
            fs::write(self.file(id, "result.png")?, bytes).map_err(text)?;
        }
        if let Some(bytes) = u.thumb {
            fs::write(self.file(id, "thumb.png")?, bytes).map_err(text)?;
        }
        if let Some(Value::Object(patch)) = u.meta {
            let mut meta = self.json(id, "meta.json").unwrap_or_else(|_| json!({}));
            if let Some(m) = meta.as_object_mut() {
                m.extend(patch);
            }
            fs::write(self.file(id, "meta.json")?, meta.to_string()).map_err(text)?;
        }
        Ok(())
    }

    pub fn read(&self, id: &str, name: &str) -> Result<Vec<u8>, String> {
        fs::read(self.file(id, name)?).map_err(text)
    }

    pub fn json(&self, id: &str, name: &str) -> Result<Value, String> {
        serde_json::from_slice(&self.read(id, name)?).map_err(text)
    }

    /// Mới nhất trước.
    fn ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = fs::read_dir(&self.dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| is_id(n))
            .collect();
        ids.sort_by(|a, b| b.cmp(a));
        ids
    }

    pub fn list(&self) -> Vec<Value> {
        self.ids().iter().filter_map(|id| self.json(id, "meta.json").ok()).collect()
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        let folder = self.file(id, "")?;
        if folder.exists() { fs::remove_dir_all(folder).map_err(text) } else { Ok(()) }
    }

    /// Xóa bớt ảnh cũ nhất, trừ những ảnh đang mở.
    pub fn prune(&self, limit: usize, keep: &HashSet<String>) {
        for id in self.ids().into_iter().skip(limit).filter(|id| !keep.contains(id)) {
            let _ = self.remove(&id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn them_sua_don() {
        let h = History::new(std::env::temp_dir().join(format!("ss-his-{}", std::process::id())));
        assert!(h.list().is_empty());
        let mut ids = vec![];
        for i in 0..3 {
            ids.push(h.add(&format!("n{i}"), (1, 1), b"x", &json!({ "i": i }), b"x", b"x").unwrap());
            std::thread::sleep(std::time::Duration::from_millis(3));
        }
        h.update(&ids[0], Update { meta: Some(json!({ "text": "xin chào" })), ..Default::default() }).unwrap();
        assert_eq!(h.json(&ids[0], "meta.json").unwrap()["name"], "n0");
        h.prune(1, &HashSet::from([ids[0].clone()]));
        let left: Vec<_> = h.list().iter().map(|m| m["id"].as_str().unwrap().to_string()).collect();
        assert_eq!(left, [ids[2].clone(), ids[0].clone()]);
        assert_eq!(h.json(&ids[2], "doc.json").unwrap()["i"], 2);
        assert!(h.file("../../etc", "x").is_err() && h.file("1234567890123-0000000g", "x").is_err());
        fs::remove_dir_all(&h.dir).unwrap();
    }
}
