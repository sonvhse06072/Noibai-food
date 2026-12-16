// Đọc giá hiện tại của quán từ DB cho màn xác nhận (chỉ đọc, không ghi gì).
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  isValidShopId,
  parseCart,
  repriceCart,
  type Cart,
  type PriceCatalog,
  type RepriceResult,
} from "./cart";

export type CartPricesDb = Pick<PrismaClient, "shop" | "setMeal" | "dish" | "shopPriceTier">;

/**
 * Danh mục giá của quán cho các suất/món/mức giá mà giỏ nhắc tới; null nếu quán
 * không tồn tại hoặc bị khóa.
 */
export async function loadPriceCatalog(
  shopId: string,
  cart: Cart,
  db: CartPricesDb = prisma,
): Promise<PriceCatalog | null> {
  if (!isValidShopId(shopId)) return null;
  const shop = await db.shop.findFirst({
    where: { id: shopId, isLocked: false },
    select: { saleMode: true },
  });
  if (!shop) return null;

  const setMealIds = new Set<string>();
  const dishIds = new Set<string>();
  const tierIds = new Set<string>();
  for (const line of cart.lines) {
    if (line.kind === "set") setMealIds.add(line.setMealId);
    else if (line.kind === "item") dishIds.add(line.dishId);
    else {
      for (const id of line.dishIds) dishIds.add(id);
      if (line.priceTierId) tierIds.add(line.priceTierId);
    }
  }

  const [setMeals, dishes, tiers] = await Promise.all([
    setMealIds.size
      ? db.setMeal.findMany({
          where: { id: { in: [...setMealIds] }, shopId },
          select: {
            id: true,
            name: true,
            priceVnd: true,
            isAvailable: true,
            isHidden: true,
            items: { select: { dish: { select: { isAvailable: true, isHidden: true, shopId: true } } } },
          },
        })
      : [],
    dishIds.size
      ? db.dish.findMany({
          where: { id: { in: [...dishIds] }, shopId },
          select: { id: true, name: true, unitPriceVnd: true, isAvailable: true, isHidden: true },
        })
      : [],
    tierIds.size
      ? db.shopPriceTier.findMany({
          where: { id: { in: [...tierIds] }, shopId, deletedAt: null },
          select: { id: true, priceVnd: true },
        })
      : [],
  ]);

  return {
    saleMode: shop.saleMode,
    setMeals: new Map(
      setMeals.map((s) => [
        s.id,
        {
          name: s.name,
          priceVnd: s.priceVnd,
          isAvailable: s.isAvailable,
          isHidden: s.isHidden,
          dishes: s.items.map(({ dish }) => ({
            isAvailable: dish.isAvailable,
            isHidden: dish.isHidden,
            inShop: dish.shopId === shopId,
          })),
        },
      ]),
    ),
    dishes: new Map(
      dishes.map((d) => [
        d.id,
        { name: d.name, unitPriceVnd: d.unitPriceVnd, isAvailable: d.isAvailable, isHidden: d.isHidden },
      ]),
    ),
    priceTiers: new Map(tiers.map((t) => [t.id, t.priceVnd])),
  };
}

/**
 * Tính lại giá giỏ (dữ liệu bất kỳ từ client) theo DB. null nếu quán không tồn
 * tại hoặc bị khóa.
 */
export async function checkCartPrices(
  shopId: string,
  rawCart: unknown,
  db?: CartPricesDb,
): Promise<RepriceResult | null> {
  const cart = parseCart(rawCart);
  const catalog = await loadPriceCatalog(shopId, cart, db);
  return catalog ? repriceCart(cart, catalog) : null;
}
