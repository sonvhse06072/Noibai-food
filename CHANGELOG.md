# Nhật ký thay đổi

## 1.0.0

Bản đầu tiên dùng thật cho Nội Bài Food, gom kết quả của 10 plan.

### Plan 1 (#1): Nền móng, dữ liệu, quản trị
- App chạy bằng một lệnh `docker compose up`, có dữ liệu demo.
- Quản trị tạo quán và tài khoản quán, khóa/mở khóa, đặt lại mật khẩu; phân quyền theo vai trò.
- Quản lý điểm giao, khung giờ, nhóm món.

### Plan 2 (#26): Màn hình quán
- Quán thêm món có ảnh, tạo suất mẫu, báo hết/làm đầy, ẩn món.
- Mở/đóng nhận đơn theo khung giờ; mỗi quán chỉ thấy dữ liệu của mình.

### Plan 3 (#39): Khách đặt món và gộp đơn
- Khách xem quán, chọn món/suất, đặt đơn theo số điện thoại, không cần tài khoản.
- Đơn cùng người, cùng bữa được gộp thay vì tạo trùng.

### Plan 4 (#56): Xử lý đơn, chuông, tra cứu/sửa/hủy
- Quán thấy đơn hôm nay theo bữa, bấm đổi trạng thái; có chuông báo đơn mới theo thời gian thực.
- Khách tra cứu đơn hôm nay, sửa hoặc hủy khi còn được phép.

### Plan 5 (#69): Chạy thử trên Windows
- Hướng dẫn và script chạy thử trên Windows (PowerShell), tài liệu kiểm thử tay theo từng tiêu chí.

### Plan 6: Mức giá, danh mục, QR
- Mức giá suất do quản lý chung, quán chỉ tích chọn; món không còn giá riêng.
- Suất tự chọn tính theo mức giá, có ghi chú từng suất; danh mục món thay cho giao diện theo chủ đề.
- Trang QR của quán để khách quét vào đặt hàng, tải PNG hoặc in.

### Plan 7: Món lẻ và nhóm món
- Quán có hai kiểu bán: suất và món lẻ (có đơn giá); đơn ghi rõ dòng món lẻ.
- Nhóm món với giới hạn theo mức giá; app chặn đặt vượt giới hạn.

### Plan 8: Giao diện điện thoại
- Nút chính đồng màu, đủ độ tương phản; nút đủ lớn để bấm (≥ 44 px).
- Thanh giỏ dính đáy, ghi chú thu gọn, thẻ món gọn hơn; thanh điều hướng quản trị cuộn ngang; giá không bị tách dòng.

### Plan 9: Dữ liệu demo và kiểm thử
- Dữ liệu demo theo mô hình mới (mức giá, nhóm món, món lẻ) và kiểm thử tự động chạy trên dữ liệu này.
- Ổn định bộ kiểm thử E2E.

### Plan 10 (#146): Rà soát trước bản 1.0
- Chống mất/trùng đơn: gộp đơn có điều kiện, giới hạn 50 suất sau gộp, chống đặt trùng khi bấm hai lần.
- Trang lỗi tiếng Việt, tiêu đề trang thống nhất; lỗi cơ sở dữ liệu được báo thân thiện.
- Quán chỉ đánh dấu đã thấy các thông báo thật sự đã xem; trạng thái đơn cập nhật tức thì.
- SEO và cài đặt như app (PWA), ảnh tải lười; quy tắc đặt tên migration có test bảo vệ (`docs/migration.md`).
