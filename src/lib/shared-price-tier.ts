import { Prisma, type PrismaClient } from "@prisma/client";

// Không import "@/..." ở đây: prisma/seed.ts và e2e dùng module này qua đường dẫn tương đối.

/**
 * Mức chung đang hiện với giá này; chưa có thì tạo với `sortOrder`. Dùng cho
 * seed và dữ liệu thử; an toàn khi chạy song song nhờ chỉ mục duy nhất.
 */
export async function findOrCreatePriceTier(
  db: { priceTier: Pick<PrismaClient["priceTier"], "findFirst" | "create"> },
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
