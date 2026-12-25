# Screen Short

App chụp màn hình cho Windows và Mac: chụp, sửa ngay tại chỗ, lấy chữ trong ảnh. Mọi thứ chạy trên máy bạn, không gửi ảnh đi đâu.

## Cài đặt

1. Vào [tab Actions](https://github.com/kakuyoed/screen-short/actions/workflows/build.yml?query=branch%3Amain), mở lần chạy trên cùng. Bạn cần đăng nhập GitHub.
2. Kéo xuống mục **Artifacts**, tải `ScreenShort-Windows` hoặc `ScreenShort-Mac`, giải nén rồi mở file bên trong. Không thấy file cần tìm thì mở lần chạy cũ hơn.

**Đang dùng bản 1 (file cài hơn 100 MB)?** Gỡ bản cũ trong **Cài đặt > Ứng dụng** của Windows trước, vì hai bản giành nhau phím tắt. Cài đặt và lịch sử ảnh tự chuyển sang bản mới.

App chưa có chứng chỉ ký số nên máy sẽ cảnh báo ở lần mở đầu:

- **Windows:** bấm **More info**, rồi **Run anyway**.
- **Mac:** mở app một lần, rồi vào **Cài đặt hệ thống > Quyền riêng tư & Bảo mật**, bấm **Vẫn mở**. Sau đó bật quyền **Ghi màn hình** cho Screen Short và mở lại app.

App chạy ngầm ở khay hệ thống (cạnh đồng hồ).

## Phím tắt chụp

| Việc | Windows | Mac |
|---|---|---|
| Chụp vùng chọn | Ctrl + Shift + 1 | ⌥ ⇧ 1 |
| Chụp toàn màn hình | Ctrl + Shift + 2 | ⌥ ⇧ 2 |
| Chụp cửa sổ | Ctrl + Shift + 3 | ⌥ ⇧ 3 |
| Chụp lại vùng cũ | Ctrl + Shift + 4 | ⌥ ⇧ 4 |
| Chụp hẹn giờ | Ctrl + Shift + 5 | ⌥ ⇧ 5 |
| Lấy chữ trong ảnh | Ctrl + Shift + 6 | ⌥ ⇧ 6 |

Đổi được trong **Cài đặt**.

**Lấy chữ:** bấm phím tắt rồi quét qua chỗ có chữ, chữ được copy ngay. Màn hình vẫn giữ nguyên để quét tiếp chỗ khác, xong thì bấm Esc.

## Phím khi đang sửa

| Phím | Công cụ | Phím | Công cụ |
|---|---|---|---|
| V | Chọn, di chuyển | H | Highlight |
| A | Mũi tên | T | Chữ |
| R | Khung | N | Số bước |
| O | Hình tròn | B | Làm mờ, che |
| L | Đường thẳng | S | Đèn rọi |
| P | Bút vẽ | C | Cắt ảnh (trong cửa sổ sửa) |

- **Enter:** copy và đóng. **Ctrl + S:** lưu. **Ctrl + Shift + S:** chọn chỗ lưu. **Esc:** hủy.
- **Ctrl + E:** đọc chữ trong vùng chọn, chữ hiện ngay bên cạnh. **Ctrl + O:** mở cửa sổ sửa để cắt, đổi kích thước, thêm nền, bo góc, đổ bóng.
- **Ctrl + Z, Ctrl + Y:** hoàn tác, làm lại. **Delete:** xóa nét đang chọn.
- Giữ **Shift** khi vẽ để ra đường thẳng, khung vuông, hình tròn đều.
- Bấm đúp vào chữ để sửa lại.

Trên Mac, dùng ⌘ thay cho Ctrl.

## Cần biết

- Lịch sử giữ cả **ảnh gốc chưa che** để bạn sửa lại được. Ảnh copy và file xuất ra thì phần che đã mất hẳn. Với mật khẩu hay số thẻ, nên chọn kiểu **Che kín**.
- Có nhiều màn hình thì chụp được từng màn hình, chưa kéo một vùng chọn qua hai màn hình.

## Dành cho người phát triển

Cần [Node.js](https://nodejs.org) 22, [Rust](https://rustup.rs) và [các gói của Tauri](https://v2.tauri.app/start/prerequisites/).

```bash
npm install
npm run dev
```

| Lệnh | Việc |
|---|---|
| `npm test` | Kiểm thử phần vẽ và xuất file |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Kiểm thử phần chạy nền (chạy `npm run vendor` trước) |
| `npm run e2e` | Chạy app thật trên Windows và thao tác như người dùng, cần `playwright-core` và biến `APP_EXE` |
| `npm run build` | Đóng gói cho hệ điều hành đang dùng |

- `src-tauri/src`: chụp, phím tắt, khay hệ thống, lưu file, lịch sử (Rust, Tauri 2).
- `src/renderer/core`: trình chỉnh sửa dùng chung cho lớp phủ và cửa sổ sửa.
- `src/renderer/pages`: từng cửa sổ của app. Việc đọc chữ nằm ở `text.js`.
- `assets/tessdata`: bộ chữ Việt và Anh của Tesseract.
