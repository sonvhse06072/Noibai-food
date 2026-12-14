import { randomBytes, randomInt } from "node:crypto";
import { MealType, PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { getVnDate } from "../src/lib/time";

/** Tra cứu đơn theo số điện thoại (cần database). */
const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const tag = randomBytes(4).toString("hex");
const phoneA = `08${String(randomInt(0, 100_000_000)).padStart(8, "0")}`;
const phoneB = phoneA.slice(0, 9) + ((Number(phoneA[9]) + 1) % 10);
let shopId = "";
let pointId = "";
let shopMealId = "";

test.describe("khách tra cứu đơn (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    const db = prisma!;
    shopId = (await db.shop.create({ data: { slug: `e2e-lookup-${tag}`, name: `Quán tra cứu ${tag}` } })).id;
    pointId = (await db.deliveryPoint.create({ data: { name: `Điểm tra cứu ${tag}`, sortOrder: 9100 } })).id;
    const now = Date.now();
    shopMealId = (
      await db.shopMeal.create({
        data: {
          shopId,
          serviceDate: new Date(`${getVnDate()}T00:00:00.000Z`),
          mealType: MealType.LUNCH,
          openAt: new Date(now - 60_000),
          closeAt: new Date(now + 3_600_000),
        },
      })
    ).id;
    await db.order.create({
      data: {
        code: `L${tag}`.toUpperCase().slice(0, 8).padEnd(8, "X"),
        shopId,
        shopMealId,
        deliveryPointId: pointId,
        phoneNormalized: phoneA,
        status: "COOKING",
        totalVnd: 45000,
        items: { create: [{ ordererName: "Khách", itemName: `Suất lookup ${tag}`, unitPriceVnd: 45000, quantity: 1 }] },
      },
    });
  });

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.order.deleteMany({ where: { shopId } });
    await prisma.shopMeal.deleteMany({ where: { shopId } });
    await prisma.shop.deleteMany({ where: { id: shopId } });
    await prisma.deliveryPoint.deleteMany({ where: { id: pointId } });
    await prisma.$disconnect();
  });

  test("nhập số thì thấy đơn hôm nay và trạng thái; số khác không thấy", async ({ page }) => {
    await page.goto("/tra-cuu");
    const input = page.getByLabel("Số điện thoại");
    const button = page.getByRole("button", { name: "Tra cứu" });
    for (const el of [input, button]) {
      const box = await el.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await input.fill(phoneA);
    await button.click();
    const order = page.getByTestId("lookup-order");
    await expect(order).toHaveCount(1);
    await expect(order).toContainText(`Quán tra cứu ${tag}`);
    await expect(order).toContainText("Bữa trưa");
    await expect(order).toContainText(`Suất lookup ${tag}`);
    await expect(page.getByTestId("lookup-status")).toHaveText("Đang nấu");
    await expect(order).toContainText("45.000");
    const { sw, cw } = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }));
    expect(sw).toBeLessThanOrEqual(cw);

    await input.fill(phoneB);
    await button.click();
    await expect(page.getByTestId("lookup-empty")).toBeVisible();
    await expect(page.getByTestId("lookup-order")).toHaveCount(0);
  });
});
