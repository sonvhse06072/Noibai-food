# Triển khai Nội Bài Food trên máy chủ Linux có tên miền

Tài liệu này hướng dẫn chạy thật Nội Bài Food trên một máy chủ Linux (ví dụ VPS Ubuntu 24.04) có tên miền riêng. Ứng dụng và Postgres chạy bằng Docker Compose. Caddy cài trực tiếp trên máy chủ, làm reverse proxy và tự lo HTTPS.

Trong tài liệu dùng các giá trị ví dụ. Hãy thay bằng giá trị của bạn:

| Ví dụ | Ý nghĩa |
| --- | --- |
| `noibai.example.com` | tên miền thật của bạn |
| `/opt/noibai-food` | thư mục chứa repo trên máy chủ |
| `/var/backups/noibai` | thư mục chứa bản sao lưu |

Bố cục khi chạy:

```
Điện thoại khách/quán ──HTTPS 443──> Caddy (trên máy chủ) ──http 127.0.0.1:3000──> app (Docker) ──> postgres (Docker)
```

Tạo quán, tạo tài khoản quán và các việc hằng ngày: xem [van-hanh.md](van-hanh.md).

## 1. Chuẩn bị máy chủ và tên miền

1. Máy chủ Linux 64-bit, nên có ít nhất 2 GB RAM (bước build image cần nhiều bộ nhớ).
2. Đặt múi giờ Việt Nam, để giờ chạy cron sao lưu khớp giờ địa phương:
   ```bash
   sudo timedatectl set-timezone Asia/Ho_Chi_Minh
   ```
3. Tạo bản ghi DNS `A` (và `AAAA` nếu có IPv6) cho `noibai.example.com` trỏ về địa chỉ IP công khai của máy chủ. Kiểm tra: `dig +short noibai.example.com` phải ra đúng IP máy chủ.
4. Cài Docker Engine và plugin Compose theo hướng dẫn chính thức: <https://docs.docker.com/engine/install/>. Kiểm tra: `docker compose version`.
5. Cài Git và công cụ Postgres 16 cho script sao lưu (bản chính phải là 16, cùng bản với container `postgres`):
   ```bash
   sudo apt install git postgresql-client-16
   ```
   Nếu apt không có gói `postgresql-client-16`, thêm kho apt.postgresql.org theo <https://www.postgresql.org/download/linux/ubuntu/> rồi cài lại.

## 2. Mở cổng 80 và 443

Chỉ mở cổng 80 (Caddy cần để xin chứng chỉ và chuyển sang HTTPS), 443 (HTTPS) và cổng SSH. Ví dụ với `ufw`:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp   # HTTP/3, không bắt buộc
sudo ufw enable
```

Nếu nhà cung cấp VPS có tường lửa riêng (security group), mở cùng các cổng đó ở đó.

**Không mở cổng 3000 và 5432.** Compose mặc định chỉ gắn hai cổng này vào `127.0.0.1`. Docker tự thêm luật tường lửa cho cổng được publish và bỏ qua `ufw`, nên đừng đặt `APP_BIND=0.0.0.0` hay sửa `docker-compose.yml` để publish ra mọi địa chỉ. Người ngoài gọi thẳng cổng 3000 có thể tự đặt `X-Forwarded-For` để lách giới hạn lượt.

## 3. Lấy mã nguồn

```bash
sudo mkdir -p /opt/noibai-food
sudo chown "$USER" /opt/noibai-food
git clone <địa chỉ repo> /opt/noibai-food
cd /opt/noibai-food
git tag                 # xem các bản đã phát hành
git checkout v1.0.0     # bản muốn chạy; chưa có tag phát hành thì giữ nhánh main
```

Thư mục `/opt/noibai-food` làm tên project Compose là `noibai-food`, nên các volume có tên `noibai-food_postgres_data` và `noibai-food_uploads`. Clone vào thư mục khác thì tên volume đổi theo; xem bằng `docker volume ls`.

## 4. Tạo `.env` cho môi trường chạy thật

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Sửa các biến sau:

| Biến | Giá trị chạy thật |
| --- | --- |
| `POSTGRES_PASSWORD` | mật khẩu dài, ngẫu nhiên (ví dụ tạo bằng `openssl rand -hex 24`). |
| `DATABASE_URL` | cùng mật khẩu ở trên: `postgresql://noibai:<POSTGRES_PASSWORD>@localhost:5432/noibai_food?schema=public`. Ứng dụng trong Docker không dùng dòng này (compose tự đặt); script sao lưu trên máy chủ dùng nó. |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | tài khoản quản trị. Mật khẩu ít nhất 12 ký tự, không dùng giá trị mẫu (seed từ chối). |
| `APP_BASE_URL` | `https://noibai.example.com` (không có `/` ở cuối). Mã QR của quán trỏ về địa chỉ này. |
| `TRUSTED_PROXY_HOPS` | `1` (có đúng một Caddy đứng trước ứng dụng). |
| `DEMO_SELLER_PASSWORD` | chỉ dùng cho dữ liệu mẫu. Chạy thật không cần dữ liệu mẫu; nếu để nguyên giá trị mẫu, đừng chạy `seed --demo`. |

Để nguyên `APP_BIND` (đang bị chú thích), `UPLOAD_DIR`, `SESSION_COOKIE_NAME`, `SESSION_MAX_AGE`.

`POSTGRES_PASSWORD` chỉ có tác dụng khi volume dữ liệu được tạo lần đầu. Đặt đúng ngay từ đầu; đổi sau đó thì ứng dụng không kết nối được.

## 5. Chạy ứng dụng

```bash
cd /opt/noibai-food
docker compose up -d --build
docker compose ps
```

Service `migrate` tự chạy migration rồi thoát (`exited (0)`), sau đó `app` khởi động. Đợi `app` báo `healthy` rồi kiểm tra:

```bash
curl -fsS http://127.0.0.1:3000/api/health
# {"status":"ok"}
```

Tạo tài khoản quản trị đầu tiên (chỉ tạo admin, không tạo quán mẫu):

```bash
docker compose run --rm seed
```

Lệnh in `Đã tạo tài khoản ADMIN mới: <tên>`. Nếu báo mật khẩu mẫu hoặc quá ngắn, sửa `ADMIN_PASSWORD` trong `.env` rồi chạy lại.

**Chỉ chạy một tiến trình Node.** Chuông báo đơn mới (SSE ở `/api/quan/events`) chuyển sự kiện ngay trong bộ nhớ của tiến trình. Nếu chạy hai bản `app` trở lên (`docker compose up --scale app=2`, PM2 chế độ cluster, nhiều container sau một load balancer), đơn đặt ở tiến trình này sẽ không làm chuông kêu ở tiến trình kia. Giữ đúng một service `app` như trong `docker-compose.yml`.

Các container đặt `restart: unless-stopped`, nên tự chạy lại khi máy chủ khởi động lại (miễn là dịch vụ Docker bật cùng máy: `sudo systemctl enable docker`).

## 6. Cài Caddy làm reverse proxy HTTPS

1. Cài Caddy theo <https://caddyserver.com/docs/install> (Ubuntu/Debian dùng kho apt của Caddy). Gói apt tạo sẵn dịch vụ `caddy` chạy bằng systemd.
2. Chép cấu hình mẫu và sửa tên miền:
   ```bash
   sudo cp /opt/noibai-food/deploy/Caddyfile.example /etc/caddy/Caddyfile
   sudo nano /etc/caddy/Caddyfile      # thay noibai.example.com bằng tên miền thật
   sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
   sudo systemctl reload caddy
   ```
3. Caddy tự xin chứng chỉ Let's Encrypt cho tên miền (cần DNS đã trỏ đúng và cổng 80/443 đã mở), tự gia hạn và tự chuyển `http://` sang `https://`. Xem log nếu lỗi: `sudo journalctl -u caddy -n 100`.
4. Kiểm tra từ máy khác:
   ```bash
   curl -fsS https://noibai.example.com/api/health
   ```
   Mở `https://noibai.example.com/dang-nhap` và đăng nhập bằng tài khoản admin.

Những điểm cấu hình Caddy cần giữ (đã có trong [`deploy/Caddyfile.example`](../deploy/Caddyfile.example)):

- **Không gom bộ đệm cho `/api/quan/events`.** Đây là luồng SSE của chuông đơn mới. Mẫu đặt `flush_interval -1` cho đường dẫn này, để mỗi sự kiện tới trình duyệt của quán ngay. Nếu bạn đổi sang proxy khác (Nginx...), phải tắt buffer cho đường dẫn này (Nginx: `proxy_buffering off;`), nếu không chuông sẽ trễ hoặc không kêu.
- **HSTS** đặt ở Caddy (`Strict-Transport-Security`), ứng dụng không tự đặt.
- Caddy luôn ghi `X-Forwarded-For` bằng địa chỉ thật của người gọi, nên `TRUSTED_PROXY_HOPS=1` cho ứng dụng lấy đúng IP khách để giới hạn lượt. Nếu đặt thêm một lớp proxy/CDN tin cậy phía trước Caddy, tăng số này cho đúng số lớp.
- Caddy proxy tới `127.0.0.1:3000`, đúng cổng compose publish.

Không thêm Caddy vào `docker-compose.yml`: Caddy chạy riêng trên máy chủ.

## 7. Cookie đăng nhập luôn `Secure`

Cookie phiên đăng nhập luôn có cờ `Secure`, nên trình duyệt chỉ gửi nó qua HTTPS (ngoại lệ: Chrome, Edge, Firefox chấp nhận trên `http://localhost`). Hệ quả:

- Quán và admin phải đăng nhập qua `https://noibai.example.com`.
- Điện thoại trong mạng LAN mở `http://192.168.x.x:3000` sẽ **không đăng nhập được** (đăng nhập xong bị quay lại trang đăng nhập). Không có cách bật lại `http://` cho LAN; hãy dùng tên miền HTTPS.
- Riêng trên chính máy chạy ứng dụng, `http://localhost:3000` vẫn đăng nhập được (trừ Safari).
- Khách đặt món không cần đăng nhập, nhưng vẫn nên dùng tên miền HTTPS (mã QR in theo `APP_BASE_URL`).

## 8. Sao lưu hằng ngày bằng cron

Dùng `scripts/sao-luu.sh` (mô tả chi tiết ở README, mục "Sao lưu và khôi phục"). Script chạy trên máy chủ, kết nối Postgres qua `DATABASE_URL` trong `.env` (cổng `127.0.0.1:5432`) và nén thư mục ảnh.

Ảnh nằm trong volume Docker `noibai-food_uploads`, không nằm trong `./uploads` của repo. Vì vậy phải chỉ `UPLOAD_DIR` vào thư mục của volume, và chạy bằng `root` (chỉ root đọc được thư mục volume):

```bash
sudo docker volume inspect -f '{{ .Mountpoint }}' noibai-food_uploads
# thường là /var/lib/docker/volumes/noibai-food_uploads/_data
```

Chạy thử một lần bằng tay:

```bash
sudo -i
cd /opt/noibai-food
export UPLOAD_DIR="$(docker volume inspect -f '{{ .Mountpoint }}' noibai-food_uploads)"
export SAO_LUU_DIR=/var/backups/noibai
scripts/sao-luu.sh --giu 14
ls -l /var/backups/noibai
```

Kết quả là một cặp tệp `noibai-YYYYMMDD-HHMMSS.dump` và `noibai-YYYYMMDD-HHMMSS-anh.tar.gz`, cùng dòng `Đã sao lưu: N đơn, M ảnh.`

Đặt lịch chạy 2 giờ 30 sáng mỗi ngày, giữ 14 bản. Tạo tệp `/etc/cron.d/noibai-sao-luu` (sửa đường dẫn volume theo kết quả lệnh `docker volume inspect` ở trên):

```cron
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
30 2 * * * root cd /opt/noibai-food && UPLOAD_DIR=/var/lib/docker/volumes/noibai-food_uploads/_data SAO_LUU_DIR=/var/backups/noibai scripts/sao-luu.sh --giu 14 >> /var/log/noibai-sao-luu.log 2>&1
```

```bash
sudo chmod 644 /etc/cron.d/noibai-sao-luu
```

Sáng hôm sau, xem `/var/log/noibai-sao-luu.log` và `ls -l /var/backups/noibai` để chắc cron đã chạy.

Bản sao lưu chứa tên và số điện thoại khách: script đặt quyền `700` cho thư mục và `600` cho tệp. Nên chép định kỳ bản sao lưu sang một máy khác (máy chủ hỏng thì bản sao lưu nằm trên đó cũng mất), ví dụ bằng `rsync` qua SSH, và giữ nơi lưu đó riêng tư.

Khôi phục: xem [van-hanh.md](van-hanh.md), mục "Khôi phục".

## 9. Cập nhật bản mới

Luôn sao lưu ngay trước khi cập nhật, và ghi lại bản đang chạy để có đường quay lại.

```bash
sudo -i
cd /opt/noibai-food
export UPLOAD_DIR="$(docker volume inspect -f '{{ .Mountpoint }}' noibai-food_uploads)"
export SAO_LUU_DIR=/var/backups/noibai

git describe --tags --always          # ghi lại bản đang chạy, ví dụ v1.0.0
scripts/sao-luu.sh --giu 14           # ghi lại mốc in ra, ví dụ 20261216-213000

git fetch --tags
git checkout v1.0.1                   # bản mới
docker compose up -d --build
docker compose ps
curl -fsS https://noibai.example.com/api/health
```

`docker compose up -d --build` build lại image, chạy `migrate` (áp migration mới nếu có) rồi khởi động lại `app`. Trong lúc `app` khởi động lại (thường dưới một phút), trang báo lỗi 502; nên cập nhật ngoài giờ nhận đơn. Đọc `CHANGELOG.md` của bản mới trước khi cập nhật.

Sau khi cập nhật, dọn image cũ không dùng nữa nếu đĩa đầy: `docker image prune`.

## 10. Quay lại bản cũ

Xem bản mới có thêm migration không (thay `v1.0.0`, `v1.0.1` bằng bản cũ và bản mới):

```bash
git diff --stat v1.0.0 v1.0.1 -- prisma/migrations
```

**Không có migration mới** (lệnh không in gì): chỉ cần chạy lại mã cũ, dữ liệu giữ nguyên.

```bash
cd /opt/noibai-food
git checkout v1.0.0
docker compose up -d --build
```

**Có migration mới**: migration không tự quay ngược được, mã cũ có thể không chạy với cấu trúc dữ liệu mới. Phải khôi phục bản sao lưu tạo ngay trước khi cập nhật. Đơn và thay đổi phát sinh sau lúc đó sẽ mất (vẫn còn trong bản sao lưu ở bước 2 bên dưới nếu cần tra lại).

```bash
sudo -i
cd /opt/noibai-food
export UPLOAD_DIR="$(docker volume inspect -f '{{ .Mountpoint }}' noibai-food_uploads)"
export SAO_LUU_DIR=/var/backups/noibai

# 1. Dừng ứng dụng để không có đơn mới trong lúc khôi phục.
docker compose stop app
# 2. Sao lưu dữ liệu hiện tại (của bản mới), phòng khi cần tra lại.
scripts/sao-luu.sh --giu 14
# 3. Làm trống cơ sở dữ liệu, để bảng do migration mới tạo không còn sót lại.
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"'
# 4. Khôi phục bản tạo trước khi cập nhật (mốc đã ghi ở mục 9). Gõ KHOIPHUC khi được hỏi.
scripts/khoi-phuc.sh --khong-sao-luu-truoc 20261216-213000
chown -R 1001:1001 "$UPLOAD_DIR"
# 5. Chạy lại mã cũ.
git checkout v1.0.0
docker compose up -d --build
docker compose ps
```

Bước 3 xóa toàn bộ dữ liệu đang có; chỉ chạy sau khi bước 2 báo `Đã sao lưu`.

## 11. Kiểm tra nhanh sau khi triển khai

- [ ] `https://noibai.example.com` mở được, ổ khóa HTTPS hợp lệ; `http://noibai.example.com` tự chuyển sang `https://`.
- [ ] `https://noibai.example.com/api/health` trả `{"status":"ok"}`.
- [ ] Từ máy ngoài, `http://<IP máy chủ>:3000` **không** kết nối được.
- [ ] Đăng nhập admin được trên điện thoại qua tên miền.
- [ ] Mở trang Đơn của quán trên một điện thoại, đặt thử một đơn từ điện thoại khác: chuông kêu ngay (không trễ).
- [ ] Mã QR của quán (`/quan/qr`) trỏ về `https://noibai.example.com/...`.
- [ ] Sáng hôm sau có bản sao lưu mới trong `/var/backups/noibai`.

## Lỗi hay gặp

- **Caddy không lấy được chứng chỉ**: DNS chưa trỏ đúng IP, hoặc cổng 80/443 bị chặn (cả tường lửa của nhà cung cấp VPS). Xem `sudo journalctl -u caddy -n 100`.
- **502 Bad Gateway**: `app` chưa chạy hoặc đang khởi động. Xem `docker compose ps` và `docker compose logs --tail 100 app`.
- **Đăng nhập xong bị quay lại trang đăng nhập**: đang mở bằng `http://` hoặc địa chỉ IP. Dùng `https://` và tên miền (mục 7).
- **Chuông đơn mới trễ hoặc không kêu**: proxy đang gom bộ đệm cho `/api/quan/events` (kiểm tra `flush_interval -1`), hoặc đang chạy nhiều hơn một tiến trình `app` (mục 5).
- **Log báo `TRUSTED_PROXY_HOPS=0` khi chạy production**: chưa đặt `TRUSTED_PROXY_HOPS=1` trong `.env`. Sửa rồi chạy `docker compose up -d`.
- **Sao lưu báo `pg_dump không cùng bản với server`**: cài `postgresql-client-16` (mục 1).
- **Sao lưu báo không có thư mục ảnh**: chưa đặt `UPLOAD_DIR` trỏ vào volume, hoặc không chạy bằng `root` (mục 8).
