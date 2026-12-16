import { DELIVERY_POINT_ERROR_MESSAGES } from "@/lib/delivery-points";

/**
 * Thông báo lỗi `?loi=` của trang quản trị.
 *
 * URL chỉ mang một mã cố định; câu tiếng Việt được tra trong bảng dưới đây.
 * Mã lạ (hoặc chữ tự do do người khác nhét vào URL) không hiển thị gì.
 */
export const ADMIN_FLASH_ERRORS = {
  "diem-giao": DELIVERY_POINT_ERROR_MESSAGES,
  quan: {
    "khong-tim-thay": "Không tìm thấy quán.",
  },
  "tai-khoan": {
    "khong-tim-thay": "Không tìm thấy tài khoản quán.",
  },
} as const satisfies Record<string, Readonly<Record<string, string>>>;

export type AdminFlashPage = keyof typeof ADMIN_FLASH_ERRORS;

export type AdminFlashErrorCode<P extends AdminFlashPage> =
  keyof (typeof ADMIN_FLASH_ERRORS)[P] & string;

/** Đường dẫn redirect về trang quản trị kèm mã lỗi cố định. */
export function adminErrorPath<P extends AdminFlashPage>(
  page: P,
  code: AdminFlashErrorCode<P>,
): string {
  return `/admin/${page}?loi=${encodeURIComponent(code)}`;
}

/** Tra câu tiếng Việt cho mã `loi`; trả `null` khi mã không có trong bảng. */
export function getAdminFlashError(
  page: AdminFlashPage,
  raw: string | string[] | null | undefined,
): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const code = value.trim();
  if (!code) return null;
  const table: Readonly<Record<string, string>> = ADMIN_FLASH_ERRORS[page];
  if (!Object.prototype.hasOwnProperty.call(table, code)) return null;
  return table[code] ?? null;
}
