# Bật Trợ lý Hí Hế (trợ lý AI trong app)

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
5. Mở lại trang Trợ lý Hí Hế. Thấy dòng **Trợ lý AI đang bật** là xong.

## Ai được dùng, tốn bao nhiêu

ADMIN bấm **Cài đặt** ngay trong trang Trợ lý Hí Hế để chọn người được dùng, model và trần tiền mỗi tháng. Mặc định chỉ Giám đốc vận hành và Quản trị dùng được AI, trần 20 USD/tháng. Người khác vào trang vẫn ghi chi, đọc hoá đơn và đối soát sao kê trên máy, không tốn tiền AI.

## Đối soát sao kê

Thả file sao kê (PDF Techcombank, Excel, CSV) vào khung chat rồi bấm **Nạp và tự đối soát**. Phần này chạy trên máy, không cần AI. Tiền vào được khớp với hoá đơn, giống trang Đối soát. Tiền ra được so với sổ chi, khoản nào chưa ghi thì hiện ra để ghi.

## Trợ lý tra được gì

Hầu hết sổ sách trong app: hoá đơn từng giờ, món bán, chi phí, mua hàng, công nợ, tồn kho, huỷ hàng, công thức và giá vốn, chấm công, lịch làm, sự cố, đề xuất, thông báo. Trợ lý chỉ xem được trang nào người hỏi có quyền xem.

## Trợ lý làm giúp được gì

Bảo một câu ("duyệt hết đơn chờ", "xếp Bảo vào ca tối mai", "sữa đặc lên 35 nghìn một lon") thì trợ lý soạn sẵn, app hiện thẻ ghi rõ sẽ làm gì, **bấm mới chạy**. Nhiều việc gom vào một thẻ, bỏ được từng dòng.

| Việc | Hoàn tác ngay trên thẻ |
|---|---|
| Đăng thông báo nội bộ | Có (gỡ thông báo, tin đã đẩy về máy thì không rút lại được) |
| Đặt mục tiêu doanh thu tháng | Có |
| Duyệt, từ chối đề nghị, đề xuất mua hàng, đơn sửa công và làm thêm | Không |
| Lập đề xuất mua hàng | Có |
| Xếp người vào ca, bỏ khỏi ca | Có |
| Báo sự cố, chuyển bước sự cố | Không |
| Đổi giá nguyên liệu, sửa định lượng công thức | Có |
| Sửa, xoá khoản chi | Có |

Quyền giống hệt trang gốc: ai không duyệt được ở trang đó thì ở đây cũng không. Nút Hoàn tác mất khi tải lại app. Chưa cho trợ lý làm: xác nhận đã trả tiền (cần mã 4 số), lương, tài khoản nhân viên, cài đặt, xoá hẳn bản ghi.

Nếu đầu khung chat ghi "AI đang chạy bản cũ" thì cần `git pull` rồi `firebase deploy --only functions:tro-ly`.

## Dữ liệu gửi đi

Khi được hỏi, kết quả tra sổ (gồm tên nhân viên trong lịch làm, chấm công, đề xuất) được gửi cho Claude để trả lời. Lương từng người, số điện thoại, địa chỉ, số tài khoản và mật khẩu không gửi.


Nội dung từng giao dịch trên sao kê không gửi cho AI, AI chỉ nhận số lượng và tổng tiền. Khoản tiền ra đã lưu vào sổ chi thì được tra như mọi khoản chi khác.

Ảnh hoá đơn, câu hỏi và số liệu cần để trả lời được gửi tới Anthropic. Khoản lương, thưởng chỉ gửi số tiền, không gửi nội dung ghi trong sổ. Model Opus 5.6 yêu cầu Anthropic lưu dữ liệu 30 ngày.

## Trang Social: AI viết bài và nhắc đăng Facebook

App không tự đăng. Tới giờ app nhắc, bấm **Đăng** thì bài được chép sẵn, điện thoại mở bảng chia sẻ kèm hình để chọn Facebook, qua đó dán bài vào.

- **Kho ảnh** cất mockup, thiết kế, poster, hình món theo nhóm để soạn bài chọn lại. Hình nặng được thu nhỏ còn dưới 1 MB, cạnh dài tối đa 2048 điểm ảnh, đủ để đăng Facebook. File thiết kế gốc và file để in vẫn phải giữ riêng ngoài app.
- **AI viết bài** dùng chung máy chủ, khoá API và trần tiền với Trợ lý Hí Hế. Chạy lại bước 4 ở trên là có. Hình, lời dặn và tên, giá món trong thực đơn được gửi tới Anthropic.
- **Nhắc khi app đang mở**: có sẵn, không cần cài gì.
- **Nhắc khi app đang đóng**: cần bật một lần.
  1. Vào Firebase Console, mục Project settings, Cloud Messaging, Web Push certificates, bấm tạo khoá rồi chép khoá công khai.
  2. Trong app, ADMIN vào Cấu hình, Thông báo đẩy, dán khoá vào ô VAPID và bật lên. Trang Social không cần phần Apps Script.
  3. Trên từng điện thoại, vào Social, Cài đặt, bấm **Bật thông báo**. iPhone phải thêm app vào màn hình chính trước.
- Chưa bật thông báo đẩy thì sau khi hẹn giờ, bấm **Thêm vào lịch điện thoại** để máy tự báo.

Mặc định chỉ Giám đốc vận hành và Quản trị thấy trang này. Cho người khác vào thì ADMIN mở quyền trang trong Cấu hình, vai trò.
