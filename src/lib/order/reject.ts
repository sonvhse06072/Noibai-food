import { OrderActor, OrderStatus, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { AuthError, requireSeller, type GuardDeps } from "@/lib/auth/guards";
import type { SessionDb } from "@/lib/auth/session";
import { publishShopEvent } from "./events";

/**
 * Quán từ chối đơn: đơn NEW hoặc COOKING thành CANCELLED, ghi người hủy là quán
 * và lý do. Giống `advanceOrderStatus`, kiểm tra shopId và trạng thái nằm trong
 * transaction và ghi bằng updateMany có điều kiện trạng thái cũ, nên hai lần
 * từ chối song song (hoặc từ chối cùng lúc với Nhận làm/Làm xong) chỉ một lần
 * thành công.
 *
 * Với gộp đơn (`place.ts`): đơn CANCELLED không nằm trong MERGEABLE_STATUSES,
 * nên lần đặt sau cùng số điện thoại tạo đơn mới.
 */

/** Lý do có sẵn. "Khác" cần kèm văn bản. */
export const REJECT_REASONS = [
  "Hết món",
  "Quán quá tải",
  "Đơn trùng hoặc không thật",
] as const;
export const REJECT_REASON_OTHER = "Khác";
export const REJECT_OTHER_MAX_LENGTH = 100;

export type RejectReason =
  | (typeof REJECT_REASONS)[number]
  | typeof REJECT_REASON_OTHER;

/** Trạng thái quán còn từ chối được: chưa làm xong. */
export const REJECTABLE_STATUSES: readonly OrderStatus[] = [
  OrderStatus.NEW,
  OrderStatus.COOKING,
];

export type RejectOrderErrorCode =
  | "UNAUTHORIZED"
  | "INVALID_INPUT"
  | "INVALID_REASON"
  | "OTHER_TEXT_REQUIRED"
  | "OTHER_TEXT_TOO_LONG"
  | "ORDER_NOT_FOUND"
  | "ORDER_CANCELLED"
  | "ORDER_READY"
  | "ORDER_SHIPPED"
  | "STATUS_MISMATCH";

export const REJECT_ORDER_ERROR_MESSAGES: Record<RejectOrderErrorCode, string> =
  {
    UNAUTHORIZED: "Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.",
    INVALID_INPUT: "Yêu cầu không hợp lệ.",
    INVALID_REASON: "Vui lòng chọn lý do từ chối.",
    OTHER_TEXT_REQUIRED: "Vui lòng ghi lý do từ chối.",
    OTHER_TEXT_TOO_LONG: `Lý do từ chối tối đa ${REJECT_OTHER_MAX_LENGTH} ký tự.`,
    ORDER_NOT_FOUND: "Không tìm thấy đơn.",
    ORDER_CANCELLED: "Đơn đã bị hủy, không thể từ chối.",
    ORDER_READY: "Đơn đã làm xong, không thể từ chối.",
    ORDER_SHIPPED: "Đơn đã chuyển ship, không thể từ chối.",
    STATUS_MISMATCH:
      "Đơn đã được đổi trạng thái ở nơi khác. Vui lòng tải lại để xem trạng thái mới.",
  };

export type RejectOrderResult =
  | {
      ok: true;
      orderId: string;
      from: OrderStatus;
      status: typeof OrderStatus.CANCELLED;
      cancelReason: string;
    }
  | { ok: false; code: RejectOrderErrorCode; message: string };

function fail(code: RejectOrderErrorCode): RejectOrderResult {
  return { ok: false, code, message: REJECT_ORDER_ERROR_MESSAGES[code] };
}

function lockedCode(status: OrderStatus): RejectOrderErrorCode {
  switch (status) {
    case OrderStatus.CANCELLED:
      return "ORDER_CANCELLED";
    case OrderStatus.READY:
      return "ORDER_READY";
    case OrderStatus.SHIPPED:
      return "ORDER_SHIPPED";
    default:
      return "STATUS_MISMATCH";
  }
}

/** Bỏ ký tự điều khiển, gộp khoảng trắng (kể cả xuống dòng) thành một dấu cách. */
function cleanText(s: string): string {
  return s
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Kiểm lý do: một trong REJECT_REASONS, hoặc "Khác" kèm văn bản 1–100 ký tự.
 * Trả chuỗi ghi vào `cancelReason` (với "Khác" là văn bản quán ghi).
 */
export function validateRejectReason(
  reason: unknown,
  otherText?: unknown,
): { ok: true; cancelReason: string } | { ok: false; code: RejectOrderErrorCode } {
  if (typeof reason !== "string") return { ok: false, code: "INVALID_REASON" };
  if ((REJECT_REASONS as readonly string[]).includes(reason)) {
    return { ok: true, cancelReason: reason };
  }
  if (reason !== REJECT_REASON_OTHER) return { ok: false, code: "INVALID_REASON" };
  if (otherText !== undefined && otherText !== null && typeof otherText !== "string") {
    return { ok: false, code: "INVALID_INPUT" };
  }
  const text = cleanText(otherText ?? "");
  if (!text) return { ok: false, code: "OTHER_TEXT_REQUIRED" };
  if ([...text].length > REJECT_OTHER_MAX_LENGTH) {
    return { ok: false, code: "OTHER_TEXT_TOO_LONG" };
  }
  return { ok: true, cancelReason: text };
}

export interface RejectOrderTx {
  order: Pick<PrismaClient["order"], "findFirst" | "updateMany">;
}

export interface RejectOrderDb {
  $transaction<T>(fn: (tx: RejectOrderTx) => Promise<T>): Promise<T>;
}

export interface RejectOrderInput {
  shopId: string;
  orderId: string;
  reason: string;
  /** Bắt buộc khi `reason` là "Khác". */
  otherText?: string;
}

export interface RejectOrderOptions {
  now?: () => Date;
}

export async function rejectOrder(
  db: RejectOrderDb,
  input: RejectOrderInput,
  options: RejectOrderOptions = {},
): Promise<RejectOrderResult> {
  const raw = (input ?? {}) as Partial<Record<keyof RejectOrderInput, unknown>>;
  if (
    typeof raw.shopId !== "string" ||
    !raw.shopId ||
    typeof raw.orderId !== "string" ||
    !raw.orderId
  ) {
    return fail("INVALID_INPUT");
  }
  const reason = validateRejectReason(raw.reason, raw.otherText);
  if (!reason.ok) return fail(reason.code);
  const { shopId, orderId } = raw as { shopId: string; orderId: string };
  const { cancelReason } = reason;
  const now = options.now ?? (() => new Date());

  const result = await db.$transaction(async (tx): Promise<RejectOrderResult> => {
    const order = await tx.order.findFirst({
      where: { id: orderId, shopId },
      select: { id: true, status: true },
    });
    if (!order) return fail("ORDER_NOT_FOUND");
    if (!REJECTABLE_STATUSES.includes(order.status)) {
      return fail(lockedCode(order.status));
    }

    // Điều kiện status trong WHERE: nếu ai đó vừa đổi/hủy, count = 0.
    // `updatedAt` = `statusChangedAt` để hoàn tác (`undo.ts`) nhận ra lần ghi sau đó.
    const changedAt = now();
    const { count } = await tx.order.updateMany({
      where: { id: orderId, shopId, status: order.status },
      data: {
        status: OrderStatus.CANCELLED,
        cancelledBy: OrderActor.SHOP,
        cancelReason,
        prevStatus: order.status,
        statusChangedAt: changedAt,
        statusChangedBy: OrderActor.SHOP,
        updatedAt: changedAt,
      },
    });
    if (count !== 1) {
      const fresh = await tx.order.findFirst({
        where: { id: orderId, shopId },
        select: { status: true },
      });
      if (!fresh) return fail("ORDER_NOT_FOUND");
      return fail(lockedCode(fresh.status));
    }
    return {
      ok: true as const,
      orderId,
      from: order.status,
      status: OrderStatus.CANCELLED,
      cancelReason,
    };
  });
  // Đã commit: các tab khác của cùng quán tải lại (không kêu chuông).
  if (result.ok) publishShopEvent(shopId, "ORDER_STATUS", orderId);
  return result;
}

export type RejectActionDeps = Omit<GuardDeps, "db" | "now"> & {
  db?: RejectOrderDb & SessionDb;
  now?: () => Date;
};

/** Thân server action: shop lấy từ session SELLER, không nhận từ client. */
export async function runRejectOrderAction(
  input: { orderId: unknown; reason: unknown; otherText?: unknown },
  deps?: RejectActionDeps,
): Promise<RejectOrderResult> {
  let shopId: string;
  try {
    const session = await requireSeller(deps as GuardDeps | undefined);
    shopId = session.user.shopId;
  } catch (err) {
    if (err instanceof AuthError) return fail("UNAUTHORIZED");
    throw err;
  }
  const db = (deps?.db ?? prisma) as RejectOrderDb;
  return rejectOrder(
    db,
    {
      shopId,
      orderId: input.orderId as string,
      reason: input.reason as string,
      otherText: input.otherText as string | undefined,
    },
    { now: deps?.now },
  );
}
