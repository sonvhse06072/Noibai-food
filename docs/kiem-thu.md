# Kiểm thử tay Nội Bài Food (trên máy tính)

Tài liệu này liệt kê từng bước test tay cho mọi tiêu chí nghiệm thu của MVP. Mỗi mục có tiền đề, các bước, kết quả mong đợi và ô tick. Tick `[x]` khi đạt; nếu không đạt, ghi lại hiện tượng ngay dưới mục đó.

## Nguồn tiêu chí

Repo không có file spec riêng. Theo PM chốt ở plan #69 (điểm 10), "tiêu chí nghiệm thu của spec" là các tiêu chí trong 5 issue plan đã duyệt:

| Ký hiệu | Plan | Issue |
| --- | --- | --- |
| P1.x | Nền móng, dữ liệu, quản trị (1/5) | #1 |
| P2.x | Màn hình quán: món, suất, mở/đóng bữa (2/5) | #26 |
| P3.x | Khách đặt món và gộp đơn theo số điện thoại (3/5) | #39 |
| P4.x | Xử lý đơn, chuông, tra cứu/sửa/hủy theo số (4/5) | #56 |
| P5.x | Chạy thử trên máy Windows để owner test (5/5) | #69 |

Ví dụ: P4.3 là tiêu chí số 3 của plan #56. Bảng ánh xạ đầy đủ ở [mục 2](#2-bảng-ánh-xạ-tiêu-chí--mục-kiểm-thử).

Một số tiêu chí là test tự động (unit, test có Postgres thật, test chạy song song), không làm lại được hoàn toàn bằng tay. Với các tiêu chí đó, mục kiểm thử có phần test tay gần nhất, kèm dòng **Test tự động** ghi tên file test trong repo. Phần test tự động chạy trong `scripts/test` (gate của PCP).

## 1. Chuẩn bị

### 1.1. Chạy app và dữ liệu demo

1. Làm theo [docs/chay-thu-windows.md](chay-thu-windows.md) đến hết mục 4: app chạy ở `http://localhost:3000`.
2. Trước mỗi đợt test, nên làm mới dữ liệu (mục 6 của tài liệu đó, script `lam-moi-du-lieu.ps1`) để bắt đầu từ đúng bộ demo.
3. Luôn mở bằng đúng địa chỉ `http://localhost:3000` (không dùng IP hay tên máy), nếu không cookie đăng nhập sẽ không giữ được.

### 1.2. Tài khoản và dữ liệu của bộ demo

Mật khẩu là giá trị bạn tự đặt trong `.env`. Tài liệu này không ghi mật khẩu.

| Vai trò | Tên đăng nhập | Mật khẩu | Trang |
| --- | --- | --- | --- |
| Quản trị | giá trị `ADMIN_USERNAME` trong `.env` | giá trị `ADMIN_PASSWORD` | `/admin` |
| Quán "Cơm Nhà Nội Bài" | `comnha` | giá trị `DEMO_SELLER_PASSWORD` | `/quan` |
| Quán "Bún Phở Sân Bay" | `bunpho` | giá trị `DEMO_SELLER_PASSWORD` | `/quan` |
| Quán "Bếp Xanh Healthy" | `bepxanh` | giá trị `DEMO_SELLER_PASSWORD` | `/quan` |
| Khách | không đăng nhập | không có | `/`, `/tra-cuu` |

Dữ liệu demo dùng trong các bước bên dưới:

- **Mức giá**: quản trị đặt danh sách mức giá chung ở "Mức giá" (/admin/muc-gia): chỉ thêm, ẩn, đổi thứ tự, không sửa giá (muốn đổi giá thì thêm mức mới rồi ẩn mức cũ; thêm lại giá đã ẩn thì hiện lại đúng mức cũ); mỗi quán tick 4 mức 35.000 đ, 40.000 đ, 45.000 đ, 50.000 đ ở tab Món → Mức giá (quán không tự nhập giá). Món lẻ không có giá; giá chỉ nằm ở suất mẫu (chọn từ mức giá) và suất tự chọn. Mỗi quán có địa chỉ, số điện thoại (giả) và loại món hiển thị ở trang chủ; mỗi suất mẫu có ảnh.
- **Cơm Nhà Nội Bài** (loại món: Cơm văn phòng, Món mặn): món Cơm trắng, Thịt kho trứng, Cá rô phi sốt cà chua, Rau muống xào tỏi, Canh bí nấu tôm. Suất mẫu "Suất thịt kho" 45.000 đ (cơm, thịt kho, rau muống, canh bí) và "Suất cá sốt" 50.000 đ (cơm, cá sốt, rau muống).
- **Bún Phở Sân Bay** (Bún phở, Món nước): Phở bò tái, Bún chả Hà Nội, Bún bò Huế, Quẩy, Trà đá; suất "Suất phở đầy đủ" 50.000 đ, "Suất bún chả" 45.000 đ.
- **Bếp Xanh Healthy** (Healthy, Salad): Cơm gạo lứt, Ức gà áp chảo, Cá hồi nướng, Salad rau củ, Nước ép cam; suất "Suất ức gà" 40.000 đ, "Suất cá hồi" 50.000 đ.
- **5 điểm giao** theo thứ tự: Nhà ga T1 - Cổng nhân viên; Nhà ga T2 - Sảnh đến; Khu hàng hóa ALS / NCTS; Tòa nhà điều hành VAECO / VIAGS; Cảng vụ hàng không miền Bắc.
- **Khung giờ**: bữa trưa 00:00–12:00, bữa tối 12:00–23:59 (giờ Việt Nam). Lúc nạp demo, bữa đang diễn ra được mở sẵn cho cả 3 quán. Nếu test vào ngày khác hoặc đã sang bữa khác, đăng nhập quán và bấm "Nhận đơn trưa" hoặc "Nhận đơn tối" trên thanh trên cùng trước.
- **Số điện thoại thử**: dùng số giả, ví dụ `0912345678`, `0987654321`, `0901112223`. Số hợp lệ là di động VN 10 số, bắt đầu bằng 03, 05, 07, 08 hoặc 09.

### 1.3. Mở quán và khách ở hai cửa sổ khác nhau

Cookie đăng nhập dùng chung trong cùng một profile trình duyệt. Nếu đăng nhập quán và quản trị trong cùng profile thì tài khoản sau sẽ đè tài khoản trước. Vì vậy:

| Cửa sổ | Cách mở | Dùng cho |
| --- | --- | --- |
| **Cửa sổ Q** | Cửa sổ Chrome/Edge thường | Quán (ví dụ `comnha`) |
| **Cửa sổ K** | Cửa sổ ẩn danh (Chrome: Ctrl+Shift+N, Edge: Ctrl+Shift+N) | Khách |
| **Cửa sổ A** | Profile trình duyệt khác, hoặc trình duyệt khác (ví dụ Firefox) | Quản trị, hoặc quán thứ hai |

Lưu ý:

- Mọi cửa sổ ẩn danh của cùng một trình duyệt dùng chung một bộ cookie. Không đăng nhập hai tài khoản trong hai cửa sổ ẩn danh của cùng trình duyệt.
- Giỏ hàng của khách lưu trong trình duyệt (localStorage). Đóng hết cửa sổ ẩn danh là mất giỏ, đúng như mong đợi.
- Đặt hai cửa sổ cạnh nhau (Windows + ← và Windows + →) để thấy đơn hiện bên quán ngay khi khách đặt.

### 1.4. Kiểm màn hình 360 px

1. Trong cửa sổ cần kiểm, nhấn F12 mở DevTools, rồi Ctrl+Shift+M (bật chế độ thiết bị).
2. Ở thanh trên, chọn "Dimensions: Responsive", nhập rộng `360`, cao `740`.
3. Kéo trang lên xuống: không có thanh cuộn ngang, không có chữ hay nút tràn ra ngoài.
4. Để đo chiều cao nút: bấm biểu tượng mũi tên chọn phần tử (Ctrl+Shift+C), rê chuột lên nút; ô chú thích hiện kích thước, ví dụ `328 × 44`. Số thứ hai là chiều cao, phải ≥ 44.

## 2. Bảng ánh xạ tiêu chí → mục kiểm thử

Mọi tiêu chí của 5 plan đều có ít nhất một mục. Cột "Loại" ghi loại test mà plan yêu cầu: e2e, unit, Postgres (test có Postgres thật) hoặc tay.

### Plan 1 (#1): Nền móng, dữ liệu, quản trị

| Tiêu chí | Nội dung tóm tắt | Loại | Mục kiểm thử |
| --- | --- | --- | --- |
| P1.1 | Chép `.env.example` thành `.env`, `docker compose up` là chạy; README đủ lệnh | tay | [A1](#a1-chạy-app-bằng-một-lệnh) |
| P1.2 | CI xanh: lint, typecheck, unit, e2e | tự động | [A5](#a5-không-có-bí-mật-trong-repo-gate-xanh) |
| P1.3 | Không có mật khẩu/token thật; `.env` trong `.gitignore`; seed không in mật khẩu | tay | [A5](#a5-không-có-bí-mật-trong-repo-gate-xanh), [A2](#a2-seed-demo-đăng-nhập-và-đặt-đơn-được-ngay) |
| P1.4 | Quản trị tạo quán + tài khoản quán; quán đăng nhập, vào `/quan` | e2e | [B1](#b1-quản-trị-tạo-quán-và-tài-khoản-quán) |
| P1.5 | Khóa tài khoản: không đăng nhập được; đang đăng nhập thì bị đăng xuất | e2e | [B2](#b2-khóa-và-mở-khóa-tài-khoản-quán) |
| P1.6 | Đặt lại mật khẩu: mật khẩu cũ hỏng, mới dùng được | e2e | [B3](#b3-đặt-lại-mật-khẩu) |
| P1.7 | Quán không vào `/admin`; chưa đăng nhập thì `/admin`, `/quan` về `/dang-nhap` | e2e | [B4](#b4-chặn-trang-theo-vai-trò) |
| P1.8 | Không có trang/API cho quán tự đăng ký | tay | [B5](#b5-không-có-trang-tự-đăng-ký) |
| P1.9 | Điểm giao đang dùng theo thứ tự; điểm ẩn không có trong danh sách | unit | [C1](#c1-điểm-giao-thứ-tự-và-ẩn) |
| P1.10 | Khung giờ từ chối bắt đầu ≥ kết thúc; "bữa nào đang trong khung" đúng giờ VN, giờ biên, qua 0h | unit | [C2](#c2-khung-giờ-bắt-đầu--kết-thúc-và-chồng-nhau), [D7](#d7-nhận-đơn--đóng-đơn-theo-khung-giờ) |
| P1.11 | Sai mật khẩu 5 lần liên tiếp thì bị chặn tạm vài phút | tay | [B6](#b6-sai-mật-khẩu-5-lần) |
| P1.12 | Màn hình plan 1 dùng được ở 360 px, nút ≥44 px, không kéo ngang, tiếng Việt | e2e | [G1](#g1-màn-hình-360-px) |

### Plan 2 (#26): Màn hình quán

| Tiêu chí | Nội dung tóm tắt | Loại | Mục kiểm thử |
| --- | --- | --- | --- |
| P2.1 | Tạo món có ảnh, tên, chú thích, giá; hiện dạng card ở 360 px | e2e | [D1](#d1-thêm-món-có-ảnh) |
| P2.2 | Tạo suất từ 2 món, đặt giá; sửa giá suất lưu đúng | e2e | [D2](#d2-tạo-và-sửa-suất-mẫu) |
| P2.3 | Báo hết / Làm đầy đổi ngay, tải lại vẫn giữ | e2e | [D3](#d3-báo-hết--làm-đầy) |
| P2.4 | Suất có món hết hoặc bị ẩn thì không đặt được | unit | [D4](#d4-suất-có-món-hết-hoặc-ẩn-thì-không-đặt-được) |
| P2.5 | Ẩn món thì mất khỏi grid; đơn cũ không đổi | e2e | [D5](#d5-ẩn-món-đơn-cũ-không-đổi) |
| P2.6 | Quán A không xem/sửa món, suất, ảnh của quán B, kể cả gọi thẳng server action | e2e | [D6](#d6-quán-a-không-đụng-được-món-suất-của-quán-b) |
| P2.7 | Ngoài khung không thấy nút Nhận đơn; trong khung mở, nút thành Đóng; đóng ghi giờ; mở lại được | e2e | [D7](#d7-nhận-đơn--đóng-đơn-theo-khung-giờ) |
| P2.8 | Khung trưa và tối chồng nhau thì không lưu được, báo lỗi tiếng Việt | unit | [C2](#c2-khung-giờ-bắt-đầu--kết-thúc-và-chồng-nhau) |
| P2.9 | Upload: không phải ảnh hoặc trên 5 MB bị từ chối; kiểm theo nội dung; không ghi đè | unit | [D8](#d8-upload-ảnh-bị-từ-chối-đúng) |
| P2.10 | Màn hình plan 2 ở 360 px, nút ≥44 px, không kéo ngang; CI xanh | e2e | [G1](#g1-màn-hình-360-px), [A5](#a5-không-có-bí-mật-trong-repo-gate-xanh) |

### Plan 3 (#39): Khách đặt món và gộp đơn

| Tiêu chí | Nội dung tóm tắt | Loại | Mục kiểm thử |
| --- | --- | --- | --- |
| P3.1 | Danh sách quán hiện chủ đề và số suất 7 ngày đúng; quán bị khóa không hiện | e2e | [E1](#e1-danh-sách-quán-số-suất-7-ngày-quán-bị-khóa) |
| P3.2 | Quán chưa mở hoặc đã đóng thì không đặt được, cả khi gọi thẳng server action | e2e | [E2](#e2-quán-chưa-mở-hoặc-đã-đóng-thì-không-đặt-được) |
| P3.3 | Tự chọn 3 món, giá = tổng 3 món; 5 suất giống nhau bằng nút +; nhiều suất khác nhau một lần | e2e | [E3](#e3-tự-chọn-suất-nút--giỏ-nhiều-suất) |
| P3.4 | Cùng số, quán, bữa thành một đơn, mỗi suất giữ tên; khác quán/bữa thành hai đơn | unit | [E4](#e4-gộp-đơn-cùng-số-cùng-quán-cùng-bữa) |
| P3.5 | Đơn đã Chuẩn bị ship/Ship thì lần đặt mới thành đơn riêng | unit | [E5](#e5-đơn-đã-chuẩn-bị-ship-thì-đặt-mới-thành-đơn-riêng) |
| P3.6 | Chọn điểm giao khác thì đơn lấy điểm mới, bật cờ Đổi điểm giao | unit | [E6](#e6-đổi-điểm-giao-khi-đặt-thêm) |
| P3.7 | Hai lần đặt cùng số gửi song song chỉ tạo một đơn | Postgres | [E7](#e7-hai-lần-đặt-song-song-cùng-số) |
| P3.8 | Giá lấy từ DB lúc đặt, bỏ giá client; quán đổi giá sau đó đơn cũ không đổi | Postgres | [E8](#e8-giá-do-server-tính-đổi-giá-không-ảnh-hưởng-đơn-cũ) |
| P3.9 | Lúc bấm Đặt mà món vừa hết/ẩn hoặc quán vừa đóng: không tạo đơn, báo món nào, giỏ giữ nguyên | unit + e2e | [E9](#e9-món-vừa-hết-hoặc-quán-vừa-đóng-lúc-bấm-đặt) |
| P3.10 | "+84 912.345 678" thành "0912345678"; số sai bị từ chối bằng tiếng Việt | unit | [E10](#e10-chuẩn-hóa-và-kiểm-số-điện-thoại) |
| P3.11 | Gợi ý chỉ từ số đã đặt trên chính máy này (tối đa 5, có nút Xóa); 6 chữ số chưa gợi ý; 7 chữ số có gợi ý; chọn số thì điền điểm giao, sửa được; lần sau điền điểm mới | e2e | [E11](#e11-gợi-ý-số-điện-thoại) |
| P3.12 | Không có bước thanh toán; màn khách 360 px, nút ≥44 px; CI xanh | e2e | [E3](#e3-tự-chọn-suất-nút--giỏ-nhiều-suất), [G1](#g1-màn-hình-360-px), [A5](#a5-không-có-bí-mật-trong-repo-gate-xanh) |

### Plan 4 (#56): Xử lý đơn, chuông, tra cứu/sửa/hủy

| Tiêu chí | Nội dung tóm tắt | Loại | Mục kiểm thử |
| --- | --- | --- | --- |
| P4.1 | Bấm nút lớn lần lượt: trạng thái và nhãn nút đúng bảng; Ship thì hết nút | e2e | [F2](#f2-nút-lớn-đổi-trạng-thái-đơn) |
| P4.2 | Không nhảy bước, không lùi; gửi trạng thái cũ (bấm 2 lần, 2 máy) bị từ chối | unit | [F3](#f3-bấm-hai-nơi-đơn-chỉ-tiến-một-bước) |
| P4.3 | Ship và Đã hủy nằm dưới đơn đang xử lý | e2e | [F4](#f4-ship-và-đã-hủy-nằm-cuối-danh-sách) |
| P4.4 | Khách đặt, sửa, hủy thì quán thấy nhãn trong ≤5 giây, không tải lại trang; số đếm tăng | e2e | [F1](#f1-hai-cửa-sổ-chuông-kêu-đơn-hiện-trong-vài-giây), [F8](#f8-khách-sửa-đơn), [F7](#f7-tra-cứu-đơn-theo-số) |
| P4.5 | Ngắt rồi nối lại SSE thì không mất đơn đặt trong lúc ngắt | e2e | [F5](#f5-mất-kết-nối-rồi-nối-lại) |
| P4.6 | Quán A không nhận sự kiện, không xem/đổi đơn của quán B, kể cả gọi thẳng API | tay + e2e | [F6](#f6-quán-a-không-thấy-đơn-của-quán-b) |
| P4.7 | Tra số thấy đơn hôm nay và trạng thái; số khác không thấy | e2e | [F7](#f7-tra-cứu-đơn-theo-số) |
| P4.8 | Sửa số lượng, điểm giao ở Đơn mới/Đang làm: tổng đúng, quán thấy Đã sửa + phần đổi; từ Chuẩn bị ship hết nút | e2e | [F8](#f8-khách-sửa-đơn) |
| P4.9 | Quán bấm Làm xong đúng lúc khách Sửa/Hủy: chỉ một bên thắng, khách nhận thông báo tiếng Việt | unit | [F9](#f9-quán-làm-xong-trong-lúc-khách-đang-sửa) |
| P4.10 | Đơn gộp nhiều người: sửa/hủy giữ đúng tên từng suất còn lại | tay | [F10](#f10-đơn-gộp-nhiều-người-sửa-vẫn-giữ-tên) |
| P4.11 | Bấm số điện thoại trên đơn mở cuộc gọi (`tel:`) | e2e | [F11](#f11-số-điện-thoại-là-liên-kết-gọi) |
| P4.12 | Màn plan 4 ở 360 px, nút ≥44 px; CI xanh | e2e | [G1](#g1-màn-hình-360-px), [A5](#a5-không-có-bí-mật-trong-repo-gate-xanh) |

### Plan 5 (#69): Chạy thử trên Windows

| Tiêu chí | Nội dung tóm tắt | Loại | Mục kiểm thử |
| --- | --- | --- | --- |
| P5.1 | Làm theo `docs/chay-thu-windows.md`, chạy `chay.ps1` là app + DB lên, trình duyệt mở `http://localhost:3000` | tay | [A1](#a1-chạy-app-bằng-một-lệnh) |
| P5.2 | Seed demo xong: đăng nhập quản trị và quán được; quán mở bữa, khách đặt được ngay | tay | [A2](#a2-seed-demo-đăng-nhập-và-đặt-đơn-được-ngay) |
| P5.3 | Quán mở trang Đơn ở một cửa sổ, khách đặt ở cửa sổ khác: chuông kêu, đơn hiện trong vài giây | tay | [F1](#f1-hai-cửa-sổ-chuông-kêu-đơn-hiện-trong-vài-giây) |
| P5.4 | `lam-moi-du-lieu.ps1` đưa dữ liệu về đúng bộ demo; không chạy khi chưa xác nhận | tay | [A3](#a3-làm-mới-dữ-liệu) |
| P5.5 | Tắt Docker hoặc khởi động lại máy rồi chạy lại: dữ liệu và ảnh còn nguyên | tay | [A4](#a4-dữ-liệu-và-ảnh-còn-sau-khi-khởi-động-lại) |
| P5.6 | `docs/kiem-thu.md` có bước test cho mọi tiêu chí | tay | [H1](#h1-tài-liệu-này-đủ-tiêu-chí) |
| P5.7 | Repo không có mật khẩu thật; `.env` ngoài git; CI xanh | tay | [A5](#a5-không-có-bí-mật-trong-repo-gate-xanh) |

## 3. Các mục kiểm thử

### A. Cài đặt, dữ liệu, bảo mật repo

#### A1. Chạy app bằng một lệnh

Tiêu chí: P5.1, P1.1

**Tiền đề:** Máy Windows 10/11 đã cài Docker Desktop (đang Running), đã tải repo, chưa có `.env`.

**Các bước:**
1. Làm theo [docs/chay-thu-windows.md](chay-thu-windows.md) mục 3: `Copy-Item .env.example .env`, mở `.env` đặt `POSTGRES_PASSWORD` (sửa cùng giá trị trong `DATABASE_URL`), `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `DEMO_SELLER_PASSWORD`.
2. Chạy `powershell -ExecutionPolicy Bypass -File scripts\windows\chay.ps1`.
3. Đợi script chạy xong (lần đầu có thể vài phút).
4. Thử thêm: đổi tên `.env` tạm thành `.env.bak`, chạy lại script, rồi đổi tên lại.

**Kết quả mong đợi:**
- Bước 2–3: script không báo lỗi; trình duyệt tự mở `http://localhost:3000` và thấy trang "Chọn quán" có 3 quán demo.
- Trong Docker Desktop thấy các container `postgres` và `app` đang chạy (`migrate` chạy xong rồi dừng).
- Bước 4: script dừng và hướng dẫn tạo `.env`, không in nội dung `.env`.
- README (mục "Chạy bằng Docker Compose") có đủ lệnh `cp .env.example .env`, `docker compose up --build`, chạy seed.

- [ ] Đạt

#### A2. Seed demo, đăng nhập và đặt đơn được ngay

Tiêu chí: P5.2, P1.3 (phần "seed không in mật khẩu")

**Tiền đề:** Vừa chạy A1 lần đầu, hoặc vừa chạy `lam-moi-du-lieu.ps1` (A3).

**Các bước:**
1. Đọc lại phần chữ script in ra ở cửa sổ PowerShell khi nạp demo.
2. Cửa sổ A: mở `http://localhost:3000/dang-nhap`, đăng nhập tài khoản quản trị.
3. Cửa sổ Q: đăng nhập `comnha`.
4. Cửa sổ K: mở `http://localhost:3000`, bấm "Cơm Nhà Nội Bài", bấm "Thêm vào giỏ" ở "Suất thịt kho", bấm "Đặt đơn", nhập số `0912345678`, tên `Khách A`, chọn điểm giao "Nhà ga T1 - Cổng nhân viên", bấm "Tiếp tục", rồi bấm "Đặt đơn".

**Kết quả mong đợi:**
- Bước 1: thấy dòng "Đã khởi tạo dữ liệu mẫu: 3 quán (tài khoản: comnha, bunpho, bepxanh), 15 món, 6 suất, 5 điểm giao, 2 khung giờ, … ảnh mẫu." và "Đã mở bữa trưa/tối hôm nay cho cả 3 quán." Không có dòng nào chứa mật khẩu.
- Bước 2: vào `/admin/quan`, thấy 3 quán demo.
- Bước 3: vào `/quan/mon`; thanh trên có nút "Đóng đơn trưa" hoặc "Đóng đơn tối" (bữa đã mở sẵn, không phải bấm gì).
- Bước 4: không phải nhập gì ngoài form đặt đơn; hiện "Cảm ơn bạn đã đặt đơn!" kèm mã đơn và "Tổng tiền đơn: 45.000 đ".

- [ ] Đạt

#### A3. Làm mới dữ liệu

Tiêu chí: P5.4

**Tiền đề:** App đang chạy; đã có thêm dữ liệu khác bộ demo (ví dụ đơn ở A2, một món mới ở D1).

**Các bước:**
1. Chạy `powershell -ExecutionPolicy Bypass -File scripts\windows\lam-moi-du-lieu.ps1`. Khi được hỏi, nhấn Enter (không gõ gì).
2. Chạy lại, lần này gõ `xoa` (chữ thường).
3. Chạy lại, gõ đúng `XOA`.
4. Mở `http://localhost:3000` (cửa sổ K) và đăng nhập `comnha` (cửa sổ Q), xem tab Món và tab Đơn.

**Kết quả mong đợi:**
- Bước 1 và 2: script hủy, không xóa gì; đơn và món thêm vẫn còn.
- Bước 3: script xóa và nạp lại bộ demo, báo xong.
- Bước 4: chỉ còn đúng bộ demo (mục 1.2): 3 quán, mỗi quán 5 món và 2 suất, 5 điểm giao; tab Đơn báo "Chưa có đơn nào cho bữa … hôm nay."; món tự thêm ở D1 không còn. Phiên đăng nhập cũ đã bị xóa nên phải đăng nhập lại.

- [ ] Đạt

#### A4. Dữ liệu và ảnh còn sau khi khởi động lại

Tiêu chí: P5.5

**Tiền đề:** Đã tạo một món có ảnh tự tải lên (D1) và có ít nhất một đơn (A2).

**Các bước:**
1. Chạy `docker compose down` (KHÔNG thêm `-v`).
2. Thoát Docker Desktop (chuột phải biểu tượng ở khay hệ thống > Quit), hoặc khởi động lại máy.
3. Mở lại Docker Desktop, đợi Running, chạy lại `chay.ps1`.
4. Đăng nhập `comnha`, xem tab Món và tab Đơn; mở trang quán ở cửa sổ K.

**Kết quả mong đợi:**
- Món tự tạo còn, ảnh món vẫn hiện (không phải ô trống).
- Đơn đã đặt vẫn còn ở tab Đơn (nếu cùng ngày, cùng bữa).
- Script không nạp lại demo đè lên dữ liệu đang có.

- [ ] Đạt

#### A5. Không có bí mật trong repo, gate xanh

Tiêu chí: P1.2, P1.3, P5.7, phần "CI xanh" của P2.10, P3.12, P4.12

**Tiền đề:** Có thư mục repo; nếu có Git thì mở PowerShell trong thư mục repo.

**Các bước:**
1. Mở `.gitignore`, tìm dòng `.env`.
2. Nếu có Git: chạy `git check-ignore .env` và `git status`.
3. Mở `.env.example`: các giá trị chỉ là mẫu, không phải mật khẩu bạn đang dùng.
4. Trên GitHub, mở repo và xem danh sách file ở nhánh `main`.
5. Xem PR mới nhất trên GitHub: phần kết quả gate PCP (`scripts/test`).

**Kết quả mong đợi:**
- Bước 1–2: `.gitignore` có `.env`; `git check-ignore .env` in ra `.env`; `git status` không liệt kê `.env`.
- Bước 3: không có mật khẩu thật nào.
- Bước 4: không có file `.env` trên GitHub.
- Bước 5: gate `scripts/test` (lint, typecheck, build, unit, e2e) xanh. Theo PM chốt ở plan #69 (điểm 11), "CI xanh" nghĩa là `scripts/test` của PCP xanh.

- [ ] Đạt

### B. Đăng nhập và phân quyền

#### B1. Quản trị tạo quán và tài khoản quán

Tiêu chí: P1.4

**Tiền đề:** Cửa sổ A đã đăng nhập quản trị; cửa sổ Q chưa đăng nhập.

**Các bước:**
1. Cửa sổ A: vào tab "Quán", bấm "Thêm quán mới". Nhập "Tên quán" `Quán Thử`, để trống slug, chọn một "Chủ đề giao diện", bấm nút lưu.
2. Vào tab "Tài khoản quán", bấm "Tạo tài khoản mới". Chọn quán "Quán Thử", "Tên hiển thị" `Chủ Quán Thử`, "Tên đăng nhập" `quanthu`, nhập mật khẩu (ít nhất 8 ký tự) hai lần, bấm "Tạo tài khoản".
3. Cửa sổ Q: mở `/dang-nhap`, đăng nhập `quanthu` với mật khẩu vừa đặt.

**Kết quả mong đợi:**
- Bước 1: "Quán Thử" hiện trong danh sách, nhãn "Đang hoạt động", có dòng "Chủ đề: …".
- Bước 2: thông báo "Đã tạo tài khoản quán thành công."; tài khoản hiện "Tên đăng nhập: quanthu".
- Bước 3: vào khu vực quán (`/quan/mon`), thấy "Xin chào, Chủ Quán Thử" và hai tab "Món", "Đơn"; quán chưa có món.

- [ ] Đạt

#### B2. Khóa và mở khóa tài khoản quán

Tiêu chí: P1.5

**Tiền đề:** Đã làm B1. Cửa sổ Q đang đăng nhập `quanthu`; cửa sổ A đang đăng nhập quản trị.

**Các bước:**
1. Cửa sổ A: tab "Tài khoản quán", ở `quanthu` bấm "Khóa tài khoản".
2. Cửa sổ Q: tải lại trang (F5) hoặc bấm tab "Đơn".
3. Cửa sổ Q: đăng nhập lại `quanthu` với đúng mật khẩu.
4. Cửa sổ A: bấm "Mở khóa" ở `quanthu`. Cửa sổ Q: đăng nhập lại.

**Kết quả mong đợi:**
- Bước 1: thông báo "Đã khóa tài khoản và hủy toàn bộ phiên đăng nhập.", nhãn "Đang bị khóa".
- Bước 2: bị chuyển về trang "Đăng nhập".
- Bước 3: báo "Tài khoản này đã bị khóa. Vui lòng liên hệ quản trị viên."
- Bước 4: "Đã mở khóa tài khoản."; đăng nhập lại được.

- [ ] Đạt

#### B3. Đặt lại mật khẩu

Tiêu chí: P1.6

**Tiền đề:** Đã làm B1. Cửa sổ Q đang đăng nhập `quanthu`.

**Các bước:**
1. Cửa sổ A: tab "Tài khoản quán", ở `quanthu` bấm "Đặt lại mật khẩu". Nhập "Mật khẩu mới" (khác mật khẩu cũ) hai lần, bấm "Lưu mật khẩu mới".
2. Cửa sổ Q: tải lại trang.
3. Cửa sổ Q: đăng nhập `quanthu` bằng mật khẩu cũ.
4. Đăng nhập bằng mật khẩu mới.

**Kết quả mong đợi:**
- Bước 1: "Đã đặt lại mật khẩu và đăng xuất các phiên đăng nhập cũ."
- Bước 2: bị chuyển về "Đăng nhập" (phiên cũ đã hủy).
- Bước 3: báo "Tên đăng nhập hoặc mật khẩu không đúng."
- Bước 4: vào được `/quan/mon`.

- [ ] Đạt

#### B4. Chặn trang theo vai trò

Tiêu chí: P1.7

**Tiền đề:** Cửa sổ K (ẩn danh, chưa đăng nhập); cửa sổ Q đăng nhập `comnha`; cửa sổ A đăng nhập quản trị.

**Các bước:**
1. Cửa sổ K: gõ thẳng `http://localhost:3000/admin`, rồi `/admin/tai-khoan`, `/quan`, `/quan/don`.
2. Cửa sổ Q (quán): gõ `http://localhost:3000/admin` và `/admin/quan`.
3. Cửa sổ A (quản trị): gõ `http://localhost:3000/quan/mon`.

**Kết quả mong đợi:**
- Bước 1: mọi địa chỉ đều chuyển về `/dang-nhap`.
- Bước 2: không vào được trang quản trị, bị đưa về khu vực quán (`/quan/mon`).
- Bước 3: không vào được khu vực quán, bị đưa về `/admin/quan`.
- Trang khách `/` và `/quan/<mã quán>` (bấm vào một quán ở trang chủ) vẫn mở được khi chưa đăng nhập.

- [ ] Đạt

#### B5. Không có trang tự đăng ký

Tiêu chí: P1.8

**Tiền đề:** Cửa sổ K.

**Các bước:**
1. Mở `/dang-nhap`, tìm liên kết hoặc nút "Đăng ký".
2. Gõ thẳng `http://localhost:3000/dang-ky`, `/register`, `/signup`.

**Kết quả mong đợi:**
- Bước 1: không có; trang ghi "Dành cho quán và quản trị viên. Tài khoản do quản trị viên cấp."
- Bước 2: đều là trang 404 (không tìm thấy).

- [ ] Đạt

#### B6. Sai mật khẩu 5 lần

Tiêu chí: P1.11

**Tiền đề:** Cửa sổ K; dùng tài khoản `bepxanh` (sau bước này tài khoản bị chặn khoảng 5 phút).

**Các bước:**
1. Mở `/dang-nhap`, đăng nhập `bepxanh` với mật khẩu sai 4 lần.
2. Lần thứ 5 vẫn nhập sai.
3. Ngay sau đó, đăng nhập `bepxanh` với mật khẩu đúng.
4. Đợi hơn 5 phút, đăng nhập lại với mật khẩu đúng.

**Kết quả mong đợi:**
- Bước 1: mỗi lần báo "Tên đăng nhập hoặc mật khẩu không đúng."
- Bước 2–3: báo "Bạn đã nhập sai quá nhiều lần nên tạm thời bị chặn. Vui lòng thử lại sau … phút." Đúng mật khẩu cũng không vào được.
- Bước 4: đăng nhập được.

- [ ] Đạt

### C. Quản trị

#### C1. Điểm giao: thứ tự và ẩn

Tiêu chí: P1.9

**Tiền đề:** Cửa sổ A đăng nhập quản trị; cửa sổ K có giỏ không trống ở một quán đang nhận đơn.

**Các bước:**
1. Cửa sổ A: tab "Điểm giao". Ở "Cảng vụ hàng không miền Bắc" bấm "Lên" hai lần.
2. Ở "Khu hàng hóa ALS / NCTS" bấm "Ẩn".
3. Cửa sổ K: trên trang quán bấm "Đặt đơn", mở ô "Điểm giao".
4. Cửa sổ A: bấm "Hiện lại" ở "Khu hàng hóa ALS / NCTS". Cửa sổ K: tải lại trang, mở lại ô "Điểm giao".

**Kết quả mong đợi:**
- Bước 1–2: danh sách quản trị đổi thứ tự ngay; điểm bị ẩn có nhãn "Đang ẩn".
- Bước 3: ô chọn liệt kê điểm đang dùng đúng thứ tự mới; không có "Khu hàng hóa ALS / NCTS".
- Bước 4: điểm đó xuất hiện lại.

**Test tự động:** `tests/delivery-points.test.ts`, `e2e/admin-delivery.spec.ts`.

- [ ] Đạt

#### C2. Khung giờ: bắt đầu ≥ kết thúc và chồng nhau

Tiêu chí: P1.10 (phần khung giờ), P2.8

**Tiền đề:** Cửa sổ A đăng nhập quản trị, tab "Khung giờ". Ghi lại giá trị đang có (demo: trưa 00:00–12:00, tối 12:00–23:59).

**Các bước:**
1. Đặt "Giờ bắt đầu bữa trưa" 12:00, "Giờ kết thúc bữa trưa" 11:00, bấm "Lưu khung giờ".
2. Đặt trưa 10:00–10:00, lưu.
3. Đặt trưa 00:00–13:00, tối 12:00–23:59 (chồng nhau 12:00–13:00), lưu.
4. Đặt lại đúng giá trị demo (trưa 00:00–12:00, tối 12:00–23:59), lưu.

**Kết quả mong đợi:**
- Bước 1: không lưu; báo "Giờ bắt đầu phải nhỏ hơn giờ kết thúc."
- Bước 2: không lưu; báo "Giờ bắt đầu không được trùng giờ kết thúc."
- Bước 3: không lưu; báo "Khung giờ bữa trưa và bữa tối không được chồng nhau."
- Bước 4: báo "Đã lưu khung giờ."

**Test tự động** cho phần "bữa nào đang trong khung" theo giờ VN, giờ biên và qua 0h (16:59/17:00 UTC, 23:59/00:00 giờ VN): `tests/time.test.ts`, `tests/meal-windows.test.ts`. Phần test tay của ý này nằm ở D7.

- [ ] Đạt

#### C3. Nhóm món và giới hạn theo mức giá

Tiêu chí: Plan #107 (W8)

**Tiền đề:** Cửa sổ A đăng nhập quản trị; cửa sổ Q đăng nhập một quán bán suất/combo đang tick mức 35.000 đ.

**Các bước:**
1. Cửa sổ A: "Quán" → "Sửa" quán đó. Ở "Nhóm món" thêm "Mặn" rồi "Rau". Thử thêm "man".
2. Ở "Giới hạn theo mức giá", mức 35.000 đ: "Mặn tối đa" 2, "Rau tối đa" 1, để trống "Tổng tối đa", bấm "Lưu giới hạn". Tải lại trang.
3. Cửa sổ Q: tab Món → sửa một món, ô "Nhóm món" chọn "Rau", lưu.
4. Cửa sổ Q: tab Món → Mức giá, bỏ tick 35.000 đ, lưu, rồi tick lại. Cửa sổ A tải lại trang.
5. Cửa sổ A: bấm "Xóa" ở nhóm "Rau", đọc hộp xác nhận, bấm "Xác nhận xóa". Cửa sổ Q mở lại món ở bước 3.
6. Mở trang sửa một quán bán món lẻ.

**Kết quả mong đợi:**
- Bước 1: hai nhóm hiện trong danh sách; "man" bị từ chối "Quán đã có nhóm tên này."
- Bước 2: báo "Đã lưu giới hạn."; tải lại vẫn thấy 2 và 1.
- Bước 3: ô nhóm có "Không tính", "Mặn", "Rau"; quán không thấy số tối đa hay chữ "giới hạn" ở đâu.
- Bước 4: giới hạn 35.000 đ vẫn là Mặn 2, Rau 1.
- Bước 5: hộp xác nhận ghi số món sẽ về "Không tính"; sau khi xóa, món đó hiện "Không tính".
- Bước 6: không có phần "Nhóm món" / "Giới hạn theo mức giá".

**Test tự động:** `tests/dish-groups.test.ts`, `e2e/admin-shops.spec.ts`, `e2e/quan-dishes.spec.ts`.

- [ ] Đạt

### D. Màn quán: món, suất, mở/đóng bữa

#### D1. Thêm món có ảnh

Tiêu chí: P2.1

**Tiền đề:** Cửa sổ Q đăng nhập `comnha`; có sẵn một ảnh JPEG/PNG dưới 5 MB trên máy.

**Các bước:**
1. Tab "Món" (mục "Món lẻ"), bấm "Thêm món".
2. Nhập "Tên món" `Gà rang gừng`, "Chú thích" `Gà ta rang gừng`, "Giá (đồng)" `40000`, chọn ảnh ở "Ảnh món", bấm "Thêm món".
3. Bật màn 360 px (mục 1.4), xem lại tab Món.

**Kết quả mong đợi:**
- Món mới hiện thành card có ảnh, tên, chú thích, giá "40.000 đ", nút "Báo hết", "Sửa", "Ẩn món".
- Ở 360 px card nằm gọn, không kéo ngang.
- Cửa sổ K: trang Cơm Nhà Nội Bài, mục "Món lẻ" có món mới kèm ảnh.

- [ ] Đạt

#### D2. Tạo và sửa suất mẫu

Tiêu chí: P2.2

**Tiền đề:** Cửa sổ Q đăng nhập `comnha`.

**Các bước:**
1. Tab "Món", chọn "Suất mẫu", bấm "Tạo suất".
2. "Tên suất" `Suất cá thịt`, ở "Món trong suất" tick "Thịt kho trứng" và "Cá rô phi sốt cà chua", "Giá suất (đồng)" `60000`, bấm "Tạo suất".
3. Ở suất vừa tạo bấm "Sửa", đổi giá thành `62000`, bấm "Lưu thay đổi".
4. Tải lại trang (F5).

**Kết quả mong đợi:**
- Suất hiện trong "Danh sách suất mẫu" với 2 món đã chọn.
- Sau bước 3 và sau khi tải lại, giá là "62.000 đ".
- Cửa sổ K: trang quán, mục "Suất mẫu" có "Suất cá thịt" giá 62.000 đ.

- [ ] Đạt

#### D3. Báo hết / Làm đầy

Tiêu chí: P2.3

**Tiền đề:** Cửa sổ Q đăng nhập `comnha`, tab "Món".

**Các bước:**
1. Ở "Canh bí nấu tôm" bấm "Báo hết".
2. Tải lại trang.
3. Bấm "Làm đầy", rồi tải lại trang.

**Kết quả mong đợi:**
- Bước 1: card đổi ngay sang "Hết món", nút thành "Làm đầy", trang không tải lại.
- Bước 2: vẫn "Hết món".
- Bước 3: món bán lại bình thường, tải lại vẫn giữ.

- [ ] Đạt

#### D4. Suất có món hết hoặc ẩn thì không đặt được

Tiêu chí: P2.4

**Tiền đề:** Cửa sổ Q đăng nhập `comnha`; cửa sổ K mở trang Cơm Nhà Nội Bài.

**Các bước:**
1. Cửa sổ Q: "Báo hết" món "Canh bí nấu tôm".
2. Cửa sổ Q: mục "Suất mẫu", xem "Suất thịt kho".
3. Cửa sổ K: tải lại trang quán, xem "Suất thịt kho" và "Suất cá sốt".
4. Cửa sổ Q: "Làm đầy" lại "Canh bí nấu tôm".

**Kết quả mong đợi:**
- Bước 2: "Suất thịt kho" có nhãn "Không đặt được: Có món đã hết"; trong danh sách món, canh bí có "(hết)".
- Bước 3: "Suất thịt kho" bị làm mờ, ghi "Tạm hết", không có nút "Thêm vào giỏ"; dòng canh bí ghi "(hết món)". "Suất cá sốt" (không có canh) vẫn đặt được.
- Bước 4: suất đặt lại được.
- Làm lại với "Ẩn món" thay cho "Báo hết" cũng cho kết quả tương tự ("Có món đã ẩn"). Lưu ý ẩn món là vĩnh viễn trên giao diện, nên chỉ làm với món tự tạo ở D1, hoặc làm mới dữ liệu sau đó.

**Test tự động:** `tests/set-meals.test.ts`.

- [ ] Đạt

#### D5. Ẩn món, đơn cũ không đổi

Tiêu chí: P2.5

**Tiền đề:** Đã có món "Gà rang gừng" (D1). Cửa sổ K đã đặt một đơn ở Cơm Nhà Nội Bài có suất tự chọn chứa "Gà rang gừng" (xem E3 cách tự chọn).

**Các bước:**
1. Cửa sổ Q: tab "Đơn", mở đơn đó ("Bấm để xem chi tiết"), ghi lại tên món và tổng tiền.
2. Tab "Món": ở "Gà rang gừng" bấm "Ẩn món".
3. Tab "Đơn": mở lại đơn đó.
4. Cửa sổ K: tải lại trang quán.

**Kết quả mong đợi:**
- Bước 2: món biến mất khỏi grid ở tab Món.
- Bước 3: đơn vẫn ghi đúng tên món và tổng tiền như bước 1.
- Bước 4: món không còn đặt được (không có trong "Tự chọn suất").

- [ ] Đạt

#### D6. Quán A không đụng được món, suất của quán B

Tiêu chí: P2.6

**Tiền đề:** Cửa sổ Q đăng nhập `bunpho`.

**Các bước:**
1. Cửa sổ Q (`bunpho`): tab "Món", bấm "Sửa" ở "Phở bò tái", sao chép địa chỉ trên thanh địa chỉ (dạng `/quan/mon/<mã>/sua`). Làm tương tự với một suất (dạng `/quan/mon/suat/<mã>/sua`).
2. Đăng xuất, đăng nhập `comnha` cùng cửa sổ.
3. Dán từng địa chỉ đã sao chép vào thanh địa chỉ.
4. Xem tab Món và Suất mẫu của `comnha`; khi tạo suất, xem danh sách món để tick.

**Kết quả mong đợi:**
- Bước 3: báo "Không tìm thấy món" / "Không tìm thấy suất", không hiện form sửa.
- Bước 4: chỉ thấy món, suất của Cơm Nhà; không tick được món của Bún Phở.

**Test tự động** cho phần "gọi thẳng server action" (không làm được bằng giao diện): `e2e/quan-dishes.spec.ts`, `e2e/quan-set-meals.spec.ts`.

- [ ] Đạt

#### D7. Nhận đơn / Đóng đơn theo khung giờ

Tiêu chí: P2.7, P1.10 (phần "bữa nào đang trong khung")

**Tiền đề:** Cửa sổ Q đăng nhập `comnha`; cửa sổ A đăng nhập quản trị; cửa sổ K mở trang chủ. Xem giờ hiện tại trên máy (giờ Việt Nam).

**Các bước:**
1. Cửa sổ Q: xem nút trên thanh trên cùng.
2. Bấm nút "Đóng đơn …".
3. Cửa sổ K: tải lại trang chủ và trang Cơm Nhà Nội Bài.
4. Cửa sổ Q: bấm "Nhận đơn …" (mở lại). Cửa sổ K: tải lại.
5. Cửa sổ A: tab "Khung giờ", sửa để giờ hiện tại nằm ngoài cả hai khung. Ví dụ đang 15:00 thì đặt trưa 00:00–09:00, tối 20:00–23:59; lưu.
6. Cửa sổ Q: tải lại trang.
7. Cửa sổ A: đặt lại khung demo (trưa 00:00–12:00, tối 12:00–23:59), lưu.

**Kết quả mong đợi:**
- Bước 1: trước 12:00 nút ghi "… đơn trưa", từ 12:00 ghi "… đơn tối" (bữa đúng theo giờ VN).
- Bước 2: nút đổi thành "Nhận đơn …".
- Bước 3: quán hiện "Quán chưa nhận đơn".
- Bước 4: nút lại thành "Đóng đơn …"; khách thấy "Đang nhận đơn".
- Bước 6: không có nút "Nhận đơn" nào.
- Giờ đóng được ghi vào CSDL nhưng không hiện trên giao diện; phần này do test tự động kiểm.

**Test tự động:** `e2e/quan-meal-toggle.spec.ts` (đóng ghi giờ đóng), `tests/shop-meal.test.ts`, `tests/time.test.ts` (giờ biên, qua 0h).

- [ ] Đạt

#### D8. Upload ảnh bị từ chối đúng

Tiêu chí: P2.9

**Tiền đề:** Cửa sổ Q đăng nhập `comnha`. Chuẩn bị: (a) một file văn bản đổi đuôi thành `.jpg` (ví dụ tạo `gia.txt` bằng Notepad rồi đổi tên thành `gia.jpg`); (b) một ảnh JPEG lớn hơn 5 MB (tốt nhất 5–6 MB); (c) hai ảnh hợp lệ khác nhau.

**Các bước:**
1. "Thêm món", điền tên, giá; ở "Ảnh món" chọn `gia.jpg` (nếu hộp chọn file chỉ hiện ảnh, chọn "All files"), bấm "Thêm món".
2. Làm lại với ảnh trên 5 MB.
3. Tạo hai món, mỗi món một ảnh hợp lệ; rồi sửa món thứ nhất, đổi ảnh khác.
4. Xem lại ảnh của món thứ hai.

**Kết quả mong đợi:**
- Bước 1: không lưu; báo "Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP." (dù đuôi là `.jpg`).
- Bước 2: không lưu; báo "Ảnh quá lớn, tối đa 5 MB." Nếu file lớn hơn nhiều (trên 6 MB), máy chủ có thể chặn sớm với báo lỗi chung; vẫn tính là đạt nếu món không được lưu.
- Bước 3–4: mỗi món giữ đúng ảnh của mình; đổi ảnh món này không làm đổi ảnh món kia (tên file ngẫu nhiên, không ghi đè).

**Test tự động:** `tests/upload.test.ts`.

- [ ] Đạt

### E. Khách đặt món

#### E1. Danh sách quán, số suất 7 ngày, quán bị khóa

Tiêu chí: P3.1

**Tiền đề:** Vừa làm mới dữ liệu (A3). Cửa sổ K mở trang chủ; cửa sổ A đăng nhập quản trị.

**Các bước:**
1. Cửa sổ K: xem từng quán.
2. Đặt một đơn 3 suất ở Bún Phở Sân Bay (số `0987654321`). Quay lại trang chủ, tải lại.
3. Hủy đơn đó ở `/tra-cuu` (xem F7, F8). Tải lại trang chủ.
4. Cửa sổ A: tab "Quán", ở "Bếp Xanh Healthy" bấm "Tạm khóa". Cửa sổ K: tải lại trang chủ.
5. Cửa sổ A: bấm "Mở khóa".

**Kết quả mong đợi:**
- Bước 1: mỗi quán có ảnh, tên, nhãn chủ đề, dòng "Đã bán 0 suất / 7 ngày", và "Đang nhận đơn" hoặc "Quán chưa nhận đơn".
- Bước 2: Bún Phở Sân Bay thành "Đã bán 3 suất / 7 ngày".
- Bước 3: về lại "Đã bán 0 suất / 7 ngày" (đơn hủy không tính).
- Bước 4: Bếp Xanh Healthy không còn trong danh sách.
- Bước 5: Bếp Xanh hiện lại.

Phần "theo giờ VN" và mốc 7 ngày do test tự động kiểm: `e2e/khach-shops.spec.ts`.

- [ ] Đạt

#### E2. Quán chưa mở hoặc đã đóng thì không đặt được

Tiêu chí: P3.2

**Tiền đề:** Cửa sổ Q đăng nhập `comnha`; cửa sổ K có giỏ ở Cơm Nhà Nội Bài.

**Các bước:**
1. Cửa sổ Q: bấm "Đóng đơn …".
2. Cửa sổ K: trang chủ, trang quán, rồi bấm "Đặt đơn".
3. Cửa sổ Q: bấm "Nhận đơn …" để mở lại.

**Kết quả mong đợi:**
- Bước 2: trang chủ và trang quán ghi "Quán chưa nhận đơn"; màn đặt đơn báo "Quán chưa nhận đơn lúc này nên chưa đặt được. Giỏ của bạn vẫn được giữ." Không tạo được đơn.
- Bước 3: đặt lại được.

**Test tự động** cho phần "gọi thẳng server action": `e2e/khach-order.spec.ts`.

- [ ] Đạt

#### E3. Tự chọn suất, nút +/−, giỏ nhiều suất

Tiêu chí: P3.3, P3.12 (phần "không có bước thanh toán")

**Tiền đề:** Cửa sổ K, trang Cơm Nhà Nội Bài (quán đang nhận đơn), giỏ trống.

**Các bước:**
1. Mục "Tự chọn suất": tick "Thịt kho trứng", "Rau muống xào tỏi", "Canh bí nấu tôm" (món lẻ không có giá), rồi chọn mức giá 40.000 đ.
2. Xem giá suất, bấm "Thêm vào giỏ".
3. Ở "Suất cá sốt", bấm nút "+" (Thêm một suất) cho đến khi ra 5 suất, bấm "Thêm vào giỏ".
4. Xem "Giỏ hàng" ở cuối trang; tải lại trang (F5).
5. Bấm "Đặt đơn", nhập số, tên, điểm giao, bấm "Tiếp tục", rồi bấm "Đặt đơn".

**Kết quả mong đợi:**
- Bước 2: giá suất 40.000 đ (đúng mức giá đã chọn, không cộng giá món).
- Bước 4: giỏ có 2 dòng: "Suất tự chọn: …" × 1 và "Suất cá sốt" × 5; "Tổng:" 290.000 đ (40.000 + 5 × 50.000). Tải lại vẫn còn.
- Bước 5: màn "Xác nhận đơn" liệt kê đủ suất và tổng tiền, ghi "Thanh toán khi nhận hàng."; không có bước thanh toán nào. Đặt xong hiện "Cảm ơn bạn đã đặt đơn!" và tổng 290.000 đ.

- [ ] Đạt

#### E4. Gộp đơn cùng số, cùng quán, cùng bữa

Tiêu chí: P3.4

**Tiền đề:** Đặt cạnh nhau cửa sổ Q (`comnha`, tab "Đơn") và cửa sổ K.

**Các bước:**
1. Cửa sổ K: đặt 1 "Suất thịt kho" ở Cơm Nhà, số `0901112223`, tên `An`. Ghi mã đơn.
2. Đặt tiếp 1 "Suất cá sốt" ở Cơm Nhà, cùng số, tên `Bình`, cùng điểm giao.
3. Đặt 1 suất ở Bún Phở Sân Bay, cùng số.
4. Cửa sổ Q: mở đơn của số đó ("Bấm để xem chi tiết").

**Kết quả mong đợi:**
- Bước 2: màn cảm ơn có cùng mã đơn và dòng "Lần đặt này được gộp vào đơn bạn đã đặt trước đó ở bữa này."; tổng 95.000 đ.
- Bước 3: mã đơn khác (quán khác thành đơn riêng).
- Bước 4: Cơm Nhà chỉ có một đơn cho số này, ghi "2 suất"; chi tiết có "1 × Suất thịt kho — An" và "1 × Suất cá sốt — Bình".
- Phần "khác bữa thành hai đơn" cần đổi bữa (mở bữa còn lại), không tiện test tay; do test tự động kiểm: `tests/order-place.test.ts`.

- [ ] Đạt

#### E5. Đơn đã Chuẩn bị ship thì đặt mới thành đơn riêng

Tiêu chí: P3.5

**Tiền đề:** Đã có đơn gộp ở E4 (Cơm Nhà, số `0901112223`).

**Các bước:**
1. Cửa sổ Q: ở đơn đó bấm nút lớn "Nhận làm", rồi "Làm xong" (đơn thành "Chuẩn bị ship").
2. Cửa sổ K: đặt thêm 1 suất ở Cơm Nhà, cùng số.

**Kết quả mong đợi:**
- Màn cảm ơn có mã đơn mới, không có dòng "được gộp".
- Cửa sổ Q: có 2 đơn của cùng số: đơn cũ "Chuẩn bị ship" và đơn mới "Đơn mới".
- Làm tiếp "Giao ship" (đơn thành "Ship") rồi đặt thêm: cũng ra đơn mới.

- [ ] Đạt

#### E6. Đổi điểm giao khi đặt thêm

Tiêu chí: P3.6

**Tiền đề:** Cửa sổ K; số `0933334444` chưa có đơn hôm nay ở Cơm Nhà.

**Các bước:**
1. Đặt 1 suất ở Cơm Nhà, số `0933334444`, điểm "Nhà ga T1 - Cổng nhân viên".
2. Đặt thêm 1 suất cùng số, chọn điểm "Nhà ga T2 - Sảnh đến".
3. Cửa sổ Q: xem đơn của số đó.

**Kết quả mong đợi:**
- Đơn được gộp (cùng mã).
- Thẻ đơn ghi "Giao: Nhà ga T2 - Sảnh đến" và có nhãn "Đổi điểm giao".

- [ ] Đạt

#### E7. Hai lần đặt song song cùng số

Tiêu chí: P3.7

**Tiền đề:** Hai cửa sổ khách (ví dụ cửa sổ K và một cửa sổ ẩn danh của trình duyệt khác), cùng ở màn "Xác nhận đơn" của Cơm Nhà, cùng số `0944445555`.

**Các bước:**
1. Bấm "Đặt đơn" ở hai cửa sổ gần như cùng lúc.
2. Cửa sổ Q: xem đơn của số đó.

**Kết quả mong đợi:**
- Hai màn cảm ơn có cùng một mã đơn; một bên có dòng "được gộp".
- Quán chỉ có một đơn cho số đó, đủ suất của cả hai lần.

Bấm tay khó trùng đúng thời điểm, nên tiêu chí này dựa vào **test tự động** có Postgres thật: `tests/order-place.pg.test.ts` ("hai lần đặt cùng số gửi song song chỉ tạo một đơn"). Bấm đúp một nút "Đặt đơn" cũng chỉ gửi một lần: `e2e/khach-order.spec.ts`.

- [ ] Đạt

#### E8. Giá do server tính, đổi giá không ảnh hưởng đơn cũ

Tiêu chí: P3.8

**Tiền đề:** Cửa sổ K có giỏ 1 "Suất cá sốt" (50.000 đ) ở Cơm Nhà.

**Các bước:**
1. Cửa sổ K: F12 > tab "Application" > "Local storage" > `http://localhost:3000`, chọn khóa bắt đầu bằng `cart:`. Trong giá trị, sửa `"unitPriceVnd":50000` thành `"unitPriceVnd":1000`. Tải lại trang.
2. Bấm "Đặt đơn", điền thông tin, "Tiếp tục", "Đặt đơn".
3. Cửa sổ Q: tab "Món" > "Suất mẫu", sửa giá "Suất cá sốt" thành 55.000 đ.
4. Cửa sổ Q: tab "Đơn", mở đơn vừa đặt. Cửa sổ K: tra cứu số đó ở `/tra-cuu`.
5. Cửa sổ Q: đặt lại giá 50.000 đ.

**Kết quả mong đợi:**
- Bước 1–2: giỏ và màn xác nhận có thể hiện giá đã sửa, nhưng màn cảm ơn ghi "Tổng tiền đơn: 50.000 đ" (giá lấy từ CSDL).
- Bước 4: đơn vẫn "Tổng: 50.000 đ" sau khi quán đổi giá.

**Test tự động:** `tests/order-place.pg.test.ts`.

- [ ] Đạt

#### E9. Món vừa hết hoặc quán vừa đóng lúc bấm Đặt

Tiêu chí: P3.9

**Tiền đề:** Cửa sổ K có giỏ gồm "Suất thịt kho" ở Cơm Nhà, đang ở màn "Xác nhận đơn" (chưa bấm "Đặt đơn"). Cửa sổ Q đăng nhập `comnha`.

**Các bước:**
1. Cửa sổ Q: "Báo hết" món "Thịt kho trứng".
2. Cửa sổ K: bấm "Đặt đơn".
3. Cửa sổ Q: "Làm đầy" lại; rồi bấm "Đóng đơn …".
4. Cửa sổ K: bấm "Đặt đơn" lần nữa.
5. Cửa sổ Q: bấm "Nhận đơn …" để mở lại.

**Kết quả mong đợi:**
- Bước 2: không tạo đơn; báo món đã hết hoặc ngừng bán, có nêu tên suất/món bị ảnh hưởng. Giỏ vẫn nguyên (quay lại trang quán vẫn thấy).
- Bước 4: không tạo đơn; báo quán chưa mở hoặc đã đóng nhận đơn. Giỏ vẫn nguyên.
- Cửa sổ Q: tab Đơn không có đơn mới nào.

**Test tự động:** `e2e/khach-order.spec.ts`, `tests/order-place.pg.test.ts`.

- [ ] Đạt

#### E10. Chuẩn hóa và kiểm số điện thoại

Tiêu chí: P3.10

**Tiền đề:** Cửa sổ K, màn đặt đơn của một quán có giỏ.

**Các bước:**
1. Ô "Số điện thoại" nhập `+84 912.345 678`, điền tên, điểm giao, bấm "Tiếp tục".
2. Bấm "Sửa thông tin", đổi số thành `12345`, bấm "Tiếp tục".
3. Mở `/tra-cuu`, nhập `0912 345 678`, bấm "Tra cứu".

**Kết quả mong đợi:**
- Bước 1: màn xác nhận ghi "Số điện thoại: 0912345678".
- Bước 2: không qua được; báo "Số điện thoại không hợp lệ. Vui lòng nhập 10 chữ số, bắt đầu bằng 0."
- Bước 3: tra được như số `0912345678`.

**Test tự động:** `tests/phone.test.ts`.

- [ ] Đạt

#### E11. Gợi ý số điện thoại

Tiêu chí: P3.11

**Tiền đề:** Số `0912345678` đã đặt ít nhất một đơn **trên chính trình duyệt của cửa sổ K** (ví dụ ở A2, điểm "Nhà ga T1 - Cổng nhân viên"). Cửa sổ K, màn đặt đơn của một quán có giỏ. Gợi ý lưu trong trình duyệt (localStorage), server không trả số của người khác.

**Các bước:**
1. Ô "Số điện thoại" gõ `091234` (6 chữ số), đợi 1–2 giây.
2. Gõ thêm `5` (thành `0912345`, 7 chữ số).
3. Chọn số `0912345678` trong mục "Số đã đặt trên máy này".
4. Đổi "Điểm giao" sang "Nhà ga T2 - Sảnh đến", đặt đơn.
5. Mở màn đặt đơn lần nữa, gõ lại `0912345`, chọn số đó.
6. Mở màn đặt đơn ở một trình duyệt khác (hoặc cửa sổ ẩn danh), gõ `0912345`.
7. Ở cửa sổ K, gõ `0912345`, bấm "Xóa" cạnh `0912345678`, tải lại trang rồi gõ lại.

**Kết quả mong đợi:**
- Bước 1: chưa có gợi ý.
- Bước 2: có gợi ý `0912345678` kèm "Giao lần trước: Nhà ga T1 - Cổng nhân viên"; không hiện tên khách; tối đa 5 gợi ý.
- Bước 3: ô số được điền, "Điểm giao" tự chọn "Nhà ga T1 - Cổng nhân viên".
- Bước 4: đổi được điểm giao trước khi đặt.
- Bước 5: điểm giao tự điền là "Nhà ga T2 - Sảnh đến".
- Bước 6: không có gợi ý (máy này chưa đặt số đó).
- Bước 7: số `0912345678` biến mất khỏi gợi ý, kể cả sau khi tải lại; các số khác (nếu có) còn nguyên.

- [ ] Đạt

### F. Xử lý đơn, chuông, tra cứu/sửa/hủy

#### F1. Hai cửa sổ: chuông kêu, đơn hiện trong vài giây

Tiêu chí: P5.3, P4.4 (phần đặt đơn)

**Tiền đề:** Máy có loa hoặc tai nghe, âm lượng bật. Cửa sổ Q (thường) đăng nhập `comnha`; cửa sổ K (ẩn danh) mở trang chủ. Đặt hai cửa sổ cạnh nhau.

**Các bước:**
1. Cửa sổ Q: bấm tab "Đơn". Đợi dòng trạng thái thành "Đang nhận đơn trực tiếp" (chấm xanh).
2. Bấm "Bật chuông" (trình duyệt chỉ cho phát tiếng sau khi bấm). Nghe một tiếng chuông thử; nút đổi thành "Chuông đã bật".
3. Ghi lại số trên tab "Đơn" (nếu có).
4. Cửa sổ K: vào Cơm Nhà Nội Bài, "Thêm vào giỏ" một suất, "Đặt đơn", nhập số mới `0977778888`, tên, điểm giao, "Tiếp tục", "Đặt đơn". Bắt đầu đếm giờ khi bấm.
5. Nhìn cửa sổ Q, KHÔNG bấm F5.

**Kết quả mong đợi:**
- Trong khoảng 5 giây: chuông kêu; đơn mới hiện trong danh sách với nhãn "Đơn mới" và nhãn đỏ "Mới"; số trên tab "Đơn" tăng 1. Trang không tải lại (vẫn giữ trạng thái "Chuông đã bật").
- Mở đơn ("Bấm để xem chi tiết") thì nhãn "Mới" mất và số đếm giảm.
- Nếu không nghe chuông: kiểm âm lượng Windows và tab không bị tắt tiếng. Khi trình duyệt chặn âm thanh, trang báo "Trình duyệt chưa cho phát chuông; đơn mới vẫn hiện nhãn Mới." và đơn vẫn phải hiện.
- Chuông chỉ kêu khi trang Đơn đang mở; mỗi lần tải lại trang phải bấm "Bật chuông" lại (giới hạn của trình duyệt, đúng thiết kế).

- [ ] Đạt

#### F2. Nút lớn đổi trạng thái đơn

Tiêu chí: P4.1

**Tiền đề:** Có một đơn "Đơn mới" ở tab Đơn của `comnha` (ví dụ từ F1). Cửa sổ K mở `/tra-cuu` với số của đơn đó.

**Các bước:** Bấm nút lớn của đơn lần lượt và đối chiếu bảng:

| Lần bấm | Nhãn nút trước khi bấm | Trạng thái sau khi bấm |
| --- | --- | --- |
| 0 (ban đầu) | Nhận làm | (Đơn mới) |
| 1 | Làm xong | Đang làm |
| 2 | Giao ship | Chuẩn bị ship |
| 3 | (không còn nút) | Ship |

Sau mỗi lần bấm, cửa sổ K bấm "Tra cứu" lại.

**Kết quả mong đợi:**
- Trạng thái và nhãn nút đúng bảng trên; ở "Ship" đơn không còn nút lớn.
- Trang tra cứu của khách hiện cùng trạng thái.

- [ ] Đạt

#### F3. Bấm hai nơi, đơn chỉ tiến một bước

Tiêu chí: P4.2

**Tiền đề:** Có một đơn "Đơn mới" của `comnha`. Mở tab "Đơn" của `comnha` ở hai cửa sổ khác profile (cửa sổ Q và cửa sổ A đăng nhập `comnha`), giống hai máy của quán.

**Các bước:**
1. Cửa sổ Q: bấm "Nhận làm".
2. Cửa sổ A (chưa tải lại, vẫn thấy nút "Nhận làm"): bấm "Nhận làm".

**Kết quả mong đợi:**
- Bước 2: báo "Đơn đã được đổi trạng thái ở nơi khác. Vui lòng tải lại để xem trạng thái mới."; đơn ở "Đang làm", không nhảy sang "Chuẩn bị ship".
- Không có nút nào để lùi trạng thái.

**Test tự động:** `tests/order-status.test.ts`, `tests/order-status.pg.test.ts` (10 lần bấm song song chỉ 1 lần thành công).

- [ ] Đạt

#### F4. Ship và Đã hủy nằm cuối danh sách

Tiêu chí: P4.3

**Tiền đề:** Tab Đơn của `comnha` có ít nhất 3 đơn ở bữa hiện tại.

**Các bước:**
1. Đưa đơn cũ nhất đến "Ship" (bấm nút lớn 3 lần).
2. Cửa sổ K: hủy một đơn khác ở `/tra-cuu` (F8 bước 6).
3. Cửa sổ Q: xem danh sách.

**Kết quả mong đợi:** Các đơn đang xử lý (Đơn mới, Đang làm, Chuẩn bị ship) ở trên; tiếp theo là đơn "Ship"; đơn "Đã hủy" ở cuối cùng.

- [ ] Đạt

#### F5. Mất kết nối rồi nối lại

Tiêu chí: P4.5

**Tiền đề:** Cửa sổ Q ở tab Đơn của `comnha`, trạng thái "Đang nhận đơn trực tiếp". Cửa sổ K ở trang Cơm Nhà.

**Các bước:**
1. Cửa sổ Q: F12 > tab "Network", ở ô "No throttling" chọn "Offline". (Chỉ tab quán mất mạng; cửa sổ K vẫn có mạng.)
2. Đợi đến khi cửa sổ Q hiện "Mất kết nối, đang nối lại…" (có thể mất tới khoảng 40 giây).
3. Cửa sổ K: đặt một đơn mới (số `0966667777`).
4. Cửa sổ Q: chọn lại "No throttling" (bật mạng). Không bấm F5.

**Kết quả mong đợi:**
- Sau bước 4, trong vài giây trạng thái về "Đang nhận đơn trực tiếp" và đơn đặt ở bước 3 hiện trong danh sách, kèm nhãn "Mới" và số đếm tăng.

Cách khác (nặng hơn): chạy `docker compose restart app` trong lúc cửa sổ Q mở tab Đơn; đợi app lên lại rồi đặt đơn.

**Test tự động:** `e2e/quan-live.spec.ts`.

- [ ] Đạt

#### F6. Quán A không thấy đơn của quán B

Tiêu chí: P4.6

**Tiền đề:** Cửa sổ Q đăng nhập `comnha` và cửa sổ A đăng nhập `bunpho`, cả hai mở tab "Đơn", đã bấm "Bật chuông".

**Các bước:**
1. Cửa sổ K: đặt một đơn ở Bún Phở Sân Bay.
2. Quan sát cả hai cửa sổ quán.

**Kết quả mong đợi:**
- Chỉ cửa sổ `bunpho` kêu chuông và hiện đơn; cửa sổ `comnha` không kêu, không có đơn đó, số đếm không đổi.
- Trên giao diện không có cách nào xem hay bấm nút đơn của quán khác.

**Test tự động** cho phần gọi thẳng API/server action: `e2e/quan-orders.spec.ts`, `e2e/quan-live.spec.ts`, `tests/order-events.test.ts`, `tests/quan-don-actions.test.ts`.

- [ ] Đạt

#### F7. Tra cứu đơn theo số

Tiêu chí: P4.7

**Tiền đề:** Số `0901112223` có đơn hôm nay ở Cơm Nhà và Bún Phở (E4).

**Các bước:**
1. Cửa sổ K: bấm "Tra cứu đơn" ở đầu trang (`/tra-cuu`), nhập `0901112223`, bấm "Tra cứu".
2. Nhập một số chưa đặt, ví dụ `0355556666`, tra cứu.
3. Nhìn thanh địa chỉ.

**Kết quả mong đợi:**
- Bước 1: liệt kê đơn hôm nay ở cả hai quán: tên quán, "Bữa trưa/Bữa tối · Mã …", trạng thái, các suất, "Tổng: …". Đơn ở "Đơn mới"/"Đang làm" có nút "Sửa đơn" và "Hủy đơn".
- Bước 2: "Hôm nay chưa có đơn nào của số này."; không thấy đơn của số khác.
- Bước 3: số điện thoại không nằm trên URL.
- Tra quá nhiều lần trong một phút sẽ báo "Bạn tra cứu quá nhanh. Vui lòng thử lại sau ít phút." (giới hạn theo IP, đúng thiết kế).

- [ ] Đạt

#### F8. Khách sửa đơn

Tiêu chí: P4.8, P4.4 (phần sửa và hủy)

**Tiền đề:** Có một đơn "Đơn mới" ở Cơm Nhà: 2 "Suất cá sốt" (100.000 đ), điểm "Nhà ga T1 - Cổng nhân viên", số `0922223333`. Cửa sổ Q mở tab Đơn của `comnha`, đã bật chuông; cửa sổ K ở `/tra-cuu`.

**Các bước:**
1. Cửa sổ K: tra số, bấm "Sửa đơn". Bấm "+" để thành 3 suất, đổi "Điểm giao" sang "Nhà ga T2 - Sảnh đến", bấm "Lưu thay đổi".
2. Cửa sổ Q: nhìn (không F5).
3. Cửa sổ Q: bấm "Nhận làm" (Đang làm). Cửa sổ K: tra lại, sửa còn 1 suất, lưu.
4. Cửa sổ Q: bấm "Làm xong" (Chuẩn bị ship). Cửa sổ K: tra lại.
5. Tạo thêm một đơn khác ở Cơm Nhà (số `0922224444`).
6. Cửa sổ K: tra số `0922224444`, bấm "Hủy đơn", "Xác nhận hủy".

**Kết quả mong đợi:**
- Bước 1: báo "Đã lưu thay đổi đơn …"; "Tổng: 150.000 đ".
- Bước 2: trong khoảng 5 giây chuông kêu; đơn có nhãn "Đã sửa", "Đổi điểm giao" và dòng "Khách sửa: …" nêu phần đổi (số suất 2 → 3, điểm giao, tổng tiền); số đếm tab tăng.
- Bước 3: sửa được ở "Đang làm"; tổng 50.000 đ; quán thấy cập nhật.
- Bước 4: đơn "Chuẩn bị ship" không còn nút "Sửa đơn" và "Hủy đơn".
- Bước 6: báo "Đã hủy đơn …"; cửa sổ Q trong vài giây thấy đơn "Đã hủy" nằm cuối danh sách, kèm dòng tóm tắt hủy; chuông kêu.
- Giá mỗi suất giữ như lúc đặt, kể cả khi quán đổi giá sau đó.

- [ ] Đạt

#### F9. Quán làm xong trong lúc khách đang sửa

Tiêu chí: P4.9

**Tiền đề:** Đơn "Đang làm" ở Cơm Nhà của số `0955556666`. Cửa sổ K tra số đó và bấm "Sửa đơn" (form sửa đang mở, chưa lưu).

**Các bước:**
1. Cửa sổ Q: bấm "Làm xong" ở đơn đó.
2. Cửa sổ K: đổi số lượng rồi bấm "Lưu thay đổi".
3. Làm lại với một đơn khác, nhưng ở bước 2 bấm "Hủy đơn", "Xác nhận hủy".

**Kết quả mong đợi:**
- Bước 2: không lưu; khách nhận thông báo tiếng Việt "Quán đã làm xong, không sửa được."; đơn vẫn "Chuẩn bị ship" với nội dung cũ.
- Bước 3: "Quán đã làm xong, không hủy được."
- Ngược lại, nếu khách hủy trước rồi quán mới bấm nút: quán nhận "Đơn đã bị hủy, không thể đổi trạng thái." hoặc báo trạng thái đã đổi ở nơi khác.

Trường hợp hai bên bấm đúng cùng một lúc do **test tự động** có Postgres thật kiểm: `tests/order-amend.pg.test.ts`.

- [ ] Đạt

#### F10. Đơn gộp nhiều người, sửa vẫn giữ tên

Tiêu chí: P4.10

**Tiền đề:** Đơn gộp ở Cơm Nhà có "Suất thịt kho — An" và "Suất cá sốt — Bình" (như E4, đơn còn ở "Đơn mới" hoặc "Đang làm").

**Các bước:**
1. Cửa sổ K: tra số, "Sửa đơn", bấm "Bỏ suất" ở "Suất thịt kho", lưu.
2. Cửa sổ Q: mở chi tiết đơn.
3. Cửa sổ K: "Sửa đơn", đổi "Tên người đặt" của suất còn lại thành `Bình Nguyễn`, lưu; xem lại ở cửa sổ Q.

**Kết quả mong đợi:**
- Bước 2: chỉ còn "1 × Suất cá sốt — Bình"; tóm tắt thay đổi ghi suất bị bỏ.
- Bước 3: suất hiện "— Bình Nguyễn"; tóm tắt ghi "Đổi tên Suất cá sốt: Bình → Bình Nguyễn".
- Bỏ hết suất thì đơn thành "Đã hủy" (form ghi "Bỏ hết suất thì đơn sẽ bị hủy.").

- [ ] Đạt

#### F11. Số điện thoại là liên kết gọi

Tiêu chí: P4.11

**Tiền đề:** Tab Đơn của quán có ít nhất một đơn.

**Các bước:**
1. Mở chi tiết đơn ("Bấm để xem chi tiết").
2. Rê chuột lên nút "Gọi 09…", nhìn góc dưới trái trình duyệt; hoặc chuột phải > "Copy link address" rồi dán ra Notepad.
3. Bấm nút.

**Kết quả mong đợi:**
- Liên kết có dạng `tel:0xxxxxxxxx`, đúng số của đơn.
- Trên máy tính, bấm vào sẽ mở hộp chọn ứng dụng gọi (ví dụ Phone Link) hoặc hỏi mở ứng dụng; trên điện thoại sẽ mở màn gọi (ngoài phạm vi plan này).

- [ ] Đạt

### G. Màn hình 360 px

#### G1. Màn hình 360 px

Tiêu chí: P1.12, P2.10, P3.12, P4.12 (phần 360 px, nút ≥44 px, không kéo ngang, chữ tiếng Việt)

**Tiền đề:** Bật chế độ thiết bị 360 × 740 như mục 1.4.

**Các bước:** Mở lần lượt các trang dưới đây. Ở mỗi trang, kéo hết trang, kiểm thanh cuộn ngang và đo vài nút chính.

| Plan | Trang | Nút cần đo |
| --- | --- | --- |
| P1 | `/dang-nhap` | "Đăng nhập" |
| P1 | `/admin/quan`, `/admin/quan/them` | menu quản trị, "Thêm quán mới", "Sửa", "Tạm khóa" |
| P1 | `/admin/tai-khoan`, `/admin/tai-khoan/them` | "Tạo tài khoản mới", "Đặt lại mật khẩu", "Khóa tài khoản" |
| P1 | `/admin/diem-giao` | "Lên", "Xuống", "Sửa", "Ẩn" |
| P1 | `/admin/khung-gio` | ô giờ, "Lưu khung giờ" |
| P2 | `/quan/mon`, `/quan/mon/them` | tab "Món"/"Đơn", "Nhận đơn…/Đóng đơn…", "Báo hết", "Sửa", "Ẩn món" |
| P2 | `/quan/mon/suat`, `/quan/mon/suat/them` | "Tạo suất", ô tick món, "Ẩn suất" |
| P3 | `/` (danh sách quán) | thẻ quán |
| P3 | `/quan/<mã quán>` (bấm vào một quán) | "+", "−", "Thêm vào giỏ", "Đặt đơn" |
| P3 | màn đặt đơn và màn xác nhận | "Tiếp tục", "Đặt đơn", "Sửa thông tin" |
| P4 | `/quan/don` | "Bữa trưa"/"Bữa tối", "Bật chuông", nút lớn, "Gọi …" |
| P4 | `/tra-cuu` | "Tra cứu", "Sửa đơn", "Hủy đơn", "Lưu thay đổi" |

**Kết quả mong đợi:**
- Không trang nào có thanh cuộn ngang hoặc chữ bị cắt.
- Các nút đo được cao ≥ 44 px.
- Toàn bộ chữ trên giao diện là tiếng Việt có dấu.

**Test tự động:** các e2e trong `e2e/` chạy ở viewport 360 × 740 (`playwright.config.ts`).

- [ ] Đạt

### H. Tài liệu

#### H1. Tài liệu này đủ tiêu chí

Tiêu chí: P5.6

**Tiền đề:** Có 5 issue plan #1, #26, #39, #56, #69.

**Các bước:**
1. Mở từng issue, đếm số tiêu chí nghiệm thu: #1 có 12, #26 có 10, #39 có 12, #56 có 12, #69 có 7.
2. Đối chiếu với bảng ở mục 2.

**Kết quả mong đợi:** Mỗi tiêu chí (tổng 53) có một dòng trong bảng ánh xạ, và mỗi dòng trỏ tới một mục kiểm thử có tiền đề, các bước, kết quả mong đợi và ô tick.

- [ ] Đạt

## 4. Ghi kết quả

Sau một đợt test, ghi lại:

- Ngày test, bản code (mã commit hoặc số PR mới nhất đã merge).
- Các mục chưa đạt, kèm hiện tượng và ảnh chụp màn hình nếu có.
- Nếu cần xem lỗi phía máy chủ: `docker compose logs app`.

Báo lỗi qua kênh PCP như bình thường; nêu mã mục (ví dụ "F5 chưa đạt") để dễ đối chiếu với tiêu chí.
