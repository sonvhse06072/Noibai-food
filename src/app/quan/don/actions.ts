"use server";

import { revalidatePath } from "next/cache";
import { runAdvanceOrderStatusAction, type AdvanceStatusResult } from "@/lib/order/status";

/** Đưa đơn của quán đang đăng nhập sang bước kế; shopId lấy từ session. */
export async function advanceOrderStatusAction(
  orderId: string,
  seenStatus: string,
): Promise<AdvanceStatusResult> {
  const result = await runAdvanceOrderStatusAction({ orderId, seenStatus });
  revalidatePath("/quan/don");
  return result;
}
