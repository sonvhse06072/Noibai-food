import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { setShopLocked } from "@/lib/admin/shops";

const hasDb = Boolean(process.env.DATABASE_URL);
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

describe.skipIf(!hasDb)("setShopLocked trên Postgres thật", () => {
  const tag = randomBytes(4).toString("hex");
  const ids = { shop: `l-shop-${tag}`, dp: `l-dp-${tag}`, sm: `l-sm-${tag}` };
  const statuses = ["NEW", "COOKING", "READY", "SHIPPED", "CANCELLED"] as const;

  beforeAll(async () => {
    execFileSync(path.join(repoRoot, "node_modules", ".bin", "prisma"), ["migrate", "deploy"], {
      cwd: repoRoot,
      stdio: "inherit",
      env: process.env,
      timeout: 120_000,
    });
    await prisma.shop.create({ data: { id: ids.shop, slug: `l-${tag}`, name: `Quán ${tag}` } });
    await prisma.deliveryPoint.create({ data: { id: ids.dp, name: `DP ${tag}` } });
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
    for (const [i, status] of statuses.entries()) {
      await prisma.order.create({
        data: {
          id: `l-ord-${status}-${tag}`,
          code: `L${i}${tag}`.toUpperCase(),
          shopId: ids.shop,
          shopMealId: ids.sm,
          deliveryPointId: ids.dp,
          phoneNormalized: `09100000${i}0`,
          totalVnd: 1000,
          status,
          prevStatus: status === "COOKING" ? "NEW" : null,
          statusChangedBy: status === "COOKING" ? "SHOP" : null,
        },
      });
    }
  }, 150_000);

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { shopId: ids.shop } });
    await prisma.shopMeal.deleteMany({ where: { shopId: ids.shop } });
    await prisma.deliveryPoint.deleteMany({ where: { id: ids.dp } });
    await prisma.shop.deleteMany({ where: { id: ids.shop } });
    await prisma.$disconnect();
  });

  const byStatus = async () =>
    Object.fromEntries(
      (await prisma.order.findMany({ where: { shopId: ids.shop } })).map((o) => [o.id, o]),
    );

  it("khóa hủy đơn NEW/COOKING (không hoàn tác được), giữ READY/SHIPPED/CANCELLED; mở khóa không đổi đơn", async () => {
    const locked = await setShopLocked(ids.shop, true);
    expect(locked.ok).toBe(true);
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ids.shop } })).isLocked).toBe(true);

    const rows = await byStatus();
    for (const s of ["NEW", "COOKING"]) {
      const o = rows[`l-ord-${s}-${tag}`];
      expect(o.status).toBe("CANCELLED");
      expect(o.cancelledBy).toBe("SHOP");
      expect(o.cancelReason).toBe("Quán tạm khóa");
      expect(o.prevStatus).toBeNull();
    }
    for (const s of ["READY", "SHIPPED", "CANCELLED"]) {
      expect(rows[`l-ord-${s}-${tag}`].status).toBe(s);
    }
    expect(rows[`l-ord-READY-${tag}`].cancelReason).toBeNull();

    const unlocked = await setShopLocked(ids.shop, false);
    expect(unlocked.ok).toBe(true);
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: ids.shop } })).isLocked).toBe(false);
    const after = await byStatus();
    for (const id of Object.keys(rows)) expect(after[id].status).toBe(rows[id].status);
  });
});
