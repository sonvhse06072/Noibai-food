# Nội Bài Food

Ứng dụng web cho **Nội Bài Food**, xây dựng trên khung **Next.js (App Router) + TypeScript + Tailwind CSS**, kiểm thử bằng **Vitest** và **Playwright**.

## Yêu cầu môi trường

- Node.js 22 (bản ghi trong `.nvmrc`; `package.json` khai báo `engines`) và npm, nếu chạy local trực tiếp. Image Docker dùng `node:22.24-alpine`.
- Docker và Docker Compose (nếu chạy bằng container).

## Chạy local

1. Sao chép biến môi trường mẫu (không commit file `.env`):
   ```bash
   cp .env.example .env
   ```
2. Cài đặt dependencies:
   ```bash
   npm ci
   ```
   *(Nếu lần đầu chưa có `package-lock.json`, dùng `npm install`.)*
3. Áp dụng migration cơ sở dữ liệu (yêu cầu PostgreSQL đang chạy khớp `DATABASE_URL` trong `.env`):
   ```bash
   npm run db:migrate
   ```
   *(Chạy `npx prisma migrate deploy` để áp dụng các migration trong `prisma/migrations/`.)*
4. Khởi tạo tài khoản quản trị (`ADMIN`) từ biến môi trường `ADMIN_USERNAME` và `ADMIN_PASSWORD` trong `.env` (bắt buộc phải khai báo, không có giá trị mặc định trong code):
   ```bash
   npx prisma db seed
   ```
   Nếu muốn thêm dữ liệu mẫu (quán, điểm giao, khung giờ), chạy kèm cờ `--demo`:
   ```bash
   npx prisma db seed -- --demo
   ```
   *(Có thể chạy lại nhiều lần mà không tạo trùng dữ liệu; chạy lại seed sẽ đặt lại mật khẩu admin theo `.env`.)*
5. Khởi chạy server phát triển:
   ```bash
   npm run dev
   ```
   Mở `http://localhost:3000`.

## Chạy bằng Docker Compose

1. Sao chép biến môi trường mẫu (không commit file `.env`):
   ```bash
   cp .env.example .env
   ```
2. Build và khởi động `app` cùng `postgres` (dữ liệu Postgres lưu tại volume `postgres_data`):
   ```bash
   docker compose up --build
   ```
   Service `migrate` sẽ tự động chạy `npx prisma migrate deploy` sau khi `postgres` sẵn sàng rồi mới khởi động `app`. Tài khoản quản trị (`ADMIN`) không tự seed; tạo admin đầu tiên bằng `docker compose run --rm seed` (chỉ có tài khoản admin, không có quán mẫu). Muốn thêm dữ liệu mẫu, ghi rõ `docker compose run --rm seed --demo`. `POSTGRES_PASSWORD` là bắt buộc (compose báo lỗi nếu thiếu). Seed từ chối mật khẩu mẫu hoặc ngắn hơn 12 ký tự khi chạy thật (`NODE_ENV=production`, `TRUSTED_PROXY_HOPS` ≥ 1, hoặc `APP_BASE_URL` không phải localhost/127.0.0.1); trên localhost chỉ cảnh báo.
   Ứng dụng khởi động tại cổng `3000`: mở `http://localhost:3000`.
   Service `app` có `healthcheck` gọi `GET /api/health` (công khai, không cần đăng nhập): trả `200 {"status":"ok"}` khi cơ sở dữ liệu trả lời `SELECT 1`, `503 {"status":"unavailable"}` khi không. Xem bằng `docker compose ps`. Log của `app` và `postgres` xoay vòng tối đa 3 file × 10 MB.
3. Dừng các container khi không dùng nữa:
   ```bash
   docker compose down
   ```

### Biến môi trường proxy (`TRUSTED_PROXY_HOPS`)

- `TRUSTED_PROXY_HOPS`: số lớp reverse proxy tin cậy đứng trước ứng dụng (mặc định `0`).
  - `0` (mặc định khi chạy trực tiếp/local): bỏ qua hoàn toàn `X-Forwarded-For` và `X-Real-IP`, dùng một khóa cố định (`direct`) cho giới hạn lượt theo IP để tránh bị giả mạo header.
  - `1` (môi trường production đứng sau 1 reverse proxy như Nginx/Caddy): lấy phần tử ở vị trí thứ `1` tính từ bên phải của `X-Forwarded-For` (địa chỉ mà proxy tin cậy cuối cùng nhận được). Nếu đi qua `N` proxy tin cậy, đặt `TRUSTED_PROXY_HOPS=N`.

#### Cổng 3000 và HSTS

- Khi `TRUSTED_PROXY_HOPS ≥ 1`, **không mở cổng 3000 ra ngoài** (không đặt `APP_BIND=0.0.0.0` và không mở cổng trên tường lửa). Compose mặc định chỉ publish `127.0.0.1:3000`. Nếu người ngoài gọi thẳng vào cổng 3000, họ tự đặt được `X-Forwarded-For` để lách giới hạn lượt.
- Khi chạy production với `NODE_ENV=production` mà `TRUSTED_PROXY_HOPS=0`, ứng dụng ghi cảnh báo lúc khởi động (mọi khách dùng chung một hạn mức).
- HSTS đặt ở Caddy, không đặt trong ứng dụng. Cấu hình đầy đủ (kể cả tắt bộ đệm cho chuông `/api/quan/events`) ở [`deploy/Caddyfile.example`](deploy/Caddyfile.example). Ví dụ rút gọn:
  ```
  example.com {
      header Strict-Transport-Security "max-age=31536000; includeSubDomains"
      reverse_proxy 127.0.0.1:3000
  }
  ```

## Sao lưu và khôi phục

Mỗi bản sao lưu là một cặp tệp cùng mốc thời gian trong thư mục `backups/` (không commit): `noibai-YYYYMMDD-HHMMSS.dump` (`pg_dump -Fc`) và `noibai-YYYYMMDD-HHMMSS-anh.tar.gz` (thư mục ảnh). Mặc định giữ 7 bản gần nhất, bản cũ hơn bị xóa.

- Linux/macOS (cần `pg_dump`, `pg_restore`, `psql` trên máy; đọc `DATABASE_URL`, `UPLOAD_DIR` từ biến môi trường hoặc `.env`):
  ```bash
  scripts/sao-luu.sh --giu 7
  scripts/khoi-phuc.sh                    # bản mới nhất, hỏi xác nhận KHOIPHUC
  scripts/khoi-phuc.sh 20261216-213000    # một bản cụ thể
  scripts/khoi-phuc.sh --khong-sao-luu-truoc   # không tự sao lưu dữ liệu hiện tại trước
  ```
  Biến tùy chọn: `SAO_LUU_DIR` (thư mục sao lưu), `SAO_LUU_GIU` (số bản giữ), `PG_BIN_DIR` (thư mục chứa `pg_dump`/`pg_restore`/`psql`). Xem đầu tệp `scripts/sao-luu-chung.sh`.

  **Phiên bản công cụ:** `pg_dump`/`pg_restore` phải cùng bản chính với server Postgres (`docker-compose.yml` dùng bản 16). Script đọc bản server trước, rồi chọn công cụ theo thứ tự: `PG_DUMP`/`PG_RESTORE`/`PSQL` nếu đặt, `PG_BIN_DIR` nếu đặt, `/usr/lib/postgresql/<bản server>/bin` nếu có, còn lại là bản trong `PATH`. Khác bản thì script dừng trước khi ghi gì. Cách sửa: `sudo apt install postgresql-client-16` (máy cài client mới từ apt.postgresql.org thường có `pg_dump` trong `PATH` là bản mới nhất) hoặc đặt `PG_BIN_DIR`.
- Windows (Docker Desktop, ứng dụng đang chạy; dùng `pg_dump`/`pg_restore` trong container `postgres`, luôn cùng bản với server):
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\windows\sao-luu.ps1 -Giu 7
  powershell -ExecutionPolicy Bypass -File scripts\windows\khoi-phuc.ps1
  ```

Khôi phục **ghi đè** toàn bộ dữ liệu và ảnh hiện có. Vì vậy, sau khi bạn xác nhận, script tự sao lưu dữ liệu hiện tại vào cùng thư mục sao lưu (cùng dạng tên) rồi mới khôi phục, và in tên bản vừa tạo để có đường quay lại. Sao lưu trước không thành công thì script dừng, không khôi phục. Bỏ bước này bằng `--khong-sao-luu-truoc` (Linux) hoặc `-KhongSaoLuuTruoc` (Windows). Bản tự tạo này không làm xóa bản cũ nào; lần sao lưu thường sau đó mới dọn về N bản.

Bản sao lưu chứa tên và số điện thoại khách:
- Linux/macOS: script đặt quyền `700` cho thư mục sao lưu và `600` cho tệp `.dump`, `-anh.tar.gz` (`umask 077`).
- Windows: để thư mục sao lưu trong hồ sơ người dùng (ví dụ `-ThuMuc $env:USERPROFILE\noibai-sao-luu`), không đặt trong thư mục chia sẻ hay thư mục đồng bộ công khai, không chia sẻ cho người khác.

## Triển khai và vận hành

- [docs/trien-khai.md](docs/trien-khai.md): chạy thật trên máy chủ Linux có tên miền (Caddy, HTTPS, sao lưu bằng cron, cập nhật và quay lại bản cũ).
- [docs/van-hanh.md](docs/van-hanh.md): tạo quán, tài khoản quán, mở bữa, xử lý khi quán quên đóng bữa, sao lưu, khôi phục, đổi mật khẩu.

## Tài liệu chạy thử

- [docs/chay-thu-windows.md](docs/chay-thu-windows.md): chạy bản demo trên Windows bằng Docker Desktop.
- [docs/kiem-thu.md](docs/kiem-thu.md): bước test tay theo từng tiêu chí nghiệm thu của plan 1–5.

## Chạy kiểm thử

- Lint:
  ```bash
  npm run lint
  ```
- Kiểm tra kiểu TypeScript:
  ```bash
  npm run typecheck
  ```
- Unit test (Vitest):
  ```bash
  npm test
  ```
- E2E smoke test (Playwright, viewport `360x740`):
  ```bash
  npx playwright install chromium
  npm run test:e2e
  ```
- Gate tổng hợp (chạy lint + typecheck + vitest, và tự chạy thêm e2e nếu đã cài Chromium):
  ```bash
  ./scripts/test
  ```

## Ghi chú điều phối (PCP)

- Cấu hình điều phối ở `pcp.yml`, quy tắc cho agent ở `AGENTS.md`.
- Gửi plan mới: issue theo mẫu **Plan** (nhãn `plan:new`) hoặc bài `[Plan] …` trong kênh Telegram "PCP Plan" kèm dòng `Repo: sonvhse06072/Noibai-food`.
