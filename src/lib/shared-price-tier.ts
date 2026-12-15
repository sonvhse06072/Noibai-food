import { Prisma, type PrismaClient } from "@prisma/client";

// Không import "@/..." ở đây: prisma/seed.ts và e2e dùng module này qua đường dẫn tương đối.

/**
 * Mức chung đang hiện với giá này; nếu giá chỉ còn ở mức đã ẩn thì hiện lại
 * chính mức đó (cùng id), chưa có thì tạo với `sortOrder`. Dùng cho seed và dữ
 * liệu thử; an toàn khi chạy song song nhờ chỉ mục duy nhất.
 */
export async function findOrCreatePriceTier(
  db: { priceTier: Pick<PrismaClient["priceTier"], "findFirst" | "create" | "update"> },
  priceVnd: number,
  sortOrder = 0,
): Promise<{ id: string; priceVnd: number; sortOrder: number }> {
  const find = () =>
    db.priceTier.findFirst({
      where: { priceVnd, deletedAt: null },
      select: { id: true, priceVnd: true, sortOrder: true },
    });
  const existing = await find();
  if (existing) return existing;
  try {
    const hidden = await db.priceTier.findFirst({
      where: { priceVnd, deletedAt: { not: null } },
      orderBy: { deletedAt: "desc" },
      select: { id: true },
    });
    if (hidden) {
      return await db.priceTier.update({
        where: { id: hidden.id },
        data: { deletedAt: null },
        select: { id: true, priceVnd: true, sortOrder: true },
      });
    }
    return await db.priceTier.create({
      data: { priceVnd, sortOrder },
      select: { id: true, priceVnd: true, sortOrder: true },
    });
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
    const raced = await find();
    if (!raced) throw err;
    return raced;
  }
}
