"use server";

import { revalidatePath } from "next/cache";
import { runAdvanceOrderStatusAction, type AdvanceStatusResult } from "@/lib/order/status";
import { runMarkOrderSeenAction } from "@/lib/quan/orders";

/**
 * Đưa đơn của quán đang đăng nhập sang bước kế; shopId lấy từ session.
 * Bấm nút cũng tính là đã xem đơn, nhưng chỉ các thông báo `seenNotificationIds`
 * đã hiện trên trang lúc tải: lần gộp/sửa đơn đến sau vẫn còn chấm "mới".
 */
export async function advanceOrderStatusAction(
  orderId: string,
  seenStatus: string,
  seenNotificationIds: string[] = [],
): Promise<AdvanceStatusResult> {
  const result = await runAdvanceOrderStatusAction({ orderId, seenStatus });
  if (result.ok || result.code === "STATUS_MISMATCH") {
    await runMarkOrderSeenAction(orderId, seenNotificationIds);
    revalidatePath("/quan", "layout");
  }
  return result;
}

/** Quán mở đơn: đánh dấu các thông báo đã hiện trên trang của đơn đó là đã xem. */
export async function markOrderSeenAction(
  orderId: string,
  seenNotificationIds: string[] = [],
): Promise<{ ok: boolean }> {
  const result = await runMarkOrderSeenAction(orderId, seenNotificationIds);
  if (result.ok) {
    revalidatePath("/quan", "layout");
  }
  return result;
}
