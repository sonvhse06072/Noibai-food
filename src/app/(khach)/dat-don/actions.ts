"use server";

import type { RepriceResult } from "@/lib/khach/cart";
import { checkCartPrices } from "@/lib/khach/cart-prices";
import {
  PLACE_ORDER_GENERIC_ERROR,
  unavailableItemsMessage,
  withItemNames,
  type PlaceOrderActionResult,
  type PlaceOrderPayload,
} from "@/lib/khach/order";
import { placeOrder, placeOrderErrorLog, PLACE_ORDER_ERROR_MESSAGES } from "@/lib/order/place";
import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import { ipSlotTaker } from "@/lib/order/place-limit";
import { validatePhone } from "@/lib/phone";

export type CheckCartPricesResult =
  | ({ ok: true } & RepriceResult)
  | { ok: false; message: string };

/**
 * Tính lại giá giỏ theo DB trước khi hiện màn xác nhận (chỉ đọc, không ghi gì).
 * Đây chỉ là bước hiển thị: khi đặt đơn, `placeOrder` vẫn tính lại giá từ DB.
 */
export async function checkCartPricesAction(
  shopId: string,
  cart: unknown,
): Promise<CheckCartPricesResult> {
  try {
    const result = await checkCartPrices(String(shopId ?? ""), cart);
    if (!result) return { ok: false, message: "Không tìm thấy quán." };
    return { ok: true, ...result };
  } catch (err) {
    console.error("checkCartPricesAction failed", err);
    return { ok: false, message: "Chưa kiểm được giá mới nhất. Vui lòng thử lại." };
  }
}

/**
 * Gửi đơn của khách. Không tin dữ liệu từ client: số điện thoại được kiểm lại,
 * giá (suất mẫu, mức giá của suất tự chọn, đơn giá món lẻ), kiểu bán của quán,
 * ghi chú (≤200 ký tự) và trạng thái quán/món do `placeOrder` kiểm trong transaction.
 * Gửi lại cùng `clientRequestId` thì nhận lại kết quả lần trước, không đặt thêm.
 */
export async function placeOrderAction(raw: PlaceOrderPayload): Promise<PlaceOrderActionResult> {
  const input = (raw && typeof raw === "object" ? raw : {}) as Partial<PlaceOrderPayload>;
  const phone = validatePhone(typeof input.phone === "string" ? input.phone : "");
  if (!phone.ok) return { ok: false, code: phone.code, message: phone.message, itemNames: [] };

  try {
    const ip = clientIp(await headers());
    const result = await placeOrder({
      shopId: input.shopId as string,
      customerName: input.customerName as string,
      phone: phone.phone,
      deliveryPointId: input.deliveryPointId as string,
      lines: input.lines as PlaceOrderPayload["lines"],
      clientRequestId: input.clientRequestId,
    }, { takeIpSlot: ipSlotTaker(ip) });
    if (result.ok) {
      return {
        ok: true,
        code: result.code,
        totalVnd: result.totalVnd,
        merged: result.merged,
        splitFromFull: result.splitFromFull,
      };
    }
    const message =
      result.code === "ITEM_UNAVAILABLE"
        ? unavailableItemsMessage(result.itemNames)
        : result.code === "PRICE_TIER_LIMIT"
          ? result.message
          : withItemNames(PLACE_ORDER_ERROR_MESSAGES[result.code], result.itemNames);
    return { ok: false, code: result.code, message, itemNames: result.itemNames };
  } catch (err) {
    // Chỉ tên lỗi và mã lỗi: không in số điện thoại hay tên khách.
    console.error("placeOrderAction failed", placeOrderErrorLog(err));
    return { ok: false, code: "SERVER_ERROR", message: PLACE_ORDER_GENERIC_ERROR, itemNames: [] };
  }
}
