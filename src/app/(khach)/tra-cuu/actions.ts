"use server";

import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import { listActiveDeliveryPoints } from "@/lib/delivery-points";
import { lookupOrdersByPhone, type LookupResult } from "@/lib/khach/lookup";
import {
  amendOrder,
  cancelOrder,
  type AmendOrderInput,
  type AmendResult,
  type CancelOrderInput,
} from "@/lib/order/amend";

export interface LookupDeliveryPoint {
  id: string;
  name: string;
}

export interface LookupFormState {
  phone: string;
  result: LookupResult | null;
  /** Điểm giao đang mở, chỉ tải khi có đơn còn sửa được. */
  deliveryPoints: LookupDeliveryPoint[];
}

/** Sau khi sửa/hủy thành công: đơn hôm nay đọc lại từ server. */
export interface ChangeOrderResponse {
  result: AmendResult;
  lookup: LookupResult | null;
}

async function deliveryPointsFor(result: LookupResult): Promise<LookupDeliveryPoint[]> {
  if (!result.ok || !result.orders.some((o) => o.editable)) return [];
  const points = await listActiveDeliveryPoints();
  return points.map((p) => ({ id: p.id, name: p.name }));
}

export async function lookupOrdersAction(
  _prev: LookupFormState,
  formData: FormData,
): Promise<LookupFormState> {
  const raw = formData.get("sdt");
  const phone = typeof raw === "string" ? raw : "";
  const result = await lookupOrdersByPhone(phone, { ip: clientIp(await headers()) });
  return { phone, result, deliveryPoints: await deliveryPointsFor(result) };
}

/** Không đếm thêm: lần sửa/hủy vừa rồi đã lấy một lượt của giới hạn theo IP. */
const alreadyCounted = { take: () => true };

async function reload(result: AmendResult, phone: string): Promise<ChangeOrderResponse> {
  if (!result.ok) return { result, lookup: null };
  const lookup = await lookupOrdersByPhone(phone, { limiter: alreadyCounted });
  return { result, lookup };
}

/**
 * Khách sửa đơn hôm nay. Xác thực bằng số điện thoại phải khớp đơn; dùng chung
 * giới hạn theo IP với tra cứu. Mọi trường trong `input` đều được kiểm lại ở server:
 * ghi chú từng suất (≤200 ký tự) và mức giá của suất tự chọn (`priceTierId` phải
 * thuộc quán, chưa bị xóa). Giá do client gửi lên không được dùng; suất không đổi
 * mức giá giữ giá đã chụp lúc đặt. Dòng món lẻ chỉ tăng được khi món còn bán và
 * đơn giá món vẫn bằng giá đã chụp (khác thì RETAIL_PRICE_CHANGED); dòng thuộc kiểu
 * bán quán không còn dùng chỉ giảm, bỏ, sửa ghi chú (SALE_MODE_RETIRED).
 */
export async function amendOrderAction(input: AmendOrderInput): Promise<AmendResult> {
  return amendOrder(input, { ip: clientIp(await headers()) });
}

/** Khách hủy đơn hôm nay (cùng cách xác thực và giới hạn như sửa đơn). */
export async function cancelOrderAction(input: CancelOrderInput): Promise<AmendResult> {
  return cancelOrder(input, { ip: clientIp(await headers()) });
}

/** Sửa đơn từ trang tra cứu; thành công thì trả kèm danh sách đơn mới. */
export async function amendFromLookupAction(input: AmendOrderInput): Promise<ChangeOrderResponse> {
  const result = await amendOrderAction(input);
  return reload(result, typeof input?.phone === "string" ? input.phone : "");
}

/** Hủy đơn từ trang tra cứu; thành công thì trả kèm danh sách đơn mới. */
export async function cancelFromLookupAction(input: CancelOrderInput): Promise<ChangeOrderResponse> {
  const result = await cancelOrderAction(input);
  return reload(result, typeof input?.phone === "string" ? input.phone : "");
}
