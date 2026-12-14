"use server";

import { revalidatePath } from "next/cache";
import { runAdvanceOrderStatusAction, type AdvanceStatusResult } from "@/lib/order/status";
import { runMarkOrderSeenAction } from "@/lib/quan/orders";

/**
 * Đưa đơn của quán đang đăng nhập sang bước kế; shopId lấy từ session.
 * Bấm nút cũng tính là đã xem đơn.
 */
export async function advanceOrderStatusAction(
  orderId: string,
  seenStatus: string,
): Promise<AdvanceStatusResult> {
  const result = await runAdvanceOrderStatusAction({ orderId, seenStatus });
  if (result.ok || result.code === "STATUS_MISMATCH") {
    await runMarkOrderSeenAction(orderId);
    revalidatePath("/quan", "layout");
  }
  return result;
}

/** Quán mở đơn: đánh dấu thông báo của đơn đó là đã xem. */
export async function markOrderSeenAction(orderId: string): Promise<{ ok: boolean }> {
  const result = await runMarkOrderSeenAction(orderId);
  if (result.ok) {
    revalidatePath("/quan", "layout");
  }
  return result;
}
