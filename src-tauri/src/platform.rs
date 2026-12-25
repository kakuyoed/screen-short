//! Những việc mỗi hệ điều hành làm một kiểu.

use tauri::WebviewWindow;

#[cfg(target_os = "macos")]
mod mac {
    use objc2::{msg_send, runtime::AnyObject};
    use tauri::WebviewWindow;

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn CGRequestScreenCaptureAccess() -> bool;
    }

    pub fn has_screen_permission() -> bool {
        // Lần đầu, lệnh xin quyền sẽ thêm app vào danh sách trong Cài đặt hệ thống
        unsafe { CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() }
    }

    pub fn cover_screen(win: &WebviewWindow) {
        let w = win.clone();
        let _ = win.run_on_main_thread(move || {
            let Ok(ns) = w.ns_window() else { return };
            let ns = ns as *mut AnyObject;
            // Mức của trình bảo vệ màn hình: nằm trên cả thanh menu và Dock
            const SCREEN_SAVER_LEVEL: isize = 1000;
            // Hiện ở mọi không gian, cả khi có app toàn màn hình
            const JOIN_ALL_SPACES_AND_FULL_SCREEN: usize = (1 << 0) | (1 << 8);
            unsafe {
                let _: () = msg_send![ns, setLevel: SCREEN_SAVER_LEVEL];
                let _: () = msg_send![ns, setCollectionBehavior: JOIN_ALL_SPACES_AND_FULL_SCREEN];
            }
        });
    }
}

#[cfg(target_os = "macos")]
pub use mac::{cover_screen, has_screen_permission};

#[cfg(not(target_os = "macos"))]
pub fn has_screen_permission() -> bool {
    true
}

#[cfg(not(target_os = "macos"))]
pub fn cover_screen(_: &WebviewWindow) {}
