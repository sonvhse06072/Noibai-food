# Quy tắc đặt tên migration

Thư mục `prisma/migrations/` có dạng `YYYYMMDDHHMMSS_ten_ngan_gon` (chữ thường, số, gạch dưới).

- Prisma chạy migration theo thứ tự tên. Migration mới **phải có tên lớn hơn** migration lớn nhất đã có trên `main`
  (hiện là `20261220090000_order_client_request_id`; mốc tối thiểu trong test là `20261219100000_dish_groups_tier_limits`).
- **Không đổi tên, không sửa, không xóa** migration đã chạy: cơ sở dữ liệu thật đã ghi tên đó.
- Trước khi tạo migration, xem tên lớn nhất bằng `ls prisma/migrations | tail -3` rồi chọn mốc thời gian lớn hơn.
  Hai nhánh cùng thêm migration thì nhánh merge sau phải đổi tên migration **của chính nó** (chưa lên main) cho lớn hơn.
- `tests/migrations-order.test.ts` kiểm quy tắc này; thêm migration vào `KNOWN_MIGRATIONS` trong test chỉ khi đã merge lên main.
