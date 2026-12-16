// Phần thuần của màn đặt đơn (dùng được cả ở client lẫn server action, không import prisma).
import type { Cart } from "./cart";

/**
 * Một dòng gửi lên server: chỉ id, mức giá (suất tự chọn), số lượng và ghi chú;
 * giá do server tính lại từ DB. Món lẻ gửi `dishId` (giá lấy từ đơn giá món).
 */
export type OrderLinePayload =
  | { setMealId: string; quantity: number; note?: string }
  | { dishIds: string[]; priceTierId?: string; quantity: number; note?: string }
  | { dishId: string; quantity: number; note?: string };

export interface PlaceOrderPayload {
  shopId: string;
  customerName: string;
  phone: string;
  deliveryPointId: string;
  lines: OrderLinePayload[];
  /** Khóa chống đặt trùng: UUID mỗi lần bấm "Đặt đơn", giữ nguyên khi thử lại. */
  clientRequestId?: string;
}

export type PlaceOrderActionResult =
  | {
      ok: true;
      code: string;
      totalVnd: number;
      merged: boolean;
      /** true khi đơn chung của số này đã đủ 50 suất nên lần đặt thành đơn mới. */
      splitFromFull: boolean;
    }
  | { ok: false; code: string; message: string; itemNames: string[] };

export function cartToOrderLines(cart: Cart): OrderLinePayload[] {
  return cart.lines.map((line) => {
    const note = line.note ? { note: line.note } : {};
    if (line.kind === "set") return { setMealId: line.setMealId, quantity: line.quantity, ...note };
    if (line.kind === "item") return { dishId: line.dishId, quantity: line.quantity, ...note };
    return {
      dishIds: [...line.dishIds],
      ...(line.priceTierId ? { priceTierId: line.priceTierId } : {}),
      quantity: line.quantity,
      ...note,
    };
  });
}

/** Thông báo khi có món/suất vừa hết hoặc bị ẩn, kèm tên. */
export function unavailableItemsMessage(itemNames: readonly string[]): string {
  if (itemNames.length === 0) return "Có món đã hết hoặc không còn bán.";
  return `Món đã hết hoặc ngừng bán: ${itemNames.join(", ")}. Vui lòng bỏ món này khỏi giỏ rồi đặt lại.`;
}

/** Thêm tên món vào thông báo lỗi (nếu có), ví dụ món chưa có giá bán lẻ. */
export function withItemNames(message: string, itemNames: readonly string[]): string {
  if (itemNames.length === 0) return message;
  return `${message.replace(/\.$/, "")}: ${itemNames.join(", ")}.`;
}

export const PLACE_ORDER_GENERIC_ERROR = "Chưa gửi được đơn. Vui lòng thử lại.";

