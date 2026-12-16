import type { Dish, Prisma, PrismaClient, SaleMode } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { TierLimitRule } from "@/lib/order/tier-limits";
import { isSetMealOrderable } from "@/lib/quan/format";
import { findAcceptingShopIds, type KhachShopDb } from "./shops";

/**
 * Menu một quán cho khách (chỉ xem). Quán ITEM chỉ bán món lẻ (món có đơn giá);
 * quán COMBO bán suất mẫu, suất tự chọn (món chưa có đơn giá) và món lẻ / đồ
 * uống (món có đơn giá). Món hết và suất chứa món hết/ẩn vẫn hiện nhưng
 * được đánh dấu `isOrderable: false` để trang làm mờ. Món đã ẩn và suất đã ẩn
 * (người bán bấm "Ẩn với khách") không hiện.
 */

export type KhachMenuDb = KhachShopDb & Pick<PrismaClient, "dish" | "setMeal">;

export interface KhachMenuDeps {
  db?: KhachMenuDb;
  now?: () => Date;
}

/** Món đặt được khi còn (`isAvailable`) và không bị ẩn. */
export function isDishOrderable(dish: { isAvailable: boolean; isHidden: boolean }): boolean {
  return dish.isAvailable && !dish.isHidden;
}

const setMealInclude = {
  items: { include: { dish: true }, orderBy: { id: "asc" } },
} satisfies Prisma.SetMealInclude;

type SetMealRow = Prisma.SetMealGetPayload<{ include: typeof setMealInclude }>;

export type KhachDish = Dish & { isOrderable: boolean };

/** Món bán lẻ được: có đơn giá. */
export function isRetailDish<T extends { unitPriceVnd: number | null }>(
  dish: T,
): dish is T & { unitPriceVnd: number } {
  return typeof dish.unitPriceVnd === "number";
}
export type KhachSetMeal = SetMealRow & { isOrderable: boolean };

export interface KhachShopMenu {
  shop: {
    id: string;
    name: string;
    description: string | null;
    imageUrl: string | null;
    phone: string | null;
    theme: string;
    saleMode: SaleMode;
  };
  isAcceptingOrders: boolean;
  dishes: KhachDish[];
  setMeals: KhachSetMeal[];
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Menu của quán; null nếu quán không tồn tại hoặc bị khóa. */
export async function getKhachShopMenu(
  shopId: string,
  deps?: KhachMenuDeps,
): Promise<KhachShopMenu | null> {
  if (typeof shopId !== "string" || !ID_PATTERN.test(shopId)) return null;
  const db = deps?.db ?? prisma;
  const shop = await db.shop.findFirst({
    where: { id: shopId, isLocked: false },
    select: {
      id: true,
      name: true,
      description: true,
      imageUrl: true,
      phone: true,
      theme: true,
      saleMode: true,
    },
  });
  if (!shop) return null;
  const orderBy = [
    { sortOrder: "asc" as const },
    { createdAt: "asc" as const },
    { id: "asc" as const },
  ];
  const [dishes, setMeals, accepting] = await Promise.all([
    db.dish.findMany({ where: { shopId: shop.id, isHidden: false }, orderBy }),
    db.setMeal.findMany({
      where: { shopId: shop.id, isHidden: false },
      include: setMealInclude,
      orderBy,
    }),
    findAcceptingShopIds([shop.id], { db, now: deps?.now }),
  ]);
  return {
    shop,
    isAcceptingOrders: accepting.has(shop.id),
    dishes: dishes.map((d) => ({ ...d, isOrderable: isDishOrderable(d) })),
    setMeals: setMeals.map((s) => ({ ...s, isOrderable: isSetMealOrderable(s) })),
  };
}

/* ------------------------- Nhóm món + giới hạn theo mức ------------------------- */

export type KhachTierLimitDb = Pick<PrismaClient, "shopDishGroup" | "shopTierLimit">;

export interface KhachDishGroup {
  id: string;
  name: string;
}

export interface KhachCustomSetLimits {
  /** Nhóm món của quán theo thứ tự hiển thị. */
  groups: KhachDishGroup[];
  /** Mức giá chung (PriceTier id) → giới hạn; mức không có = không giới hạn. */
  rules: Record<string, TierLimitRule>;
}

/**
 * Nhóm món và giới hạn chọn món của quán cho các mức giá chung đang dùng (để
 * builder tự chọn suất đếm theo nhóm, làm mờ mức không hợp, chặn tick). Server
 * vẫn kiểm lại khi đặt đơn.
 */
export async function getKhachCustomSetLimits(
  shopId: string,
  sharedTierIds: readonly (string | null)[],
  deps?: { db?: KhachTierLimitDb },
): Promise<KhachCustomSetLimits> {
  if (typeof shopId !== "string" || !ID_PATTERN.test(shopId)) return { groups: [], rules: {} };
  const db = deps?.db ?? prisma;
  const tierIds = [...new Set(sharedTierIds.filter((id): id is string => Boolean(id)))];
  const [groups, limits] = await Promise.all([
    db.shopDishGroup.findMany({
      where: { shopId },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: { id: true, name: true },
    }),
    tierIds.length === 0
      ? Promise.resolve([])
      : db.shopTierLimit.findMany({
          where: { shopId, priceTierId: { in: tierIds } },
          select: {
            priceTierId: true,
            maxDishes: true,
            groups: { select: { groupId: true, maxCount: true } },
          },
        }),
  ]);
  const rules: Record<string, TierLimitRule> = {};
  for (const l of limits) {
    rules[l.priceTierId] = {
      maxTotal: l.maxDishes,
      groupMax: Object.fromEntries(l.groups.map((g) => [g.groupId, g.maxCount])),
    };
  }
  return { groups: groups.map((g) => ({ id: g.id, name: g.name })), rules };
}
