# Screen Short

App chụp màn hình cho Windows và Mac: chụp, sửa ngay tại chỗ, lấy chữ trong ảnh. Mọi thứ chạy trên máy bạn, không gửi ảnh đi đâu.

## Cài đặt

1. Vào tab **Actions** của repo, mở lần chạy **Tạo bản cài** mới nhất có dấu xanh. Bạn cần đăng nhập GitHub.
2. Ở mục **Artifacts**, tải `ScreenShort-Windows` hoặc `ScreenShort-Mac`, giải nén rồi mở file bên trong. Mac chip Apple dùng bản `arm64`, Mac chip Intel dùng bản `x64`.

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
- **Ctrl + E:** lấy chữ. **Ctrl + O:** mở cửa sổ sửa để cắt, đổi kích thước, thêm nền, bo góc, đổ bóng.
- **Ctrl + Z, Ctrl + Y:** hoàn tác, làm lại. **Delete:** xóa nét đang chọn.
- Giữ **Shift** khi vẽ để ra đường thẳng, khung vuông, hình tròn đều.
- Bấm đúp vào chữ để sửa lại.

Trên Mac, dùng ⌘ thay cho Ctrl.

## Cần biết

- Lịch sử giữ cả **ảnh gốc chưa che** để bạn sửa lại được. Ảnh copy và file xuất ra thì phần che đã mất hẳn. Với mật khẩu hay số thẻ, nên chọn kiểu **Che kín**.
- Có nhiều màn hình thì chụp được từng màn hình, chưa kéo một vùng chọn qua hai màn hình.

## Dành cho người phát triển

```bash
npm install
npm start
```

| Lệnh | Việc |
|---|---|
| `npm test` | Kiểm thử phần lõi |
| `npm run e2e` | Chạy app thật và thao tác như người dùng, cần `playwright` |
| `npm run dist` | Đóng gói cho hệ điều hành đang dùng |

- `src/main`: chụp, phím tắt, khay hệ thống, lưu file, lịch sử, đọc chữ.
- `src/renderer/core`: trình chỉnh sửa dùng chung cho lớp phủ và cửa sổ sửa.
- `src/renderer/pages`: từng cửa sổ của app.
- `assets/tessdata`: bộ chữ Việt và Anh của Tesseract.
