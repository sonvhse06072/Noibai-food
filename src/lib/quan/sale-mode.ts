import type { PrismaClient, SaleMode } from "@prisma/client";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";

/** Kiểu bán của quán; null nếu quán không tồn tại. */
export async function getShopSaleMode(
  shopId: string,
  db: { shop: Pick<PrismaClient["shop"], "findUnique"> } = prisma,
): Promise<SaleMode | null> {
  const shop = await db.shop.findUnique({
    where: { id: shopId },
    select: { saleMode: true },
  });
  return shop?.saleMode ?? null;
}

/** Quán có dùng "Suất mẫu" và "Mức giá" không: chỉ quán bán suất (COMBO). */
export function shopUsesSetMeals(saleMode: SaleMode | null): boolean {
  return saleMode === "COMBO";
}

/**
 * Chặn trang/action chỉ dành cho quán bán suất (Suất mẫu, Mức giá): quán bán
 * món lẻ (hoặc quán không tồn tại) bị chuyển về trang Món, kể cả khi gõ thẳng
 * URL. `shopId` lấy từ phiên.
 */
export async function redirectUnlessComboShop(
  shopId: string,
  db?: { shop: Pick<PrismaClient["shop"], "findUnique"> },
): Promise<void> {
  if (!shopUsesSetMeals(await getShopSaleMode(shopId, db))) redirect("/quan/mon");
}
