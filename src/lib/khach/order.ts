// Phần thuần của màn đặt đơn (dùng được cả ở client lẫn server action, không import prisma).
import type { Cart } from "./cart";

/** Một dòng gửi lên server: chỉ id và số lượng; giá do server tính lại từ DB. */
export type OrderLinePayload =
  | { setMealId: string; quantity: number }
  | { dishIds: string[]; quantity: number };

export interface PlaceOrderPayload {
  shopId: string;
  customerName: string;
  phone: string;
  deliveryPointId: string;
  lines: OrderLinePayload[];
}

export type PlaceOrderActionResult =
  | { ok: true; code: string; totalVnd: number; merged: boolean }
  | { ok: false; code: string; message: string; itemNames: string[] };

/** Gõ từ bấy nhiêu chữ số thì gọi gợi ý (khớp MIN_SUGGEST_DIGITS của server). */
export const SUGGEST_MIN_DIGITS = 7;

export function cartToOrderLines(cart: Cart): OrderLinePayload[] {
  return cart.lines.map((line) =>
    line.kind === "set"
      ? { setMealId: line.setMealId, quantity: line.quantity }
      : { dishIds: [...line.dishIds], quantity: line.quantity },
  );
}

/** Thông báo khi có món/suất vừa hết hoặc bị ẩn, kèm tên. */
export function unavailableItemsMessage(itemNames: readonly string[]): string {
  if (itemNames.length === 0) return "Có món đã hết hoặc không còn bán.";
  return `Món đã hết hoặc ngừng bán: ${itemNames.join(", ")}. Vui lòng bỏ món này khỏi giỏ rồi đặt lại.`;
}

export const PLACE_ORDER_GENERIC_ERROR = "Chưa gửi được đơn. Vui lòng thử lại.";

