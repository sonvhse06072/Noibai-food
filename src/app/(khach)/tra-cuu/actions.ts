"use server";

import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import { lookupOrdersByPhone, type LookupResult } from "@/lib/khach/lookup";
import {
  amendOrder,
  cancelOrder,
  type AmendOrderInput,
  type AmendResult,
  type CancelOrderInput,
} from "@/lib/order/amend";

export interface LookupFormState {
  phone: string;
  result: LookupResult | null;
}

export async function lookupOrdersAction(
  _prev: LookupFormState,
  formData: FormData,
): Promise<LookupFormState> {
  const raw = formData.get("sdt");
  const phone = typeof raw === "string" ? raw : "";
  const result = await lookupOrdersByPhone(phone, { ip: clientIp(await headers()) });
  return { phone, result };
}

/**
 * Khách sửa đơn hôm nay. Xác thực bằng số điện thoại phải khớp đơn; dùng chung
 * giới hạn theo IP với tra cứu. Mọi trường trong `input` đều được kiểm lại ở server.
 */
export async function amendOrderAction(input: AmendOrderInput): Promise<AmendResult> {
  return amendOrder(input, { ip: clientIp(await headers()) });
}

/** Khách hủy đơn hôm nay (cùng cách xác thực và giới hạn như sửa đơn). */
export async function cancelOrderAction(input: CancelOrderInput): Promise<AmendResult> {
  return cancelOrder(input, { ip: clientIp(await headers()) });
}
