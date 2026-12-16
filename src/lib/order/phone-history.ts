// Số điện thoại đã đặt trên chính máy này, lưu trong localStorage (khóa `phones`).
// Gợi ý số chỉ lấy từ đây: server không trả số của người khác.
import { normalizePhone, validatePhone } from "@/lib/phone";

export const PHONE_HISTORY_KEY = "phones";
export const PHONE_HISTORY_VERSION = 1;
/** Giữ tối đa bấy nhiêu số, số đặt gần nhất đứng đầu. */
export const MAX_SAVED_PHONES = 5;
/** Gõ từ bấy nhiêu chữ số thì hiện gợi ý. */
export const SUGGEST_MIN_DIGITS = 7;

export interface SavedPhone {
  /** Số đã chuẩn hóa (10 chữ số, bắt đầu bằng 0). */
  phone: string;
  /** Điểm giao của lần đặt gần nhất bằng số này trên máy này. */
  deliveryPointId: string | null;
}

export type PhoneStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): PhoneStorage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    // Trình duyệt chặn localStorage (chế độ riêng tư, cookie bị tắt...).
    return null;
  }
}

function parseEntry(raw: unknown): SavedPhone | null {
  if (!raw || typeof raw !== "object") return null;
  const { phone, deliveryPointId } = raw as { phone?: unknown; deliveryPointId?: unknown };
  if (typeof phone !== "string") return null;
  const valid = validatePhone(phone);
  if (!valid.ok) return null;
  const point =
    typeof deliveryPointId === "string" && deliveryPointId.length > 0 && deliveryPointId.length <= 64
      ? deliveryPointId
      : null;
  return { phone: valid.phone, deliveryPointId: point };
}

/** Đọc danh sách số đã lưu; dữ liệu hỏng thì trả rỗng. Bỏ số trùng, giữ tối đa 5. */
export function loadPhoneHistory(storage: PhoneStorage | null = defaultStorage()): SavedPhone[] {
  if (!storage) return [];
  try {
    const text = storage.getItem(PHONE_HISTORY_KEY);
    if (!text) return [];
    const data: unknown = JSON.parse(text);
    if (!data || typeof data !== "object" || (data as { v?: unknown }).v !== PHONE_HISTORY_VERSION) {
      return [];
    }
    const items = (data as { phones?: unknown }).phones;
    if (!Array.isArray(items)) return [];
    const out: SavedPhone[] = [];
    for (const item of items) {
      const entry = parseEntry(item);
      if (!entry || out.some((e) => e.phone === entry.phone)) continue;
      out.push(entry);
      if (out.length >= MAX_SAVED_PHONES) break;
    }
    return out;
  } catch {
    return [];
  }
}

function save(list: SavedPhone[], storage: PhoneStorage | null): void {
  if (!storage) return;
  try {
    if (list.length === 0) storage.removeItem(PHONE_HISTORY_KEY);
    else storage.setItem(PHONE_HISTORY_KEY, JSON.stringify({ v: PHONE_HISTORY_VERSION, phones: list }));
  } catch {
    // Hết dung lượng hoặc bị chặn: gợi ý chỉ là tiện ích, bỏ qua.
  }
}

/**
 * Ghi số vừa đặt đơn thành công lên đầu danh sách (kèm điểm giao), bỏ bản cũ
 * của cùng số, giữ tối đa 5 số. Trả danh sách mới.
 */
export function rememberPhone(
  phone: string,
  deliveryPointId: string | null,
  storage: PhoneStorage | null = defaultStorage(),
): SavedPhone[] {
  const entry = parseEntry({ phone, deliveryPointId });
  const current = loadPhoneHistory(storage);
  if (!entry) return current;
  const next = [entry, ...current.filter((e) => e.phone !== entry.phone)].slice(0, MAX_SAVED_PHONES);
  save(next, storage);
  return next;
}

/** Xóa một số khỏi danh sách trên máy này. Trả danh sách mới. */
export function forgetPhone(phone: string, storage: PhoneStorage | null = defaultStorage()): SavedPhone[] {
  const target = normalizePhone(phone);
  const current = loadPhoneHistory(storage);
  const next = current.filter((e) => e.phone !== target);
  if (next.length !== current.length) save(next, storage);
  return next;
}

/** Số đã lưu bắt đầu bằng phần khách đang gõ (từ 7 chữ số trở lên). */
export function matchSavedPhones(list: SavedPhone[], input: string): SavedPhone[] {
  const prefix = normalizePhone(input);
  if (!/^\d+$/.test(prefix) || prefix.length < SUGGEST_MIN_DIGITS) return [];
  return list.filter((e) => e.phone.startsWith(prefix));
}
