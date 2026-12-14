import type { OrderStatus, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/lib/db";
import { createRequestRateLimiter, type RequestRateLimiter } from "@/lib/auth/ratelimit";
import { DIRECT_CLIENT_KEY } from "@/lib/client-ip";
import { STATUS_LABELS } from "@/lib/order/status";
import { validatePhone } from "@/lib/phone";
import { vnServiceDate } from "@/lib/quan/shop-meal";

export const LOOKUP_LIMIT_PER_MINUTE = 10;

export const LOOKUP_RATE_LIMITED_MESSAGE =
  "Bạn tra cứu quá nhanh. Vui lòng thử lại sau ít phút.";

export const LOOKUP_MEAL_LABELS = { LUNCH: "Bữa trưa", DINNER: "Bữa tối" } as const;

export interface LookupOrder {
  code: string;
  shopName: string;
  mealLabel: string;
  status: OrderStatus;
  statusLabel: string;
  totalVnd: number;
  items: { name: string; quantity: number }[];
}

export type LookupResult =
  | { ok: true; phone: string; orders: LookupOrder[] }
  | { ok: false; code: "INVALID_PHONE" | "RATE_LIMITED"; message: string };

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
      totalVnd: true,
      shop: { select: { name: true } },
      shopMeal: { select: { mealType: true } },
      items: {
        orderBy: { id: "asc" },
        select: { itemName: true, quantity: true },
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
      totalVnd: r.totalVnd,
      items: r.items.map((i) => ({ name: i.itemName, quantity: i.quantity })),
    })),
  };
}
