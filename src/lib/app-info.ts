export const APP_NAME = "Nội Bài Food";
export const APP_TAGLINE = "Ẩm thực nhanh gọn khu vực sân bay Nội Bài";
export const APP_DESCRIPTION =
  "Xem quán và thực đơn cơm trưa, cơm tối quanh khu vực sân bay Nội Bài.";

/** Màu chủ đạo (amber-700): thanh trình duyệt, manifest PWA, icon. */
export const THEME_COLOR = "#b45309";

/** Đường dẫn không cho máy tìm kiếm lập chỉ mục (robots.txt + thẻ `noindex`). */
export const NOINDEX_PATHS = ["/admin", "/quan/mon", "/quan/don", "/quan/qr", "/dang-nhap"] as const;

/** Metadata `robots` cho các trang trong NOINDEX_PATHS. */
export const NOINDEX_ROBOTS = { index: false, follow: false } as const;
