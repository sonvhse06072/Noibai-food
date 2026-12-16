# Nhật ký thay đổi

## 1.0.0-rc.1

Bản ứng viên (release candidate) của Nội Bài Food. Bản `1.0.0` sẽ ra khi xong plan 10 (bảo mật, #147).

### Plan 1 (#1): Nền móng, dữ liệu, quản trị
- App chạy bằng một lệnh `docker compose up`, có dữ liệu demo.
- Quản trị tạo quán và tài khoản quán, khóa/mở khóa, đặt lại mật khẩu; phân quyền theo vai trò.
- Quản lý điểm giao, khung giờ, nhóm món.

### Plan 2 (#26): Màn hình quán: món, suất, mở/đóng bữa
- Quán thêm món có ảnh, tạo suất mẫu, báo hết/làm đầy, ẩn món.
- Mở/đóng nhận đơn theo khung giờ; mỗi quán chỉ thấy dữ liệu của mình.

### Plan 3 (#39): Khách đặt món và gộp đơn theo số điện thoại
- Khách xem quán, chọn món/suất và đặt đơn theo số điện thoại, không cần tài khoản.
- Đơn cùng số điện thoại được gộp thay vì tạo trùng.

### Plan 4 (#56): Xử lý đơn, chuông, tra cứu/sửa/hủy theo số
- Quán thấy đơn hôm nay theo bữa, bấm đổi trạng thái; có chuông báo đơn mới.
- Khách tra cứu đơn theo số điện thoại, sửa hoặc hủy khi còn được phép.

### Plan 5 (#69): Chạy thử trên máy Windows
- Hướng dẫn và script chạy thử trên Windows, tài liệu kiểm thử tay theo từng tiêu chí.

### Plan 6 (#78): Trang quán theo suất
- Trang quán dạng card; khách tự chọn suất bằng checkbox, có ghi chú.
- QR của quán; loại món.

### Plan 7 (#107): Kiểu bán theo quán
- Món lẻ có đơn giá.
- Quản trị cấp quyền bán suất/combo cho từng quán.
- Giới hạn món theo mức giá.

### Plan 8 (#134): Rà soát và tối ưu UI/UX ở khổ điện thoại
- Chỉnh giao diện cho màn hình điện thoại.

### Plan 9 (#146): Hoàn thiện bản 1.0 (bản này)
- Sửa lỗi đơn hàng: gộp đơn có điều kiện, tối đa 50 suất, chống đặt trùng, sửa đơn khi suất/mức giá đổi, giá ở màn xác nhận lấy từ server.
- Trang lỗi tiếng Việt và tiêu đề trang.
- Thông báo "mới" và đồng bộ trạng thái nhiều máy.
- PWA, Open Graph, robots, ảnh lazy.
- Health check, giới hạn log, ghim Node.
- Sao lưu và khôi phục; tạo admin đầu tiên trong Docker.
- Tài liệu triển khai và vận hành; quy tắc tên migration.
