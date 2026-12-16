import type { OrderActor, OrderStatus, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/lib/db";
import { createRequestRateLimiter, type RequestRateLimiter } from "@/lib/auth/ratelimit";
import { DIRECT_CLIENT_KEY } from "@/lib/client-ip";
import { MERGEABLE_STATUSES } from "@/lib/order/place";
import {
  isCustomItem,
  isLegacyCustomItem,
  isRetailItem,
  isRetiredLine,
} from "@/lib/order/custom-item";
import { STATUS_LABELS } from "@/lib/order/status";
import { validatePhone } from "@/lib/phone";
import { vnServiceDate } from "@/lib/quan/shop-meal";

export const LOOKUP_LIMIT_PER_MINUTE = 10;

export const LOOKUP_RATE_LIMITED_MESSAGE =
  "Bạn tra cứu quá nhanh. Vui lòng thử lại sau ít phút.";

/** Lỗi DB/hệ thống khi tra cứu: báo khách thử lại, không ném lỗi ra trang. */
export const LOOKUP_SERVER_ERROR_MESSAGE =
  "Hệ thống đang bận, chưa tra cứu được đơn. Vui lòng thử lại sau ít phút.";

export const LOOKUP_MEAL_LABELS = { LUNCH: "Bữa trưa", DINNER: "Bữa tối" } as const;

export interface LookupOrderItem {
  /** id của OrderItem, dùng khi sửa đơn. */
  id: string;
  name: string;
  ordererName: string;
  /** Giá một suất đã chụp lúc đặt (đơn cũ giữ đúng giá cũ). */
  unitPriceVnd: number;
  quantity: number;
  /** Ghi chú của suất; null nếu không có. */
  note: string | null;
  /** Suất tự chọn (đổi được mức giá khi sửa đơn). */
  custom: boolean;
  /** Dòng món lẻ (giá theo đơn giá món đã chụp). */
  retail: boolean;
  /**
   * false khi không tăng được lúc sửa đơn: suất tự chọn kiểu cũ không lưu id món,
   * dòng thuộc kiểu bán quán không còn dùng, hoặc món lẻ mà quán đã đổi/bỏ đơn giá
   * so với giá đã chụp. Giảm/bỏ/sửa ghi chú vẫn được.
   */
  canIncrease: boolean;
  /**
   * Lý do không tăng được (null khi tăng được): SALE_MODE_RETIRED (dòng thuộc kiểu
   * bán quán không còn dùng), RETAIL_PRICE_CHANGED (quán đổi/bỏ đơn giá món lẻ),
   * LEGACY_CUSTOM (suất tự chọn kiểu cũ).
   */
  noIncreaseReason: LookupNoIncreaseReason | null;
}

export type LookupNoIncreaseReason = "SALE_MODE_RETIRED" | "RETAIL_PRICE_CHANGED" | "LEGACY_CUSTOM";

export interface LookupPriceTier {
  id: string;
  priceVnd: number;
}

export interface LookupOrder {
  code: string;
  shopName: string;
  mealLabel: string;
  status: OrderStatus;
  statusLabel: string;
  /** Ai hủy đơn; null khi chưa hủy hoặc đơn cũ không ghi lại. */
  cancelledBy: OrderActor | null;
  /** Lý do hủy; null nếu không có. */
  cancelReason: string | null;
  /** Khách còn sửa/hủy được (Đơn mới hoặc Đang làm). */
  editable: boolean;
  totalVnd: number;
  deliveryPointId: string;
  deliveryPointName: string;
  items: LookupOrderItem[];
  /** Mức giá còn hiệu lực của quán (cho suất tự chọn khi sửa đơn). */
  priceTiers: LookupPriceTier[];
}

export type LookupResult =
  | { ok: true; phone: string; orders: LookupOrder[] }
  | { ok: false; code: "INVALID_PHONE" | "RATE_LIMITED" | "SERVER_ERROR"; message: string };

export type LookupDb = Pick<PrismaClient, "order">;

export interface LookupDeps {
  db?: LookupDb;
  limiter?: RequestRateLimiter;
  ip?: string;
  now?: () => Date;
}

/** Giới hạn theo IP dùng chung cho tra cứu và sửa/hủy đơn của khách. */
export const customerIpLimiter: RequestRateLimiter = createRequestRateLimiter(LOOKUP_LIMIT_PER_MINUTE);
const defaultLimiter = customerIpLimiter;

/** Đơn hôm nay (giờ VN) của đúng số điện thoại này, ở mọi quán. */
export async function lookupOrdersByPhone(
  rawPhone: string,
  deps: LookupDeps = {},
): Promise<LookupResult> {
  const limiter = deps.limiter ?? defaultLimiter;
  const now = deps.now?.() ?? new Date();
  if (!limiter.take(deps.ip ?? DIRECT_CLIENT_KEY, now)) {
    return { ok: false, code: "RATE_LIMITED", message: LOOKUP_RATE_LIMITED_MESSAGE };
  }

  const phone = validatePhone(rawPhone);
  if (!phone.ok) return { ok: false, code: phone.code, message: phone.message };

  const db = deps.db ?? defaultDb;
  const rows = await db.order.findMany({
    where: {
      phoneNormalized: phone.phone,
      shopMeal: { serviceDate: vnServiceDate(now) },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      code: true,
      status: true,
      cancelledBy: true,
      cancelReason: true,
      totalVnd: true,
      deliveryPointId: true,
      deliveryPoint: { select: { name: true } },
      shop: {
        select: {
          name: true,
          saleMode: true,
          priceTiers: {
            where: { deletedAt: null },
            orderBy: [{ sortOrder: "asc" }, { priceVnd: "asc" }],
            select: { id: true, priceVnd: true },
          },
        },
      },
      shopMeal: { select: { mealType: true } },
      items: {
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
          dish: { select: { unitPriceVnd: true } },
        },
      },
    },
  });

  return {
    ok: true,
    phone: phone.phone,
    orders: rows.map((r) => ({
      code: r.code,
      shopName: r.shop.name,
      mealLabel: LOOKUP_MEAL_LABELS[r.shopMeal.mealType],
      status: r.status,
      statusLabel: STATUS_LABELS[r.status],
      cancelledBy: r.cancelledBy ?? null,
      cancelReason: r.cancelReason ?? null,
      editable: MERGEABLE_STATUSES.includes(r.status),
      totalVnd: r.totalVnd,
      deliveryPointId: r.deliveryPointId,
      deliveryPointName: r.deliveryPoint?.name ?? "",
      items: r.items.map((i) => {
        const ref = {
          setMealId: i.setMealId ?? null,
          dishId: i.dishId ?? null,
          customDishIds: i.customDishIds ?? [],
          itemName: i.itemName,
          kind: i.kind ?? null,
        };
        const retail = isRetailItem(ref);
        const retailPriceChanged =
          retail && (i.dish?.unitPriceVnd ?? null) !== i.unitPriceVnd;
        const noIncreaseReason: LookupNoIncreaseReason | null = isRetiredLine(r.shop.saleMode, ref)
          ? "SALE_MODE_RETIRED"
          : retailPriceChanged
            ? "RETAIL_PRICE_CHANGED"
            : isLegacyCustomItem(ref)
              ? "LEGACY_CUSTOM"
              : null;
        return {
          id: i.id,
          name: i.itemName,
          ordererName: i.ordererName,
          unitPriceVnd: i.unitPriceVnd,
          quantity: i.quantity,
          note: i.note ?? null,
          custom: isCustomItem(ref),
          retail,
          canIncrease: noIncreaseReason === null,
          noIncreaseReason,
        };
      }),
      priceTiers: (r.shop.priceTiers ?? []).map((t) => ({ id: t.id, priceVnd: t.priceVnd })),
    })),
  };
}
