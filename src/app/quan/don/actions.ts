"use server";

import { revalidatePath } from "next/cache";
import { runAdvanceOrderStatusAction, type AdvanceStatusResult } from "@/lib/order/status";
import {
  runRejectOrderAction,
  type RejectOrderErrorCode,
  type RejectOrderResult,
} from "@/lib/order/reject";
import {
  runUndoOrderStatusAction,
  type UndoStatusErrorCode,
  type UndoStatusResult,
} from "@/lib/order/undo";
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

/** Lỗi do đơn đã đổi ở nơi khác: trang cần tải lại để thấy trạng thái mới. */
const REJECT_STALE_CODES: readonly RejectOrderErrorCode[] = [
  "STATUS_MISMATCH",
  "ORDER_CANCELLED",
  "ORDER_READY",
  "ORDER_SHIPPED",
];

/**
 * Quán từ chối đơn (NEW/COOKING → CANCELLED) với lý do trong danh sách, hoặc
 * "Khác" kèm văn bản tối đa 100 ký tự. shopId lấy từ session SELLER; đơn của
 * quán khác trả ORDER_NOT_FOUND. Từ chối cũng tính là đã xem đơn.
 */
export async function rejectOrderAction(
  orderId: string,
  reason: string,
  otherText?: string,
  seenNotificationIds: string[] = [],
): Promise<RejectOrderResult> {
  const result = await runRejectOrderAction({ orderId, reason, otherText });
  if (result.ok || REJECT_STALE_CODES.includes(result.code)) {
    await runMarkOrderSeenAction(orderId, seenNotificationIds);
    revalidatePath("/quan", "layout");
  }
  return result;
}

/** Lỗi do đơn đã đổi từ lúc tải trang: trang cần tải lại để thấy trạng thái mới. */
const UNDO_STALE_CODES: readonly UndoStatusErrorCode[] = [
  "ORDER_CHANGED",
  "CUSTOMER_CANCELLED",
  "NOTHING_TO_UNDO",
  "UNDO_EXPIRED",
];

/**
 * Quán hoàn tác lần đổi trạng thái gần nhất của đơn (một bước, trong 5 phút).
 * shopId lấy từ session SELLER; đơn của quán khác trả ORDER_NOT_FOUND.
 */
export async function undoOrderAction(orderId: string): Promise<UndoStatusResult> {
  const result = await runUndoOrderStatusAction({ orderId });
  if (result.ok || UNDO_STALE_CODES.includes(result.code)) {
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
