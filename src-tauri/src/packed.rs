//! Gửi JSON kèm nhiều khối dữ liệu trong một lần: [độ dài JSON: u32][JSON][khối 1][khối 2]...
//! Độ dài từng khối nằm trong trường "sizes".

use serde_json::Value;
use tauri::ipc::{InvokeBody, Request, Response};

pub fn bytes(request: &Request) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(b) => Ok(b.clone()),
        // Khi hệ thống không gửi được dữ liệu thô, Tauri chuyển thành mảng số
        InvokeBody::Json(v) => serde_json::from_value(v.clone()).map_err(|_| "Dữ liệu gửi lên không hợp lệ".into()),
    }
}

pub fn unpack(data: &[u8]) -> Result<(Value, Vec<&[u8]>), String> {
    let bad = || "Gói dữ liệu bị hỏng".to_string();
    let len = u32::from_le_bytes(data.get(..4).ok_or_else(bad)?.try_into().map_err(|_| bad())?) as usize;
    let mut rest = &data[4..];
    let meta: Value = serde_json::from_slice(rest.get(..len).ok_or_else(bad)?).map_err(|_| bad())?;
    rest = &rest[len..];
    let mut blobs = vec![];
    for size in meta["sizes"].as_array().into_iter().flatten() {
        let size = size.as_u64().ok_or_else(bad)? as usize;
        blobs.push(rest.get(..size).ok_or_else(bad)?);
        rest = &rest[size..];
    }
    Ok((meta, blobs))
}

pub fn pack(mut meta: Value, blobs: &[&[u8]]) -> Vec<u8> {
    meta["sizes"] = blobs.iter().map(|b| b.len()).collect();
    let json = meta.to_string();
    let mut out = Vec::with_capacity(4 + json.len() + blobs.iter().map(|b| b.len()).sum::<usize>());
    out.extend((json.len() as u32).to_le_bytes());
    out.extend(json.as_bytes());
    blobs.iter().for_each(|b| out.extend(*b));
    out
}

pub fn respond(meta: Value, blobs: &[&[u8]]) -> Response {
    Response::new(pack(meta, blobs))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn dong_goi_roi_mo_lai() {
        let data = pack(json!({ "a": "đ" }), &[b"12", b"", b"345"]);
        let (meta, blobs) = unpack(&data).unwrap();
        assert_eq!(meta["a"], "đ");
        assert_eq!(blobs, [&b"12"[..], b"", b"345"]);
        assert!(unpack(&data[..data.len() - 1]).is_err());
        assert!(unpack(&[1, 0]).is_err() && unpack(&[255, 255, 255, 255, 1]).is_err());
    }
}
