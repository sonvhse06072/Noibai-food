# Vận hành Nội Bài Food

Các việc thường làm sau khi ứng dụng đã chạy trên máy chủ. Cách cài đặt, HTTPS, cập nhật bản mới: xem [trien-khai.md](trien-khai.md).

Trong tài liệu, `noibai.example.com` là tên miền ví dụ, `/opt/noibai-food` là thư mục repo trên máy chủ. Thay bằng giá trị của bạn. Mọi trang quản trị và trang quán phải mở bằng `https://` (cookie đăng nhập chỉ đi qua HTTPS).

## 1. Tạo tài khoản quản trị (admin)

Đặt `ADMIN_USERNAME` và `ADMIN_PASSWORD` trong `.env` (mật khẩu ít nhất 12 ký tự, không dùng giá trị mẫu), rồi chạy trên máy chủ:

```bash
cd /opt/noibai-food
docker compose run --rm seed
```

Lệnh chỉ tạo tài khoản admin, không tạo quán mẫu. Chạy lại lệnh này không tạo trùng: nếu tài khoản đã có, lệnh đặt lại mật khẩu theo `.env` (xem mục 7).

Không chạy `docker compose run --rm seed --demo` trên máy chạy thật: lệnh đó thêm quán, món và tài khoản mẫu. Tuyệt đối không chạy `seed --demo --reset`: lệnh đó xóa toàn bộ dữ liệu và ảnh.

Đăng nhập tại `https://noibai.example.com/dang-nhap`, sau đó vào `/admin`.

## 2. Chuẩn bị chung (làm một lần)

Trong trang quản trị:

- **Khung giờ** (`/admin/khung-gio`): giờ bắt đầu và kết thúc của bữa trưa, bữa tối. Quán chỉ mở được bữa trong khung giờ này, và bữa tự ngừng nhận đơn khi hết khung giờ.
- **Điểm giao** (`/admin/diem-giao`): nơi khách chọn để nhận đơn.
- **Mức giá** (`/admin/muc-gia`): các mức giá dùng chung (nếu dùng).

## 3. Tạo quán

1. Vào **Quán** (`/admin/quan`) > **Thêm quán** (`/admin/quan/them`).
2. Điền: tên quán; **Đường dẫn (slug)** (bỏ trống thì tự tạo từ tên); **Mô tả ngắn**; **Ảnh quán (URL)** (tùy chọn); loại món; **Kiểu bán** (*Món lẻ* hoặc *Suất/combo*); **Số điện thoại**; **Địa chỉ**.
3. Lưu. Quán mới ở trạng thái *Đang hoạt động*. Khách chưa đặt được cho tới khi quán có món và mở bữa.

Sửa thông tin quán: nút sửa trong danh sách quán (`/admin/quan/<id>/sua`), ở đó cũng quản lý nhóm món của quán.

## 4. Tạo tài khoản quán

1. Vào **Tài khoản quán** (`/admin/tai-khoan`) > nút thêm tài khoản (`/admin/tai-khoan/them`).
2. Chọn quán, điền tên hiển thị, tên đăng nhập (chữ thường không dấu, số, `.`, `_`, `-`; 3–50 ký tự), mật khẩu (ít nhất 8 ký tự) và nhập lại mật khẩu.
3. Lưu, rồi gửi tên đăng nhập và mật khẩu cho chủ quán qua kênh riêng (gặp trực tiếp, tin nhắn riêng). Đừng gửi trong nhóm chat chung.

Chủ quán đăng nhập tại `https://noibai.example.com/dang-nhap` trên điện thoại, vào khu vực quán `/quan`:

- **Món**: thêm món, ảnh, suất, báo hết món.
- **Đơn**: đơn hôm nay, chuông báo đơn mới. Để trang này mở trong lúc bán để nghe chuông.
- **QR quán**: in mã QR dán ở quán; mã trỏ tới `APP_BASE_URL/quan/<mã quán>`.

Gợi ý chủ quán thêm trang vào màn hình chính điện thoại để mở nhanh.

## 5. Mở bữa (quán bắt đầu nhận đơn)

Mỗi bữa (trưa, tối) mỗi ngày phải được quán mở thì khách mới đặt được.

1. Trong khung giờ của bữa, chủ quán vào `/quan`. Đầu trang có nút **Nhận đơn trưa** (hoặc **Nhận đơn tối**).
2. Bấm nút. Nút đổi thành **Đóng đơn trưa**/**Đóng đơn tối**: quán đang nhận đơn, khách thấy quán và đặt được.
3. Khi đủ đơn hoặc hết hàng, bấm **Đóng đơn ...** để ngừng nhận đơn. Còn trong khung giờ thì bấm **Nhận đơn ...** để mở lại được.

Ngoài mọi khung giờ thì nút không hiện. Bấm sai giờ sẽ báo "Hiện không trong khung giờ nhận đơn của bữa này." Quán bị khóa thì không mở được bữa.

Nếu khách báo "Quán chưa nhận đơn": kiểm tra quán đã bấm **Nhận đơn ...** cho bữa hiện tại chưa, và giờ hiện tại có nằm trong khung giờ ở `/admin/khung-gio` không.

## 6. Khi quán quên đóng bữa

**Không cần làm gì nếu chỉ là quên bấm Đóng đơn.** Khi mở bữa, hệ thống ghi giờ đóng dự kiến bằng giờ kết thúc khung giờ của bữa đó. Hết khung giờ thì bữa tự ngừng nhận đơn: khách không đặt thêm được, không sửa đơn được, và quán không còn hiện là đang nhận đơn. Bữa sau quán vẫn phải bấm **Nhận đơn ...** như thường; bữa trước không tự mở sang bữa sau hay sang ngày hôm sau.

**Cần dừng nhận đơn ngay mà quán không bấm được** (chủ quán không liên lạc được, quán nghỉ đột xuất):

1. Admin vào **Quán** (`/admin/quan`), bấm **Tạm khóa** ở quán đó.
2. Ngay lập tức: khách không thấy quán và không đặt được; tài khoản quán bị đăng xuất, chuông của quán ngắt.
3. Khi quán quay lại, bấm **Mở khóa**. Chủ quán đăng nhập lại rồi tự bấm **Nhận đơn ...** cho bữa hiện tại.

Đơn đã nhận trước lúc đóng vẫn nằm trong trang **Đơn** của quán trong ngày đó; quán xử lý tiếp như bình thường (trang chỉ hiện đơn của hôm nay).

## 7. Đổi mật khẩu

**Tài khoản quán**: quán không tự đổi mật khẩu được; admin đặt lại.

1. Vào **Tài khoản quán** (`/admin/tai-khoan`), bấm **Đặt lại mật khẩu** ở tài khoản cần đổi.
2. Nhập mật khẩu mới (ít nhất 8 ký tự) hai lần, lưu.
3. Mọi phiên đăng nhập cũ của tài khoản đó bị đăng xuất. Gửi mật khẩu mới cho chủ quán qua kênh riêng.

Nghi lộ mật khẩu quán mà chưa kịp đổi: bấm **Khóa tài khoản** trên cùng trang (đăng xuất ngay, không đăng nhập lại được), sau đó đặt lại mật khẩu rồi **Mở khóa**.

**Tài khoản admin**: đổi trong `.env` rồi chạy lại seed.

```bash
cd /opt/noibai-food
nano .env                      # sửa ADMIN_PASSWORD, giữ nguyên ADMIN_USERNAME
docker compose run --rm seed
```

Lệnh in `Đã đặt lại mật khẩu cho tài khoản ADMIN: <tên> (và đã xóa các phiên đăng nhập cũ)`. Giữ nguyên `ADMIN_USERNAME`: đổi tên thì lệnh tạo thêm một admin mới, admin cũ vẫn còn.

**Mật khẩu cơ sở dữ liệu** (`POSTGRES_PASSWORD`): không đổi sau khi đã chạy. Volume dữ liệu giữ mật khẩu cũ, đổi trong `.env` sẽ làm ứng dụng không kết nối được.

## 8. Sao lưu

Sao lưu hằng ngày chạy tự động bằng cron (cài theo [trien-khai.md, mục 8](trien-khai.md#8-sao-lưu-hằng-ngày-bằng-cron)). Mỗi bản là một cặp tệp trong `/var/backups/noibai`: `noibai-YYYYMMDD-HHMMSS.dump` (cơ sở dữ liệu) và `noibai-YYYYMMDD-HHMMSS-anh.tar.gz` (ảnh).

Kiểm tra định kỳ (ví dụ mỗi tuần):

```bash
sudo ls -l /var/backups/noibai
sudo tail -n 20 /var/log/noibai-sao-luu.log
```

Phải có bản mới mỗi ngày và log có dòng `Đã sao lưu: N đơn, M ảnh.`

Sao lưu bằng tay (trước khi cập nhật, trước khi sửa dữ liệu lớn):

```bash
sudo -i
cd /opt/noibai-food
export UPLOAD_DIR="$(docker volume inspect -f '{{ .Mountpoint }}' noibai-food_uploads)"
export SAO_LUU_DIR=/var/backups/noibai
scripts/sao-luu.sh --giu 14
```

Bản sao lưu chứa tên và số điện thoại khách. Không gửi, không để ở nơi công khai. Chép bản sao lưu sang máy khác thì giữ nơi đó riêng tư.

## 9. Khôi phục

Khôi phục **ghi đè toàn bộ** dữ liệu và ảnh hiện có bằng bản sao lưu. Đơn đặt sau lúc tạo bản sao lưu sẽ mất. Script tự sao lưu dữ liệu hiện tại trước khi ghi đè và in tên bản đó, để quay lại được nếu chọn nhầm.

```bash
sudo -i
cd /opt/noibai-food
export UPLOAD_DIR="$(docker volume inspect -f '{{ .Mountpoint }}' noibai-food_uploads)"
export SAO_LUU_DIR=/var/backups/noibai

ls "$SAO_LUU_DIR"                        # chọn mốc cần khôi phục
docker compose stop app                  # dừng nhận đơn trong lúc khôi phục
scripts/khoi-phuc.sh 20261216-023000     # bỏ mốc = bản mới nhất; gõ KHOIPHUC để đồng ý
chown -R 1001:1001 "$UPLOAD_DIR"         # trả quyền thư mục ảnh cho ứng dụng
docker compose start app
docker compose ps                        # đợi app báo healthy
```

Script báo `Đã khôi phục: N đơn, M ảnh.` khi xong. Nếu `pg_restore` lỗi, cơ sở dữ liệu giữ nguyên như trước khi khôi phục.

Sau khi khôi phục: đăng nhập admin, xem danh sách quán và đơn hôm nay để chắc dữ liệu đúng. Phiên đăng nhập trong bản sao lưu cũ có thể không còn khớp; ai bị đăng xuất thì đăng nhập lại.

Quay lại bản cũ của ứng dụng (khác với khôi phục dữ liệu): xem [trien-khai.md, mục 10](trien-khai.md#10-quay-lại-bản-cũ).

## 10. Xem tình trạng và nhật ký

```bash
cd /opt/noibai-food
docker compose ps                         # app phải là healthy
curl -fsS https://noibai.example.com/api/health
docker compose logs --tail 100 app
sudo journalctl -u caddy -n 100           # log của Caddy
```
