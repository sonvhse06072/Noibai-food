import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import {
  countDishesWithoutUnitPrice,
  createDish,
  listShopDishes,
  updateDish,
} from "@/lib/quan/dishes";

/**
 * Đơn giá món trên Postgres thật (tự chạy `prisma migrate deploy` trong beforeAll).
 * Bỏ qua khi không có DATABASE_URL.
 */
const hasDb = Boolean(process.env.DATABASE_URL);
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

describe.skipIf(!hasDb)("đơn giá món (Dish.unitPriceVnd) trên Postgres thật", () => {
  const tag = randomBytes(4).toString("hex");
  const ids = { item: `up-item-${tag}`, combo: `up-combo-${tag}` };

  beforeAll(async () => {
    execFileSync(path.join(repoRoot, "node_modules", ".bin", "prisma"), ["migrate", "deploy"], {
      cwd: repoRoot,
      stdio: "inherit",
      env: process.env,
      timeout: 120_000,
    });
    await prisma.shop.createMany({
      data: [
        { id: ids.item, slug: ids.item, name: `Quán lẻ ${tag}`, saleMode: "ITEM" },
        { id: ids.combo, slug: ids.combo, name: `Quán suất ${tag}`, saleMode: "COMBO" },
      ],
    });
  }, 150_000);

  afterAll(async () => {
    await prisma.dish.deleteMany({ where: { shopId: { in: [ids.item, ids.combo] } } });
    await prisma.shop.deleteMany({ where: { id: { in: [ids.item, ids.combo] } } });
  });

  it("quán ITEM bắt buộc đơn giá hợp lệ; quán COMBO cho để trống", async () => {
    for (const unitPrice of ["", "500", "1.500", "2.000.000"]) {
      const res = await createDish(ids.item, { name: `Sai ${unitPrice}`, unitPrice });
      expect(res.ok, unitPrice).toBe(false);
    }
    expect(await prisma.dish.count({ where: { shopId: ids.item } })).toBe(0);

    const ok = await createDish(ids.item, { name: "Phở", unitPrice: "45.000" });
    expect(ok).toMatchObject({ ok: true, dish: { unitPriceVnd: 45000, priceVnd: null } });

    const combo = await createDish(ids.combo, { name: "Cơm", unitPrice: "" });
    expect(combo).toMatchObject({ ok: true, dish: { unitPriceVnd: null, priceVnd: null } });
  });

  it("giá cũ Dish.priceVnd không được đọc hay ghi", async () => {
    const legacy = await prisma.dish.create({
      data: { shopId: ids.item, name: "Món cũ", priceVnd: 30000 },
    });
    // Giá cũ không được coi là đơn giá: món vẫn bị tính là chưa có đơn giá.
    expect(await countDishesWithoutUnitPrice(ids.item)).toBe(1);
    expect((await listShopDishes(ids.item)).find((d) => d.id === legacy.id)?.unitPriceVnd).toBeNull();
    // Sửa món ITEM không có đơn giá thì bị từ chối dù có giá cũ.
    expect(await updateDish(ids.item, legacy.id, { name: "Món cũ" })).toMatchObject({ ok: false });

    const updated = await updateDish(ids.item, legacy.id, {
      name: "Món cũ",
      unitPrice: "25000",
      priceVnd: 1,
    } as never);
    expect(updated).toMatchObject({ ok: true, dish: { unitPriceVnd: 25000 } });
    const row = await prisma.dish.findUniqueOrThrow({ where: { id: legacy.id } });
    expect(row.priceVnd).toBe(30000);
    expect(row.unitPriceVnd).toBe(25000);
    expect(await countDishesWithoutUnitPrice(ids.item)).toBe(0);
  });
});
