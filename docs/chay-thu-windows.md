# Chạy thử Nội Bài Food trên Windows

Hướng dẫn chạy bản demo trên một máy Windows 10/11 bằng Docker Desktop. Ứng dụng chỉ mở trên chính máy này (`http://localhost:3000`).

## 1. Cài Docker Desktop (WSL2)

1. Bật ảo hóa (Virtualization / VT-x / SVM) trong BIOS nếu máy chưa bật. Xem mục "Lỗi hay gặp" bên dưới.
2. Tải và cài [Docker Desktop for Windows](https://www.docker.com/products/docker-desktop/). Khi cài, giữ tùy chọn dùng **WSL 2**.
3. Khởi động lại máy nếu được yêu cầu, rồi mở Docker Desktop và đợi đến khi báo **Running**.

## 2. Tải repo

Cách 1 (có Git): trong PowerShell chạy `git clone <địa chỉ repo> noibai-food` rồi `cd noibai-food`.

Cách 2: trên GitHub chọn **Code > Download ZIP**, giải nén, mở PowerShell trong thư mục vừa giải nén (thư mục có `docker-compose.yml`).

## 3. Tạo `.env`

```powershell
Copy-Item .env.example .env
```

Mở `.env` bằng Notepad và đặt mật khẩu demo do bạn tự chọn (đừng dùng mật khẩu thật của bạn ở nơi khác):

| Biến | Ý nghĩa |
| --- | --- |
| `POSTGRES_PASSWORD` | Mật khẩu cơ sở dữ liệu. Nếu đổi, sửa cùng giá trị trong `DATABASE_URL`. |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | Tài khoản quản trị. |
| `DEMO_SELLER_PASSWORD` | Mật khẩu chung của các tài khoản quán demo (ít nhất 8 ký tự). |
| `SESSION_SECRET` | Chuỗi bí mật phiên, ít nhất 32 ký tự. |

`.env` nằm ngoài git (đã có trong `.gitignore`): không commit, không gửi cho người khác.

> Mật khẩu postgres chỉ có hiệu lực khi volume dữ liệu được tạo lần đầu. Nếu đổi `POSTGRES_PASSWORD` sau khi đã chạy, ứng dụng sẽ không kết nối được; xóa volume bằng `docker compose down -v` (mất dữ liệu) rồi chạy lại. `lam-moi-du-lieu.ps1` **không** sửa được lỗi lệch mật khẩu này.

## 4. Chạy

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\chay.ps1
```

Hoặc nhấp phải `scripts\windows\chay.ps1` > **Run with PowerShell**. Script sẽ kiểm tra Docker và `.env`, chạy `docker compose up -d --build` (các service `postgres`, `migrate`, `app`), nạp dữ liệu demo nếu cơ sở dữ liệu còn trống, đợi `http://localhost:3000` sẵn sàng rồi mở trình duyệt. Lần đầu có thể mất vài phút.

Dừng ứng dụng: `docker compose down` (giữ dữ liệu).

> **Cảnh báo:** Không dùng `docker compose down -v` khi chỉ muốn dừng: lệnh này xóa toàn bộ dữ liệu và ảnh.

Ứng dụng chỉ lắng nghe trên chính máy này (127.0.0.1) theo thiết kế, nên điện thoại và máy khác trong mạng LAN không mở được; truy cập qua LAN sẽ làm ở một kế hoạch sau.

## 5. Đăng nhập demo

Mở `http://localhost:3000/dang-nhap`.

| Vai trò | Tên đăng nhập | Mật khẩu | Vào trang |
| --- | --- | --- | --- |
| Quản trị | giá trị `ADMIN_USERNAME` trong `.env` của bạn (mẫu: `admin`) | giá trị `ADMIN_PASSWORD` trong `.env` | `/admin` |
| Quán | `comnha`, `bunpho` hoặc `bepxanh` | giá trị `DEMO_SELLER_PASSWORD` trong `.env` | `/quan` |
| Khách | không cần đăng nhập | không có | `/` (xem quán, đặt món), `/tra-cuu` (tra cứu đơn) |

Mật khẩu là giá trị bạn tự đặt ở bước 3; tài liệu này không ghi mật khẩu.

**Khung giờ bữa của bộ demo:** bữa trưa 00:00–12:00 và bữa tối 12:00–23:59, nên có 1 phút trống 23:59–00:00. Khi nạp demo, hệ thống chỉ mở bữa đang diễn ra tại thời điểm nạp. Sang ngày khác, hoặc với bữa còn lại, tài khoản quán phải vào trang `/quan` và bấm nút "Nhận đơn trưa" hoặc "Nhận đơn tối" (nút mở bữa) trước. Nếu chưa, khách sẽ thấy "Quán chưa nhận đơn".

## 6. Làm mới dữ liệu

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\lam-moi-du-lieu.ps1
```

Script xóa **toàn bộ** dữ liệu (đơn hàng, món, tài khoản quán, ảnh đã tải lên) và nạp lại bộ demo (chạy `docker compose --profile seed run --rm --build seed --demo --reset`). Script hỏi xác nhận: gõ đúng `XOA` (viết hoa) để đồng ý, nhấn Enter để hủy.

## Lỗi hay gặp

**WSL2 lỗi hoặc chưa bật ảo hóa** (Docker báo "WSL 2 installation is incomplete", "Virtualization must be enabled"):
- Mở Task Manager > Performance > CPU, xem **Virtualization: Enabled**. Nếu *Disabled*, bật VT-x/SVM trong BIOS.
- Trong PowerShell chạy bằng quyền Administrator: `wsl --install` rồi `wsl --update`, sau đó khởi động lại máy.
- Bật tính năng Windows "Virtual Machine Platform" và "Windows Subsystem for Linux" nếu chưa có.

**Trùng cổng 3000 hoặc 5432** (`port is already allocated`, `address already in use`):
- Tìm chương trình đang dùng cổng: `netstat -ano | findstr :3000` (hoặc `:5432`) rồi tắt chương trình đó.
- Cổng 5432 thường bị PostgreSQL cài sẵn trên máy chiếm. Có thể đổi cổng cơ sở dữ liệu bằng cách thêm `POSTGRES_PORT=5433` vào `.env` (compose đọc biến này).
- Cổng 3000 của ứng dụng cố định trong `docker-compose.yml`; hãy tắt chương trình đang chiếm cổng đó.

**Docker chưa khởi động** (script báo "Docker Desktop chưa chạy" hoặc "Không tìm thấy Docker"): mở Docker Desktop, đợi báo **Running** rồi chạy lại script. Nếu báo không tìm thấy Docker, cài Docker Desktop và mở lại PowerShell.

**PowerShell chặn chạy script (ExecutionPolicy)** ("running scripts is disabled on this system"): chạy theo lệnh có `-ExecutionPolicy Bypass` như ở trên (chỉ áp dụng cho lần chạy đó). Nếu tệp tải về bị chặn, có thể chạy `Unblock-File scripts\windows\*.ps1`.

**Đăng nhập không giữ được (cookie Secure trên localhost)**: cookie phiên được đặt cờ `Secure`. Chrome, Edge và Firefox vẫn chấp nhận cookie này trên `http://localhost:3000`, nên hãy luôn truy cập bằng đúng địa chỉ `http://localhost:3000`. Không dùng địa chỉ IP máy hay tên máy khác, và Safari không chấp nhận cookie Secure qua http; trong các trường hợp đó đăng nhập sẽ quay lại trang đăng nhập. (Truy cập qua mạng LAN/HTTPS không thuộc hướng dẫn này.)

**Xem nhật ký khi ứng dụng không lên**: `docker compose logs app` (hoặc `docker compose logs`).
