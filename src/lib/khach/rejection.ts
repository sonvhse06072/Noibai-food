import type { OrderActor, OrderStatus } from "@prisma/client";

export const SHOP_REJECTED_LABEL = "Quán đã từ chối đơn";

/** Câu và lý do hiện cho khách khi quán từ chối đơn; null với mọi đơn khác. */
export function shopRejection(o: {
  status: OrderStatus;
  cancelledBy: OrderActor | null;
  cancelReason: string | null;
}): { label: string; reason: string | null } | null {
  if (o.status !== "CANCELLED" || o.cancelledBy !== "SHOP") return null;
  const reason = o.cancelReason?.trim();
  return { label: SHOP_REJECTED_LABEL, reason: reason ? reason : null };
}
