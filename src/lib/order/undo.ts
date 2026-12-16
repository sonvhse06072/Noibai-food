import { OrderActor, OrderStatus, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { AuthError, requireSeller, type GuardDeps } from "@/lib/auth/guards";
import type { SessionDb } from "@/lib/auth/session";
import { publishShopEvent } from "./events";

/**
 * Quán hoàn tác lần đổi trạng thái gần nhất (Nhận làm, Làm xong, Giao ship,
 * Từ chối), đúng một bước. Chỉ cho khi cả ba điều kiện cùng đúng:
 *
 * - lần đổi gần nhất do quán làm (`statusChangedBy = SHOP`, còn `prevStatus`);
 * - chưa quá `UNDO_WINDOW_MS` (5 phút) kể từ `statusChangedAt`;
 * - đơn chưa bị đổi gì sau đó: `advanceOrderStatus`/`rejectOrder` đặt
 *   `updatedAt` đúng bằng `statusChangedAt`; khách sửa, hủy hoặc gộp đơn đều ghi
 *   bằng updateMany nên Prisma đổi `updatedAt`. Thêm `editedAt` cho chắc.
 *
 * Ghi bằng updateMany có điều kiện chính xác theo trạng thái, `prevStatus`,
 * `statusChangedAt` và `updatedAt` đã đọc: hai lần hoàn tác song song (hoặc
 * hoàn tác cùng lúc với khách sửa/gộp) chỉ một bên thắng. Sau khi hoàn tác,
 * `prevStatus` bị xóa nên không hoàn tác chuỗi được.
 *
 * Đơn quán từ chối (CANCELLED, `cancelledBy = SHOP`) hoàn tác được và bị xóa
 * `cancelledBy`, `cancelReason`. Đơn khách tự hủy thì không.
 */

export const UNDO_WINDOW_MS = 5 * 60 * 1000;

export type UndoStatusErrorCode =
  | "UNAUTHORIZED"
  | "INVALID_INPUT"
  | "ORDER_NOT_FOUND"
  | "CUSTOMER_CANCELLED"
  | "NOTHING_TO_UNDO"
  | "UNDO_EXPIRED"
  | "ORDER_CHANGED";

export const UNDO_STATUS_ERROR_MESSAGES: Record<UndoStatusErrorCode, string> = {
  UNAUTHORIZED: "Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.",
  INVALID_INPUT: "Yêu cầu không hợp lệ.",
  ORDER_NOT_FOUND: "Không tìm thấy đơn.",
  CUSTOMER_CANCELLED: "Đơn do khách tự hủy, không thể hoàn tác.",
  NOTHING_TO_UNDO: "Không có thao tác nào của quán để hoàn tác.",
  UNDO_EXPIRED: "Đã quá 5 phút, không thể hoàn tác.",
  ORDER_CHANGED:
    "Đơn đã được đổi sau đó (khách sửa, hủy hoặc đặt thêm), không thể hoàn tác. Vui lòng tải lại.",
};

export type UndoStatusResult =
  | { ok: true; orderId: string; from: OrderStatus; status: OrderStatus }
  | { ok: false; code: UndoStatusErrorCode; message: string };

function fail(code: UndoStatusErrorCode): UndoStatusResult {
  return { ok: false, code, message: UNDO_STATUS_ERROR_MESSAGES[code] };
}

export interface UndoStatusTx {
  order: Pick<PrismaClient["order"], "findFirst" | "updateMany">;
}

export interface UndoStatusDb {
  $transaction<T>(fn: (tx: UndoStatusTx) => Promise<T>): Promise<T>;
}

export interface UndoStatusInput {
  shopId: string;
  orderId: string;
}

export interface UndoStatusOptions {
  now?: () => Date;
}

const UNDO_SELECT = {
  id: true,
  status: true,
  prevStatus: true,
  statusChangedAt: true,
  statusChangedBy: true,
  cancelledBy: true,
  editedAt: true,
  updatedAt: true,
} as const;

interface UndoRow {
  id: string;
  status: OrderStatus;
  prevStatus: OrderStatus | null;
  statusChangedAt: Date | null;
  statusChangedBy: OrderActor | null;
  cancelledBy: OrderActor | null;
  editedAt: Date | null;
  updatedAt: Date;
}

/** Lý do không hoàn tác được, hoặc null khi được phép. */
function blockedCode(order: UndoRow, now: Date): UndoStatusErrorCode | null {
  if (order.status === OrderStatus.CANCELLED && order.cancelledBy !== OrderActor.SHOP) {
    return "CUSTOMER_CANCELLED";
  }
  if (order.statusChangedBy !== OrderActor.SHOP || !order.statusChangedAt) {
    return order.editedAt ? "ORDER_CHANGED" : "NOTHING_TO_UNDO";
  }
  const changedAt = order.statusChangedAt.getTime();
  if (
    order.updatedAt.getTime() !== changedAt ||
    (order.editedAt && order.editedAt.getTime() >= changedAt)
  ) {
    return "ORDER_CHANGED";
  }
  if (!order.prevStatus) return "NOTHING_TO_UNDO";
  if (now.getTime() - changedAt > UNDO_WINDOW_MS) return "UNDO_EXPIRED";
  return null;
}

export async function undoOrderStatus(
  db: UndoStatusDb,
  input: UndoStatusInput,
  options: UndoStatusOptions = {},
): Promise<UndoStatusResult> {
  const raw = (input ?? {}) as Partial<Record<keyof UndoStatusInput, unknown>>;
  if (
    typeof raw.shopId !== "string" ||
    !raw.shopId ||
    typeof raw.orderId !== "string" ||
    !raw.orderId
  ) {
    return fail("INVALID_INPUT");
  }
  const { shopId, orderId } = raw as { shopId: string; orderId: string };
  const now = options.now ?? (() => new Date());

  const load = (tx: UndoStatusTx) =>
    tx.order.findFirst({
      where: { id: orderId, shopId },
      select: UNDO_SELECT,
    }) as Promise<UndoRow | null>;

  const result = await db.$transaction(async (tx): Promise<UndoStatusResult> => {
    const order = await load(tx);
    if (!order) return fail("ORDER_NOT_FOUND");
    const at = now();
    const blocked = blockedCode(order, at);
    if (blocked) return fail(blocked);
    const prev = order.prevStatus as OrderStatus;
    const changedAt = order.statusChangedAt as Date;

    // Ghi chính xác theo dấu đã đọc: ai vừa hoàn tác, sửa, gộp hay đổi trạng
    // thái thì một trong các cột này đã khác, count = 0.
    const { count } = await tx.order.updateMany({
      where: {
        id: orderId,
        shopId,
        status: order.status,
        prevStatus: prev,
        statusChangedBy: OrderActor.SHOP,
        statusChangedAt: changedAt,
        updatedAt: changedAt,
      },
      data: {
        status: prev,
        prevStatus: null,
        statusChangedAt: at,
        statusChangedBy: OrderActor.SHOP,
        updatedAt: at,
        ...(order.status === OrderStatus.CANCELLED
          ? { cancelledBy: null, cancelReason: null }
          : {}),
      },
    });
    if (count !== 1) {
      const fresh = await load(tx);
      if (!fresh) return fail("ORDER_NOT_FOUND");
      return fail(blockedCode(fresh, at) ?? "ORDER_CHANGED");
    }
    return { ok: true as const, orderId, from: order.status, status: prev };
  });
  // Đã commit: các tab khác của cùng quán tải lại (không kêu chuông).
  if (result.ok) publishShopEvent(shopId, "ORDER_STATUS", orderId);
  return result;
}

export type UndoActionDeps = Omit<GuardDeps, "db" | "now"> & {
  db?: UndoStatusDb & SessionDb;
  now?: () => Date;
};

/** Thân server action: shop lấy từ session SELLER, không nhận từ client. */
export async function runUndoOrderStatusAction(
  input: { orderId: unknown },
  deps?: UndoActionDeps,
): Promise<UndoStatusResult> {
  let shopId: string;
  try {
    const session = await requireSeller(deps as GuardDeps | undefined);
    shopId = session.user.shopId;
  } catch (err) {
    if (err instanceof AuthError) return fail("UNAUTHORIZED");
    throw err;
  }
  const db = (deps?.db ?? prisma) as UndoStatusDb;
  return undoOrderStatus(
    db,
    { shopId, orderId: input.orderId as string },
    { now: deps?.now },
  );
}
