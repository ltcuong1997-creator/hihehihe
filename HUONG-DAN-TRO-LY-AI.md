# Bật trợ lý AI trong app (trang Nhập chi phí)

Trợ lý này nằm trong app Hí Hế, không liên quan bot Zalo và không cần cài bot Zalo.

Cần có: Node.js 22, dự án Firebase ở gói Blaze, và máy đã chạy `npm install -g firebase-tools` rồi `firebase login`.

Chạy trong PowerShell, ở folder `hihehihe`:

1. Lấy code mới:
   ```powershell
   git pull
   ```
2. Cài thư viện (chỉ lần đầu):
   ```powershell
   npm install --prefix tro-ly
   ```
3. Lưu khoá API tạo ở console.anthropic.com. Thay `KHOA_API` bằng khoá thật, đừng dán khoá vào app, chat hay file trong repo:
   ```powershell
   "KHOA_API" | firebase functions:secrets:set ANTHROPIC_API_KEY --data-file -
   ```
4. Đẩy máy chủ của trợ lý:
   ```powershell
   firebase deploy --only functions:tro-ly
   ```
5. Mở lại trang Nhập chi phí. Thấy dòng **Trợ lý AI đang bật** là xong.

## Ai được dùng, tốn bao nhiêu

ADMIN bấm **Cài đặt** ngay trong trang Nhập chi phí để chọn người được dùng, model và trần tiền mỗi tháng. Mặc định chỉ Giám đốc vận hành và Quản trị dùng được AI, trần 20 USD/tháng. Người khác vào trang vẫn ghi chi và đọc hoá đơn trên máy, không tốn tiền AI.

## Dữ liệu gửi đi

Ảnh hoá đơn, câu hỏi và số liệu cần để trả lời được gửi tới Anthropic. Khoản lương, thưởng chỉ gửi số tiền, không gửi nội dung ghi trong sổ. Model Opus 5.6 yêu cầu Anthropic lưu dữ liệu 30 ngày.
