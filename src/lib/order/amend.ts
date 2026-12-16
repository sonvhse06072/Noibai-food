import { OrderStatus, type OrderItemKind, type SaleMode, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { RequestRateLimiter } from "@/lib/auth/ratelimit";
import { DIRECT_CLIENT_KEY } from "@/lib/client-ip";
import { customerIpLimiter, LOOKUP_RATE_LIMITED_MESSAGE } from "@/lib/khach/lookup";
import { validatePhone } from "@/lib/phone";
import { vnServiceDate } from "@/lib/quan/shop-meal";
import {
  CUSTOM_NOT_INCREASABLE_MESSAGE,
  itemUnit,
  customDishIdsOf,
  isCustomItem,
  isLegacyCustomItem,
  isRetailItem,
  isRetiredLine,
} from "./custom-item";
import { publishShopEvent } from "./events";
import {
  checkLinesAvailability,
  cleanNote,
  loadTierLimitRules,
  tierLimitError,
  CUSTOMER_NAME_MAX,
  MERGEABLE_STATUSES,
  ORDER_MAX_PORTIONS,
  ORDER_NOTE_MAX,
  type AvailabilityLine,
  type AvailabilityTx,
  type TierLimitTx,
} from "./place";

/**
 * Khách sửa hoặc hủy đơn hôm nay của mình (xác thực bằng số điện thoại khớp đơn).
 *
 * - Mọi kiểm tra và mọi lần ghi nằm trong một transaction, lấy cùng advisory
 *   lock (ShopMeal, số điện thoại) như `placeOrder`, nên lần đặt thêm (gộp đơn)
 *   và lần sửa/hủy cùng số không ghi đè nhau.
 * - Trạng thái NEW/COOKING được kiểm bằng update có điều kiện (`updateMany`
 *   với `status IN (NEW, COOKING)`): nếu quán vừa bấm "Làm xong" thì count = 0,
 *   transaction rollback và khách nhận thông báo tiếng Việt. Ngược lại, lần bấm
 *   của quán chạy sau và thấy đơn đã hủy (STATUS_MISMATCH).
 * - Giá từng suất giữ nguyên (`unitPriceVnd` đã chụp lúc đặt, kể cả đơn đặt trước
 *   khi có mức giá); tổng tiền tính lại từ các suất còn lại. Ngoại lệ duy nhất:
 *   khách đổi mức giá của suất tự chọn (`priceTierId`) thì giá suất = giá mức đó,
 *   cùng quy tắc với `placeOrder` (mức giá phải thuộc quán và chưa bị xóa).
 * - Khách sửa được ghi chú từng suất (≤ ORDER_NOTE_MAX ký tự, làm sạch như `placeOrder`).
 * - Tăng suất tự chọn: kiểm từng món đã lưu (`customDishIds`) còn bán, cùng quy
 *   tắc với `placeOrder`. Dòng tự chọn nhiều món kiểu cũ (không lưu id món) không
 *   tăng được (CUSTOM_NOT_INCREASABLE); giảm/bỏ/đổi tên/ghi chú vẫn được.
 * - Tăng dòng món lẻ (`kind` RETAIL): món còn bán và `Dish.unitPriceVnd` phải bằng
 *   giá đã chụp; quán đổi giá thì từ chối (RETAIL_PRICE_CHANGED), khách đặt đơn
 *   mới với giá mới. Giảm/bỏ/ghi chú không kiểm giá; giá dòng không bao giờ đổi.
 * - Dòng thuộc kiểu bán quán không còn dùng (quán ITEM mà dòng là suất mẫu/suất tự
 *   chọn) không tăng, không đổi mức giá được (SALE_MODE_RETIRED); giảm/bỏ/đổi
 *   tên/ghi chú vẫn được.
 * - Bỏ hết suất thì đơn thành CANCELLED. Thêm suất mới không xử lý ở đây:
 *   khách đặt mới qua `placeOrder` (sẽ được gộp vào đơn).
 * - Sự kiện SSE cho quán chỉ phát sau khi transaction đã commit.
 */

export const EDITABLE_STATUSES = MERGEABLE_STATUSES;

export const NOTIFICATION_ORDER_AMENDED = "ORDER_AMENDED";
export const NOTIFICATION_ORDER_CANCELLED = "ORDER_CANCELLED";

/** Độ dài tối đa của chuỗi tóm tắt thay đổi lưu trên đơn. */
export const CHANGE_SUMMARY_MAX = 500;
const MAX_ITEM_CHANGES = 100;

export type AmendErrorCode =
  | "RATE_LIMITED"
  | "INVALID_INPUT"
  | "INVALID_PHONE"
  | "INVALID_NAME"
  | "INVALID_QUANTITY"
  | "INVALID_NOTE"
  | "PRICE_TIER_NOT_FOUND"
  | "PRICE_TIER_LIMIT"
  | "NOT_CUSTOM_ITEM"
  | "ORDER_NOT_FOUND"
  | "ITEM_NOT_FOUND"
  | "DELIVERY_POINT_NOT_FOUND"
  | "NO_CHANGES"
  | "NOT_OPEN_FOR_MORE"
  | "SHOP_LOCKED"
  | "ITEM_UNAVAILABLE"
  | "CUSTOM_NOT_INCREASABLE"
  | "RETAIL_PRICE_CHANGED"
  | "SET_MEAL_CHANGED"
  | "SALE_MODE_RETIRED"
  | "TOO_MANY_PORTIONS"
  | "ORDER_READY"
  | "ORDER_SHIPPED"
  | "ORDER_CANCELLED"
  | "SERVER_ERROR";

export type AmendAction = "amend" | "cancel";

/** Tăng dòng món lẻ khi quán đã đổi đơn giá món so với giá đã chụp. */
export const RETAIL_PRICE_CHANGED_MESSAGE = "Giá món đã đổi, vui lòng đặt thêm đơn mới";

/** Tăng dòng suất mẫu khi quán đã đổi giá hoặc đổi tên suất so với lúc đặt. */
export const SET_MEAL_CHANGED_MESSAGE = "Suất đã đổi, vui lòng đặt thêm đơn mới";

/** Dòng thuộc kiểu bán quán không còn dùng: chỉ giảm, bỏ, sửa ghi chú. */
export const SALE_MODE_RETIRED_MESSAGE =
  "Quán không còn bán kiểu này, chỉ giảm, bỏ hoặc sửa ghi chú được.";

const VERB: Record<AmendAction, string> = { amend: "sửa", cancel: "hủy" };

export function amendErrorMessage(
  code: AmendErrorCode,
  action: AmendAction = "amend",
  itemNames: string[] = [],
): string {
  const verb = VERB[action];
  switch (code) {
    case "RATE_LIMITED":
      return LOOKUP_RATE_LIMITED_MESSAGE;
    case "INVALID_INPUT":
      return "Yêu cầu không hợp lệ.";
    case "INVALID_PHONE":
      return "Số điện thoại không hợp lệ. Vui lòng nhập 10 chữ số, bắt đầu bằng 0.";
    case "INVALID_NAME":
      return `Vui lòng nhập tên người đặt (tối đa ${CUSTOMER_NAME_MAX} ký tự).`;
    case "INVALID_QUANTITY":
      return `Số lượng mỗi suất từ 0 đến ${ORDER_MAX_PORTIONS}.`;
    case "INVALID_NOTE":
      return `Ghi chú mỗi suất tối đa ${ORDER_NOTE_MAX} ký tự.`;
    case "PRICE_TIER_NOT_FOUND":
      return "Mức giá suất tự chọn không còn áp dụng. Vui lòng chọn lại mức giá.";
    case "PRICE_TIER_LIMIT":
      return "Suất có nhiều món hơn mức giá mới cho phép. Vui lòng chọn mức giá khác.";
    case "NOT_CUSTOM_ITEM":
      return "Chỉ suất tự chọn mới đổi được mức giá.";
    case "ORDER_NOT_FOUND":
      return "Không tìm thấy đơn hôm nay của số điện thoại này.";
    case "ITEM_NOT_FOUND":
      return "Có suất không thuộc đơn này. Vui lòng tải lại đơn.";
    case "DELIVERY_POINT_NOT_FOUND":
      return "Điểm giao không hợp lệ.";
    case "NO_CHANGES":
      return "Bạn chưa thay đổi gì trong đơn.";
    case "NOT_OPEN_FOR_MORE":
      return "Quán đã đóng nhận đơn, chỉ giảm hoặc bỏ suất được.";
    case "SHOP_LOCKED":
      return "Quán đang tạm khóa, chỉ giảm hoặc bỏ suất được.";
    case "ITEM_UNAVAILABLE":
      return itemNames.length > 0
        ? `Món đã hết hoặc không còn bán, không tăng thêm được: ${itemNames.join(", ")}.`
        : "Có món đã hết hoặc không còn bán, không tăng thêm được.";
    case "CUSTOM_NOT_INCREASABLE":
      return CUSTOM_NOT_INCREASABLE_MESSAGE;
    case "RETAIL_PRICE_CHANGED":
      return RETAIL_PRICE_CHANGED_MESSAGE;
    case "SET_MEAL_CHANGED":
      return SET_MEAL_CHANGED_MESSAGE;
    case "SALE_MODE_RETIRED":
      return SALE_MODE_RETIRED_MESSAGE;
    case "TOO_MANY_PORTIONS":
      return `Mỗi đơn tối đa ${ORDER_MAX_PORTIONS} suất.`;
    case "ORDER_READY":
      return `Quán đã làm xong, không ${verb} được.`;
    case "ORDER_SHIPPED":
      return `Đơn đã giao ship, không ${verb} được.`;
    case "ORDER_CANCELLED":
      return `Đơn đã bị hủy, không ${verb} được.`;
    case "SERVER_ERROR":
      return `Hệ thống đang bận, chưa ${verb} được đơn. Vui lòng thử lại sau ít phút.`;
  }
}

export type AmendFailure = {
  ok: false;
  code: AmendErrorCode;
  message: string;
  /** Tên món/suất đã hết hoặc bị ẩn (chỉ có với ITEM_UNAVAILABLE). */
  itemNames?: string[];
};

export type AmendResult =
  | {
      ok: true;
      orderId: string;
      code: string;
      shopId: string;
      status: OrderStatus;
      /** true khi đơn bị hủy (khách bấm Hủy hoặc bỏ hết suất). */
      cancelled: boolean;
      totalVnd: number;
      deliveryChanged: boolean;
      summary: string;
    }
  | AmendFailure;

export interface AmendItemChange {
  /** id của OrderItem trong đơn. */
  itemId: string;
  /** Số lượng mới; 0 là bỏ suất. */
  quantity: number;
  /** Tên người đặt mới cho suất này (bỏ trống thì giữ nguyên). */
  ordererName?: string;
  /** Ghi chú mới của suất; `null`/chuỗi rỗng là xóa ghi chú, bỏ trống thì giữ nguyên. */
  note?: string | null;
  /**
   * Mức giá mới (chỉ suất tự chọn). Bỏ trống thì giữ giá đã chụp lúc đặt.
   */
  priceTierId?: string;
}

export interface AmendOrderInput {
  /** Mã đơn khách thấy khi tra cứu. */
  code: string;
  phone: string;
  /** Chỉ các suất cần đổi; suất không nhắc tới giữ nguyên. */
  items?: AmendItemChange[];
  deliveryPointId?: string;
}

export interface CancelOrderInput {
  code: string;
  phone: string;
}

export interface AmendTx extends AvailabilityTx, TierLimitTx {
  $executeRaw: PrismaClient["$executeRaw"];
  order: Pick<PrismaClient["order"], "findUnique" | "updateMany">;
  orderItem: Pick<PrismaClient["orderItem"], "findMany" | "update" | "delete">;
  shopPriceTier: Pick<PrismaClient["shopPriceTier"], "findMany">;
  deliveryPoint: Pick<PrismaClient["deliveryPoint"], "findUnique">;
  notification: Pick<PrismaClient["notification"], "create">;
}

export interface AmendDb {
  $transaction<T>(
    fn: (tx: AmendTx) => Promise<T>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<T>;
}

export interface AmendDeps {
  db?: AmendDb;
  now?: () => Date;
  /** Giới hạn theo IP; mặc định dùng chung với tra cứu đơn. */
  limiter?: RequestRateLimiter;
  ip?: string;
}

function fail(
  code: AmendErrorCode,
  action: AmendAction,
  itemNames?: string[],
  message?: string,
): AmendFailure {
  return {
    ok: false,
    code,
    message: message ?? amendErrorMessage(code, action, itemNames),
    ...(itemNames ? { itemNames } : {}),
  };
}

/** Hủy transaction (rollback) và trả lỗi cố định. */
class AmendAbort extends Error {
  constructor(public readonly failure: AmendFailure) {
    super(failure.code);
  }
}

function lockedCode(status: OrderStatus): AmendErrorCode {
  if (status === OrderStatus.CANCELLED) return "ORDER_CANCELLED";
  if (status === OrderStatus.SHIPPED) return "ORDER_SHIPPED";
  return "ORDER_READY";
}

function isEditable(status: OrderStatus): boolean {
  return EDITABLE_STATUSES.includes(status);
}

function cleanId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 64 ? trimmed : null;
}

function cleanCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9]{1,32}$/.test(code) ? code : null;
}

function cleanName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function clip(summary: string): string {
  return summary.length <= CHANGE_SUMMARY_MAX
    ? summary
    : `${summary.slice(0, CHANGE_SUMMARY_MAX - 1)}…`;
}

function vnd(value: number): string {
  return `${value.toLocaleString("vi-VN")} đ`;
}

interface ValidChange {
  itemId: string;
  quantity: number;
  ordererName: string | null;
  /** undefined = giữ nguyên; null = xóa ghi chú. */
  note: string | null | undefined;
  priceTierId: string | null;
}

type Validated<T> = { ok: true; data: T } | AmendFailure;

function validateBase(
  raw: { code?: unknown; phone?: unknown },
  action: AmendAction,
): Validated<{ code: string; phone: string }> {
  const code = cleanCode(raw.code);
  if (!code) return fail("INVALID_INPUT", action);
  if (typeof raw.phone !== "string") return fail("INVALID_PHONE", action);
  const phone = validatePhone(raw.phone);
  if (!phone.ok) return fail("INVALID_PHONE", action);
  return { ok: true, data: { code, phone: phone.phone } };
}

function validateAmend(
  raw: AmendOrderInput,
): Validated<{ code: string; phone: string; changes: ValidChange[]; deliveryPointId: string | null }> {
  const input = (raw ?? {}) as Partial<Record<keyof AmendOrderInput, unknown>>;
  const base = validateBase(input, "amend");
  if (!base.ok) return base;

  let deliveryPointId: string | null = null;
  if (input.deliveryPointId !== undefined && input.deliveryPointId !== null) {
    deliveryPointId = cleanId(input.deliveryPointId);
    if (!deliveryPointId) return fail("INVALID_INPUT", "amend");
  }

  const changes: ValidChange[] = [];
  if (input.items !== undefined && input.items !== null) {
    if (!Array.isArray(input.items) || input.items.length > MAX_ITEM_CHANGES) {
      return fail("INVALID_INPUT", "amend");
    }
    for (const rawItem of input.items as unknown[]) {
      if (!rawItem || typeof rawItem !== "object") return fail("INVALID_INPUT", "amend");
      const item = rawItem as Record<string, unknown>;
      const itemId = cleanId(item.itemId);
      if (!itemId || changes.some((c) => c.itemId === itemId)) {
        return fail("INVALID_INPUT", "amend");
      }
      const quantity = item.quantity;
      if (
        typeof quantity !== "number" ||
        !Number.isInteger(quantity) ||
        quantity < 0 ||
        quantity > ORDER_MAX_PORTIONS
      ) {
        return fail("INVALID_QUANTITY", "amend");
      }
      let ordererName: string | null = null;
      if (item.ordererName !== undefined && item.ordererName !== null) {
        if (typeof item.ordererName !== "string") return fail("INVALID_NAME", "amend");
        ordererName = cleanName(item.ordererName);
        if (!ordererName || ordererName.length > CUSTOMER_NAME_MAX) {
          return fail("INVALID_NAME", "amend");
        }
      }
      let note: string | null | undefined;
      if (item.note !== undefined) {
        const cleaned = cleanNote(item.note);
        if (!cleaned.ok) return fail("INVALID_NOTE", "amend");
        note = cleaned.note;
      }
      let priceTierId: string | null = null;
      if (item.priceTierId !== undefined && item.priceTierId !== null) {
        priceTierId = cleanId(item.priceTierId);
        if (!priceTierId) return fail("INVALID_INPUT", "amend");
      }
      changes.push({ itemId, quantity, ordererName, note, priceTierId });
    }
  }

  if (changes.length === 0 && !deliveryPointId) return fail("NO_CHANGES", "amend");
  return { ok: true, data: { ...base.data, changes, deliveryPointId } };
}

interface LockedOrder {
  id: string;
  code: string;
  shopId: string;
  status: OrderStatus;
  totalVnd: number;
  deliveryPointId: string;
  deliveryChanged: boolean;
  deliveryPoint: { name: string };
  shop: { isLocked: boolean; saleMode: SaleMode };
  shopMeal: { isOpen: boolean; openAt: Date; closeAt: Date };
}

/**
 * Tìm đơn hôm nay đúng số điện thoại, lấy advisory lock (ShopMeal, số) như
 * `placeOrder`, rồi đọc lại đơn sau khi có khóa. Không lộ việc mã đơn tồn tại
 * với số khác: mọi trường hợp không khớp đều là ORDER_NOT_FOUND.
 */
async function lockOrder(
  tx: AmendTx,
  code: string,
  phone: string,
  current: Date,
  action: AmendAction,
): Promise<LockedOrder> {
  const found = await tx.order.findUnique({
    where: { code },
    select: {
      id: true,
      shopMealId: true,
      phoneNormalized: true,
      shopMeal: { select: { serviceDate: true } },
    },
  });
  if (
    !found ||
    found.phoneNormalized !== phone ||
    found.shopMeal.serviceDate.getTime() !== vnServiceDate(current).getTime()
  ) {
    throw new AmendAbort(fail("ORDER_NOT_FOUND", action));
  }

  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${found.shopMealId}), hashtext(${phone}))`;

  const order = await tx.order.findUnique({
    where: { id: found.id },
    select: {
      id: true,
      code: true,
      shopId: true,
      status: true,
      totalVnd: true,
      deliveryPointId: true,
      deliveryChanged: true,
      deliveryPoint: { select: { name: true } },
      shop: { select: { isLocked: true, saleMode: true } },
      shopMeal: { select: { isOpen: true, openAt: true, closeAt: true } },
    },
  });
  if (!order) throw new AmendAbort(fail("ORDER_NOT_FOUND", action));
  if (!isEditable(order.status)) throw new AmendAbort(fail(lockedCode(order.status), action));
  return order;
}

/**
 * Ghi có điều kiện: chỉ khi đơn vẫn ở NEW/COOKING. Thua tranh chấp (quán vừa
 * đổi trạng thái) thì đọc trạng thái mới và hủy transaction với lỗi tiếng Việt.
 */
async function conditionalUpdate(
  tx: AmendTx,
  orderId: string,
  data: {
    status?: OrderStatus;
    totalVnd?: number;
    deliveryPointId?: string;
    deliveryChanged?: boolean;
    editedAt: Date;
    lastChangeSummary: string;
    cancelledBy?: "CUSTOMER" | "SHOP";
    statusChangedBy?: "CUSTOMER" | "SHOP";
  },
  action: AmendAction,
): Promise<void> {
  const { count } = await tx.order.updateMany({
    where: { id: orderId, status: { in: [...EDITABLE_STATUSES] } },
    data,
  });
  if (count === 1) return;
  const now = await tx.order.findUnique({ where: { id: orderId }, select: { status: true } });
  if (!now) throw new AmendAbort(fail("ORDER_NOT_FOUND", action));
  throw new AmendAbort(fail(lockedCode(now.status), action));
}

async function cancelInTx(
  tx: AmendTx,
  order: LockedOrder,
  current: Date,
  summary: string,
): Promise<AmendResult> {
  await conditionalUpdate(
    tx,
    order.id,
    {
      status: OrderStatus.CANCELLED,
      editedAt: current,
      lastChangeSummary: summary,
      cancelledBy: "CUSTOMER",
      statusChangedBy: "CUSTOMER",
    },
    "cancel",
  );
  await tx.notification.create({
    data: {
      shopId: order.shopId,
      orderId: order.id,
      type: NOTIFICATION_ORDER_CANCELLED,
      title: `Đơn ${order.code} bị khách hủy`,
      body: summary,
    },
  });
  return {
    ok: true,
    orderId: order.id,
    code: order.code,
    shopId: order.shopId,
    status: OrderStatus.CANCELLED,
    cancelled: true,
    totalVnd: order.totalVnd,
    deliveryChanged: order.deliveryChanged,
    summary,
  };
}

/**
 * Thay đổi làm quán phải nấu thêm/khác đi (tăng suất, đổi mức giá) chỉ nhận khi
 * quán không bị khóa và bữa còn mở nhận đơn.
 */
function assertOpenForMore(order: LockedOrder, current: Date): void {
  if (order.shop.isLocked) throw new AmendAbort(fail("SHOP_LOCKED", "amend"));
  const { isOpen, openAt, closeAt } = order.shopMeal;
  const open =
    isOpen && current.getTime() >= openAt.getTime() && current.getTime() < closeAt.getTime();
  if (!open) throw new AmendAbort(fail("NOT_OPEN_FOR_MORE", "amend"));
}

/**
 * Tăng số lượng một dòng giống như đặt thêm: bữa còn mở, quán không bị khóa,
 * tổng suất của đơn sau khi sửa không quá ORDER_MAX_PORTIONS, và món/suất của
 * các dòng tăng còn bán (cùng quy tắc với `placeOrder`). Giảm/bỏ/đổi tên/đổi
 * điểm giao không qua kiểm tra này.
 */
async function assertCanAddMore(
  tx: AmendTx,
  order: LockedOrder,
  increased: {
    kind: OrderItemKind | null;
    setMealId: string | null;
    dishId: string | null;
    customDishIds: string[];
    itemName: string;
    unitPriceVnd: number;
  }[],
  remaining: { quantity: number }[],
  current: Date,
): Promise<void> {
  // Quán đã chuyển kiểu bán: dòng kiểu cũ chỉ giảm/bỏ/ghi chú được.
  if (increased.some((i) => isRetiredLine(order.shop.saleMode, i))) {
    throw new AmendAbort(fail("SALE_MODE_RETIRED", "amend"));
  }

  // Suất tự chọn cũ (không lưu id từng món): báo đúng lý do, không phải "món đã hết".
  if (increased.some(isLegacyCustomItem)) {
    throw new AmendAbort(fail("CUSTOM_NOT_INCREASABLE", "amend"));
  }

  assertOpenForMore(order, current);

  const portions = remaining.reduce((sum, i) => sum + i.quantity, 0);
  if (portions > ORDER_MAX_PORTIONS) throw new AmendAbort(fail("TOO_MANY_PORTIONS", "amend"));

  // Quán có mức giá: không bán thêm suất tự chọn theo giá không còn là mức giá
  // đang áp dụng (mức đã xóa, hoặc giá cộng món kiểu cũ). Khách gửi kèm
  // priceTierId để đổi mức giá và tăng trong cùng một lần sửa.
  const customIncreased = increased.filter(isCustomItem);
  if (customIncreased.length > 0) {
    const active = await tx.shopPriceTier.findMany({
      where: { shopId: order.shopId, deletedAt: null },
      select: { id: true, priceVnd: true },
    });
    // Không còn mức giá nào đang bật: coi như mức giá đã ẩn.
    const prices = new Set(active.map((t) => t.priceVnd));
    if (customIncreased.some((i) => !prices.has(i.unitPriceVnd))) {
      throw new AmendAbort(fail("PRICE_TIER_NOT_FOUND", "amend"));
    }
  }

  const unavailable: string[] = [];
  const mark = (name: string) => {
    if (!unavailable.includes(name)) unavailable.push(name);
  };
  // Suất mẫu kiểm theo suất; món lẻ kiểm theo món; suất tự chọn kiểm từng món đã
  // lưu (`customDishIds`, hoặc `dishId` với dòng một món kiểu cũ). Dòng không còn
  // tham chiếu kiểm được (suất mẫu/món đã bị xóa) thì coi như không còn bán.
  const checkable: { line: AvailabilityLine; itemName: string }[] = [];
  for (const item of increased) {
    const dishIds = item.setMealId || isRetailItem(item) ? null : customDishIdsOf(item);
    if (isRetailItem(item)) {
      if (item.dishId) {
        checkable.push({ line: { kind: "retail", dishId: item.dishId }, itemName: item.itemName });
      } else {
        mark(item.itemName);
      }
    } else if (item.setMealId) {
      checkable.push({ line: { kind: "set", setMealId: item.setMealId }, itemName: item.itemName });
    } else if (dishIds) {
      checkable.push({ line: { kind: "custom", dishIds }, itemName: item.itemName });
    } else {
      mark(item.itemName);
    }
  }
  const verdicts = await checkLinesAvailability(
    tx,
    order.shopId,
    checkable.map((c) => c.line),
  );
  verdicts.forEach((verdict, idx) => {
    if (verdict === "missing") mark(checkable[idx].itemName);
    else if (verdict) verdict.forEach(mark);
  });
  if (unavailable.length > 0) {
    throw new AmendAbort(fail("ITEM_UNAVAILABLE", "amend", unavailable));
  }

  // Suất mẫu: chỉ tăng khi giá và tên suất vẫn như lúc đặt (suất đã xóa đã bị
  // chặn ở bước kiểm còn bán).
  const sets = increased.filter((i) => i.setMealId && !isRetailItem(i));
  if (sets.length > 0) {
    const rows = await tx.setMeal.findMany({
      where: { id: { in: [...new Set(sets.map((i) => i.setMealId!))] }, shopId: order.shopId },
      select: { id: true, name: true, priceVnd: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    if (
      sets.some((i) => {
        const r = byId.get(i.setMealId!);
        return !r || r.priceVnd !== i.unitPriceVnd || r.name !== i.itemName;
      })
    ) {
      throw new AmendAbort(fail("SET_MEAL_CHANGED", "amend"));
    }
  }

  // Món lẻ: chỉ tăng theo đúng giá đã chụp. Quán đổi (hoặc bỏ) đơn giá thì khách
  // đặt đơn mới với giá mới, không đổi giá dòng cũ.
  const retail = increased.filter((i) => isRetailItem(i) && i.dishId);
  if (retail.length > 0) {
    const dishes = await tx.dish.findMany({
      where: { id: { in: [...new Set(retail.map((i) => i.dishId!))] }, shopId: order.shopId },
      select: { id: true, unitPriceVnd: true },
    });
    const price = new Map(dishes.map((d) => [d.id, d.unitPriceVnd]));
    if (retail.some((i) => price.get(i.dishId!) !== i.unitPriceVnd)) {
      throw new AmendAbort(fail("RETAIL_PRICE_CHANGED", "amend"));
    }
  }
}

interface ChosenTier {
  priceVnd: number;
  /** Mức giá chung (PriceTier) mà giới hạn món gắn theo. */
  priceTierId: string | null;
}

/**
 * Giá các mức giá được chọn: phải thuộc quán và chưa bị xóa mềm (cùng quy tắc
 * với `placeOrder`), nếu không thì PRICE_TIER_NOT_FOUND.
 */
async function loadTierPrices(
  tx: AmendTx,
  shopId: string,
  ids: string[],
): Promise<Map<string, ChosenTier>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const tiers = await tx.shopPriceTier.findMany({
    where: { id: { in: unique }, shopId, deletedAt: null },
    select: { id: true, priceVnd: true, priceTierId: true },
  });
  const prices = new Map(
    tiers.map((t) => [t.id, { priceVnd: t.priceVnd, priceTierId: t.priceTierId ?? null }]),
  );
  if (unique.some((id) => !prices.has(id))) {
    throw new AmendAbort(fail("PRICE_TIER_NOT_FOUND", "amend"));
  }
  return prices;
}

/**
 * Đổi mức giá thì suất phải hợp giới hạn món của mức mới (đọc trong transaction).
 * Dòng không đổi mức không bị kiểm lại, kể cả khi quán đã đổi giới hạn. Món đã bị
 * xóa khỏi quán không còn nhóm nên không được đếm.
 */
async function assertTierLimits(
  tx: AmendTx,
  shopId: string,
  retiered: { item: Parameters<typeof customDishIdsOf>[0]; tier: ChosenTier }[],
): Promise<void> {
  if (retiered.length === 0) return;
  const rules = await loadTierLimitRules(
    tx,
    shopId,
    retiered.map((r) => r.tier.priceTierId),
  );
  const limited = retiered.filter((r) => r.tier.priceTierId && rules.has(r.tier.priceTierId));
  if (limited.length === 0) return;
  const dishIds = [...new Set(limited.flatMap((r) => customDishIdsOf(r.item) ?? []))];
  const dishes = dishIds.length
    ? await tx.dish.findMany({
        where: { id: { in: dishIds }, shopId },
        select: { id: true, groupId: true },
      })
    : [];
  const groupOf = new Map(dishes.map((d) => [d.id, d.groupId ?? null]));
  for (const { item, tier } of limited) {
    const ids = customDishIdsOf(item) ?? [];
    const message = await tierLimitError(
      tx,
      shopId,
      tier.priceVnd,
      ids.map((id) => ({ groupId: groupOf.get(id) ?? null })),
      rules.get(tier.priceTierId!),
    );
    if (message) throw new AmendAbort(fail("PRICE_TIER_LIMIT", "amend", undefined, message));
  }
}

function quoteNote(note: string | null): string {
  return note ? `"${note}"` : "(trống)";
}

async function amendInTx(
  tx: AmendTx,
  input: { code: string; phone: string; changes: ValidChange[]; deliveryPointId: string | null },
  current: Date,
): Promise<AmendResult> {
  const order = await lockOrder(tx, input.code, input.phone, current, "amend");

  const items = await tx.orderItem.findMany({
    where: { orderId: order.id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      kind: true,
      setMealId: true,
      dishId: true,
      customDishIds: true,
      itemName: true,
      ordererName: true,
      unitPriceVnd: true,
      quantity: true,
      note: true,
    },
  });
  const byId = new Map(items.map((i) => [i.id, i]));
  if (input.changes.some((c) => !byId.has(c.itemId))) {
    throw new AmendAbort(fail("ITEM_NOT_FOUND", "amend"));
  }
  const tierChanges = input.changes.filter((c) => c.priceTierId !== null && c.quantity > 0);
  if (tierChanges.some((c) => !isCustomItem(byId.get(c.itemId)!))) {
    throw new AmendAbort(fail("NOT_CUSTOM_ITEM", "amend"));
  }
  const tierOf = await loadTierPrices(
    tx,
    order.shopId,
    tierChanges.map((c) => c.priceTierId!),
  );

  const parts: string[] = [];
  const writes: {
    id: string;
    quantity: number;
    ordererName: string;
    note: string | null;
    unitPriceVnd: number;
  }[] = [];
  const increased: typeof items = [];
  /** Dòng đổi sang mức giá khác: kiểm giới hạn món của mức mới. */
  const retiered: { item: (typeof items)[number]; tier: ChosenTier }[] = [];
  let repriced = false;
  for (const item of items) {
    const change = input.changes.find((c) => c.itemId === item.id);
    if (!change) continue;
    const label = `${item.itemName} (${item.ordererName})`;
    const name = change.ordererName ?? item.ordererName;
    const note = change.note === undefined ? item.note : change.note;
    if (change.quantity === 0) {
      parts.push(`Bỏ ${item.quantity} ${label}`);
      writes.push({ ...item, quantity: 0 });
      continue;
    }
    // Không đổi mức giá thì giữ giá đã chụp lúc đặt (kể cả đơn đặt trước khi có mức giá).
    const unitPriceVnd =
      change.priceTierId !== null ? tierOf.get(change.priceTierId)!.priceVnd : item.unitPriceVnd;
    const qtyChanged = change.quantity !== item.quantity;
    const nameChanged = name !== item.ordererName;
    const noteChanged = note !== item.note;
    const priceChanged = unitPriceVnd !== item.unitPriceVnd;
    if (!qtyChanged && !nameChanged && !noteChanged && !priceChanged) continue;
    // Giá sau khi sửa (đã áp mức giá mới nếu có) để kiểm khi tăng suất.
    if (change.quantity > item.quantity) increased.push({ ...item, unitPriceVnd });
    if (priceChanged) {
      // Đổi mức giá là bán thêm theo kiểu cũ: không cho với dòng kiểu bán đã bỏ.
      if (isRetiredLine(order.shop.saleMode, item)) {
        throw new AmendAbort(fail("SALE_MODE_RETIRED", "amend"));
      }
      repriced = true;
      retiered.push({ item, tier: tierOf.get(change.priceTierId!)! });
    }
    if (qtyChanged) parts.push(`${label}: ${item.quantity} → ${change.quantity} ${itemUnit(item)}`);
    if (priceChanged) {
      parts.push(`Đổi mức giá ${label}: ${vnd(item.unitPriceVnd)} → ${vnd(unitPriceVnd)}`);
    }
    if (nameChanged) parts.push(`Đổi tên ${item.itemName}: ${item.ordererName} → ${name}`);
    if (noteChanged) parts.push(`Ghi chú ${label}: ${quoteNote(item.note)} → ${quoteNote(note)}`);
    writes.push({ id: item.id, quantity: change.quantity, ordererName: name, note, unitPriceVnd });
  }

  const remaining = items
    .map((item) => {
      const w = writes.find((x) => x.id === item.id);
      return w ? { ...item, quantity: w.quantity, unitPriceVnd: w.unitPriceVnd } : item;
    })
    .filter((item) => item.quantity > 0);

  if (remaining.length === 0) {
    // Bỏ hết suất: hủy đơn (giữ lại các dòng để quán thấy đơn đã có gì).
    return cancelInTx(tx, order, current, clip(`Khách bỏ hết suất, đơn bị hủy. ${parts.join("; ")}`));
  }

  if (repriced) {
    assertOpenForMore(order, current);
    await assertTierLimits(tx, order.shopId, retiered);
  }
  if (increased.length > 0) await assertCanAddMore(tx, order, increased, remaining, current);

  let moved: { id: string; name: string } | null = null;
  if (input.deliveryPointId && input.deliveryPointId !== order.deliveryPointId) {
    const dp = await tx.deliveryPoint.findUnique({
      where: { id: input.deliveryPointId },
      select: { id: true, name: true, isHidden: true },
    });
    if (!dp || dp.isHidden) throw new AmendAbort(fail("DELIVERY_POINT_NOT_FOUND", "amend"));
    moved = { id: dp.id, name: dp.name };
    parts.push(`Đổi điểm giao: ${order.deliveryPoint.name} → ${dp.name}`);
  }

  if (parts.length === 0) throw new AmendAbort(fail("NO_CHANGES", "amend"));

  const totalVnd = remaining.reduce((sum, i) => sum + i.unitPriceVnd * i.quantity, 0);
  if (!Number.isSafeInteger(totalVnd) || totalVnd < 0) throw new Error("Tổng tiền không hợp lệ");
  if (totalVnd !== order.totalVnd) {
    parts.push(`Tổng tiền: ${vnd(order.totalVnd)} → ${vnd(totalVnd)}`);
  }
  const summary = clip(parts.join("; "));
  const deliveryChanged = moved ? true : order.deliveryChanged;

  await conditionalUpdate(
    tx,
    order.id,
    {
      totalVnd,
      ...(moved ? { deliveryPointId: moved.id, deliveryChanged: true } : {}),
      editedAt: current,
      lastChangeSummary: summary,
    },
    "amend",
  );

  for (const w of writes) {
    if (w.quantity === 0) {
      await tx.orderItem.delete({ where: { id: w.id } });
    } else {
      await tx.orderItem.update({
        where: { id: w.id },
        data: {
          quantity: w.quantity,
          ordererName: w.ordererName,
          note: w.note,
          unitPriceVnd: w.unitPriceVnd,
        },
      });
    }
  }

  await tx.notification.create({
    data: {
      shopId: order.shopId,
      orderId: order.id,
      type: NOTIFICATION_ORDER_AMENDED,
      title: `Đơn ${order.code} được khách sửa`,
      body: summary,
    },
  });

  return {
    ok: true,
    orderId: order.id,
    code: order.code,
    shopId: order.shopId,
    status: order.status,
    cancelled: false,
    totalVnd,
    deliveryChanged,
    summary,
  };
}

async function run(
  action: AmendAction,
  deps: AmendDeps | undefined,
  body: (tx: AmendTx, current: Date) => Promise<AmendResult>,
): Promise<AmendResult> {
  const db: AmendDb = deps?.db ?? prisma;
  const current = deps?.now?.() ?? new Date();
  try {
    const result = await db.$transaction((tx) => body(tx, current), {
      maxWait: 10_000,
      timeout: 15_000,
    });
    if (result.ok) {
      // Đã commit: báo cho trang Đơn của quán đang mở (SSE).
      publishShopEvent(
        result.shopId,
        result.cancelled ? NOTIFICATION_ORDER_CANCELLED : NOTIFICATION_ORDER_AMENDED,
        result.orderId,
      );
    }
    return result;
  } catch (err) {
    if (err instanceof AmendAbort) {
      // Câu báo giới hạn món đã nêu nhóm cụ thể: giữ nguyên.
      if (err.failure.code === "PRICE_TIER_LIMIT") return err.failure;
      return fail(err.failure.code, action, err.failure.itemNames);
    }
    throw err;
  }
}

function takeLimit(deps: AmendDeps | undefined, action: AmendAction): AmendFailure | null {
  const limiter = deps?.limiter ?? customerIpLimiter;
  const now = deps?.now?.() ?? new Date();
  return limiter.take(deps?.ip ?? DIRECT_CLIENT_KEY, now) ? null : fail("RATE_LIMITED", action);
}

export async function amendOrder(raw: AmendOrderInput, deps?: AmendDeps): Promise<AmendResult> {
  const limited = takeLimit(deps, "amend");
  if (limited) return limited;
  const validated = validateAmend(raw);
  if (!validated.ok) return validated;
  return run("amend", deps, (tx, current) => amendInTx(tx, validated.data, current));
}

export async function cancelOrder(raw: CancelOrderInput, deps?: AmendDeps): Promise<AmendResult> {
  const limited = takeLimit(deps, "cancel");
  if (limited) return limited;
  const base = validateBase((raw ?? {}) as { code?: unknown; phone?: unknown }, "cancel");
  if (!base.ok) return base;
  return run("cancel", deps, async (tx, current) => {
    const order = await lockOrder(tx, base.data.code, base.data.phone, current, "cancel");
    return cancelInTx(tx, order, current, "Khách hủy đơn.");
  });
}
