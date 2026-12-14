import type { OrderStatus } from "@prisma/client";

/** Nhãn tiếng Việt cho trạng thái đơn (hiển thị cho khách). */
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: "Mới đặt",
  COOKING: "Đang nấu",
  READY: "Đã nấu xong",
  SHIPPED: "Đang giao",
  CANCELLED: "Đã hủy",
};

export function orderStatusLabel(status: OrderStatus): string {
  return ORDER_STATUS_LABELS[status] ?? String(status);
}
