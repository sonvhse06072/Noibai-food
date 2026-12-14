/** Fixed error codes; the UI may map them to its own messages. */
export type PhoneErrorCode = "INVALID_PHONE";

export const PHONE_ERROR_MESSAGES: Record<PhoneErrorCode, string> = {
  INVALID_PHONE: "Số điện thoại không hợp lệ. Vui lòng nhập 10 chữ số, bắt đầu bằng 0.",
};

export type PhoneResult =
  | { ok: true; phone: string }
  | { ok: false; code: PhoneErrorCode; message: string };

/** Strip spaces, dots and dashes; turn a +84 / 84 prefix into 0. */
export function normalizePhone(raw: string): string {
  const s = String(raw ?? "").replace(/[\s.\-]/g, "");
  if (s.startsWith("+84")) return "0" + s.slice(3);
  if (s.startsWith("84")) return "0" + s.slice(2);
  return s;
}

export function validatePhone(raw: string): PhoneResult {
  const phone = normalizePhone(raw);
  if (/^0\d{9}$/.test(phone)) return { ok: true, phone };
  return { ok: false, code: "INVALID_PHONE", message: PHONE_ERROR_MESSAGES.INVALID_PHONE };
}
