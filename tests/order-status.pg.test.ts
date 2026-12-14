import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { advanceOrderStatus } from "@/lib/order/status";

const hasDb = Boolean(process.env.DATABASE_URL);
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

describe.skipIf(!hasDb)("advanceOrderStatus trên Postgres thật", () => {
  const tag = randomBytes(4).toString("hex");
  const ids = {
    shop: `s-shop-${tag}`,
    dp: `s-dp-${tag}`,
    sm: `s-sm-${tag}`,
    order: `s-ord-${tag}`,
  };

  beforeAll(async () => {
    execFileSync(
      path.join(repoRoot, "node_modules", ".bin", "prisma"),
      ["migrate", "deploy"],
      {
        cwd: repoRoot,
        stdio: "inherit",
        env: process.env,
        timeout: 120_000,
      },
    );
    await prisma.shop.create({
      data: { id: ids.shop, slug: `s-${tag}`, name: `Quán ${tag}` },
    });
    await prisma.deliveryPoint.create({
      data: { id: ids.dp, name: `DP ${tag}` },
    });
    await prisma.shopMeal.create({
      data: {
        id: ids.sm,
        shopId: ids.shop,
        serviceDate: new Date("2026-12-14T00:00:00.000Z"),
        mealType: "LUNCH",
        openAt: new Date(),
        closeAt: new Date(),
        isOpen: false,
      },
    });
    await prisma.order.create({
      data: {
        id: ids.order,
        code: `T${tag}`.slice(0, 8).toUpperCase(),
        shopId: ids.shop,
        shopMealId: ids.sm,
        deliveryPointId: ids.dp,
        phoneNormalized: "0900000000",
        totalVnd: 1000,
      },
    });
  }, 150_000);

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { shopId: ids.shop } });
    await prisma.shopMeal.deleteMany({ where: { shopId: ids.shop } });
    await prisma.deliveryPoint.deleteMany({ where: { id: ids.dp } });
    await prisma.shop.deleteMany({ where: { id: ids.shop } });
    await prisma.$disconnect();
  });

  it("10 lần bấm song song với trạng thái NEW: đúng một lần thành công", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        advanceOrderStatus(prisma as never, {
          shopId: ids.shop,
          orderId: ids.order,
          seenStatus: "NEW",
        }),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const row = await prisma.order.findUniqueOrThrow({
      where: { id: ids.order },
    });
    expect(row.status).toBe("COOKING");
  });
});
