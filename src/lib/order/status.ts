import { OrderActor, OrderStatus, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { AuthError, requireSeller, type GuardDeps } from "@/lib/auth/guards";
import type { SessionDb } from "@/lib/auth/session";
import { publishShopEvent } from "./events";

/**
 * Quán chuyển trạng thái đơn đúng một bước: NEW → COOKING → READY → SHIPPED.
 * Client gửi kèm trạng thái đang thấy; lệch thì từ chối. Kiểm tra shopId và
 * trạng thái nằm trong transaction, và ghi bằng so-sánh-rồi-ghi (updateMany
 * có điều kiện status) nên hai lần bấm song song chỉ một lần thành công.
 *
 * Với gộp đơn (`place.ts`): lần gộp cũng ghi bằng updateMany có điều kiện
 * `status in MERGEABLE_STATUSES`. Cả hai cùng tranh khóa dòng đơn, Postgres kiểm
 * lại WHERE sau khi chờ khóa: gộp trước thì lệnh đổi trạng thái chờ gộp commit
 * (món thêm nằm trong đơn trước khi chuyển); đổi trạng thái trước thì gộp được
 * count = 0 và món thêm thành đơn mới. Không món nào vào đơn đã READY.
 *
 * Mỗi lần chuyển ghi dấu hoàn tác (`prevStatus`, `statusChangedAt`,
 * `statusChangedBy = SHOP`) và đặt `updatedAt` đúng bằng `statusChangedAt`. Mọi
 * lần ghi sau đó (khách sửa/hủy, gộp đơn) làm `updatedAt` đổi, nên `undo.ts`
 * biết đơn đã bị đổi sau lần chuyển này.
 */

export const NEXT_STATUS: Readonly<Partial<Record<OrderStatus, OrderStatus>>> =
  {
    [OrderStatus.NEW]: OrderStatus.COOKING,
    [OrderStatus.COOKING]: OrderStatus.READY,
    [OrderStatus.READY]: OrderStatus.SHIPPED,
  };

export function nextStatus(status: OrderStatus): OrderStatus | null {
  return NEXT_STATUS[status] ?? null;
}

export const STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: "Đơn mới",
  COOKING: "Đang làm",
  READY: "Chuẩn bị ship",
  SHIPPED: "Ship",
  CANCELLED: "Đã hủy",
};

/** Nhãn nút lớn: hành động đưa đơn từ trạng thái này sang bước kế. */
export const ADVANCE_BUTTON_LABELS: Readonly<
  Partial<Record<OrderStatus, string>>
> = {
  NEW: "Nhận làm",
  COOKING: "Làm xong",
  READY: "Giao ship",
};

export function advanceButtonLabel(status: OrderStatus): string | null {
  return ADVANCE_BUTTON_LABELS[status] ?? null;
}

export type AdvanceStatusErrorCode =
  | "UNAUTHORIZED"
  | "INVALID_INPUT"
  | "ORDER_NOT_FOUND"
  | "STATUS_MISMATCH"
  | "ORDER_CANCELLED"
  | "ORDER_FINISHED";

export const ADVANCE_STATUS_ERROR_MESSAGES: Record<
  AdvanceStatusErrorCode,
  string
> = {
  UNAUTHORIZED: "Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.",
  INVALID_INPUT: "Yêu cầu không hợp lệ.",
  ORDER_NOT_FOUND: "Không tìm thấy đơn.",
  STATUS_MISMATCH:
    "Đơn đã được đổi trạng thái ở nơi khác. Vui lòng tải lại để xem trạng thái mới.",
  ORDER_CANCELLED: "Đơn đã bị hủy, không thể đổi trạng thái.",
  ORDER_FINISHED: "Đơn đã chuyển ship, không thể đổi trạng thái.",
};

export type AdvanceStatusResult =
  | { ok: true; orderId: string; from: OrderStatus; status: OrderStatus }
  | { ok: false; code: AdvanceStatusErrorCode; message: string };

function fail(code: AdvanceStatusErrorCode): AdvanceStatusResult {
  return { ok: false, code, message: ADVANCE_STATUS_ERROR_MESSAGES[code] };
}

export interface AdvanceStatusTx {
  order: Pick<PrismaClient["order"], "findFirst" | "updateMany">;
}

export interface AdvanceStatusDb {
  $transaction<T>(fn: (tx: AdvanceStatusTx) => Promise<T>): Promise<T>;
}

export interface AdvanceStatusInput {
  shopId: string;
  orderId: string;
  seenStatus: OrderStatus;
}

const STATUSES = new Set<string>(Object.values(OrderStatus));

export interface AdvanceStatusOptions {
  now?: () => Date;
}

export async function advanceOrderStatus(
  db: AdvanceStatusDb,
  input: AdvanceStatusInput,
  options: AdvanceStatusOptions = {},
): Promise<AdvanceStatusResult> {
  const raw = (input ?? {}) as Partial<
    Record<keyof AdvanceStatusInput, unknown>
  >;
  if (
    typeof raw.shopId !== "string" ||
    !raw.shopId ||
    typeof raw.orderId !== "string" ||
    !raw.orderId ||
    typeof raw.seenStatus !== "string" ||
    !STATUSES.has(raw.seenStatus)
  ) {
    return fail("INVALID_INPUT");
  }
  const { shopId, orderId } = raw as { shopId: string; orderId: string };
  const seenStatus = raw.seenStatus as OrderStatus;
  const now = options.now ?? (() => new Date());

  const result = await db.$transaction(async (tx): Promise<AdvanceStatusResult> => {
    const order = await tx.order.findFirst({
      where: { id: orderId, shopId },
      select: { id: true, status: true },
    });
    if (!order) return fail("ORDER_NOT_FOUND");
    if (order.status === OrderStatus.CANCELLED) return fail("ORDER_CANCELLED");
    if (order.status === OrderStatus.SHIPPED) {
      return seenStatus === OrderStatus.SHIPPED
        ? fail("ORDER_FINISHED")
        : fail("STATUS_MISMATCH");
    }
    if (order.status !== seenStatus) return fail("STATUS_MISMATCH");
    const next = nextStatus(order.status);
    if (!next) return fail("INVALID_INPUT");

    // Điều kiện status trong WHERE: nếu ai đó vừa đổi, count = 0.
    const changedAt = now();
    const { count } = await tx.order.updateMany({
      where: { id: orderId, shopId, status: order.status },
      data: {
        status: next,
        prevStatus: order.status,
        statusChangedAt: changedAt,
        statusChangedBy: OrderActor.SHOP,
        updatedAt: changedAt,
      },
    });
    if (count !== 1) return fail("STATUS_MISMATCH");
    return { ok: true as const, orderId, from: order.status, status: next };
  });
  // Đã commit: báo cho các máy khác của cùng quán đang mở trang Đơn (SSE).
  if (result.ok) publishShopEvent(shopId, "ORDER_STATUS", orderId);
  return result;
}

export type AdvanceActionDeps = Omit<GuardDeps, "db" | "now"> & {
  db?: AdvanceStatusDb & SessionDb;
  now?: () => Date;
};

/** Thân server action: shop lấy từ session SELLER, không nhận từ client. */
export async function runAdvanceOrderStatusAction(
  input: { orderId: unknown; seenStatus: unknown },
  deps?: AdvanceActionDeps,
): Promise<AdvanceStatusResult> {
  let shopId: string;
  try {
    const session = await requireSeller(deps as GuardDeps | undefined);
    shopId = session.user.shopId;
  } catch (err) {
    if (err instanceof AuthError) return fail("UNAUTHORIZED");
    throw err;
  }
  const db = (deps?.db ?? prisma) as AdvanceStatusDb;
  return advanceOrderStatus(
    db,
    {
      shopId,
      orderId: input.orderId as string,
      seenStatus: input.seenStatus as OrderStatus,
    },
    { now: deps?.now },
  );
}
