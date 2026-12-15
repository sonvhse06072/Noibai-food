import type { PrismaClient, SaleMode } from "@prisma/client";
import { prisma } from "@/lib/db";

/** Kiểu bán của quán (chưa ảnh hưởng hành vi); null nếu quán không tồn tại. */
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
