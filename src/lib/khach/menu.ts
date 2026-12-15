import type { Dish, Prisma, PrismaClient, SaleMode } from "@prisma/client";
import { prisma } from "@/lib/db";
import { isSetMealOrderable } from "@/lib/quan/format";
import { findAcceptingShopIds, type KhachShopDb } from "./shops";

/**
 * Menu một quán cho khách (chỉ xem). Quán ITEM chỉ bán món lẻ (món có đơn giá);
 * quán COMBO bán suất mẫu, suất tự chọn (món chưa có đơn giá) và món lẻ / đồ
 * uống (món có đơn giá). Món hết/ẩn và suất chứa món hết/ẩn vẫn
 * hiện nhưng được đánh dấu `isOrderable: false` để trang làm mờ. Suất đã ẩn
 * (người bán bấm "Ẩn suất") không hiện.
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
    db.dish.findMany({ where: { shopId: shop.id }, orderBy }),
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
