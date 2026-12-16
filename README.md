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
- HSTS đặt ở Caddy, không đặt trong ứng dụng. Ví dụ `Caddyfile`:
  ```
  example.com {
      header Strict-Transport-Security "max-age=31536000; includeSubDomains"
      reverse_proxy 127.0.0.1:3000
  }
  ```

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
