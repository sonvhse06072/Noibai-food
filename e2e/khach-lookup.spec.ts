import { randomBytes, randomInt } from "node:crypto";
import { MealType, PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { getVnDate } from "../src/lib/time";
import { markLookupWindowStart } from "./lookup-window";

function assertNoPhoneInUrl(url: string, phone?: string) {
  const parsed = new URL(url);
  expect(parsed.pathname).toBe("/tra-cuu");
  expect(parsed.search).toBe("");
  if (phone) {
    const digits = phone.replace(/\D/g, "");
    expect(url).not.toContain(phone);
    if (digits.length >= 6) {
      expect(url).not.toContain(digits);
      expect(url).not.toContain(digits.slice(-8));
    }
  }
}

// Báo cho spec dùng chung giới hạn IP (khach-amend) biết thời điểm lượt tra cứu cuối.
test.afterAll(() => {
  markLookupWindowStart();
});

test.describe("khách tra cứu đơn (giao diện và kiểm tra đầu vào)", () => {
  test("360px, nút >=44px, để trống hoặc khoảng trắng báo lỗi tiếng Việt và không đưa số lên URL", async ({
    page,
  }) => {
    await page.goto("/tra-cuu");
    await page.waitForLoadState("networkidle");

    const input = page.getByLabel("Số điện thoại");
    const button = page.getByRole("button", { name: "Tra cứu" });
    for (const el of [input, button]) {
      const box = await el.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    await button.click();
    const error = page.getByTestId("lookup-error");
    await expect(error).toBeVisible();
    await expect(error).toContainText("Số điện thoại không hợp lệ");
    assertNoPhoneInUrl(page.url());

    await input.fill("   ");
    await button.click();
    await expect(error).toBeVisible();
    await expect(error).toContainText("Số điện thoại không hợp lệ");
    assertNoPhoneInUrl(page.url());

    await input.fill("090123456");
    await button.click();
    await expect(error).toBeVisible();
    await expect(error).toContainText("Số điện thoại không hợp lệ");
    assertNoPhoneInUrl(page.url(), "090123456");

    const { sw, cw } = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }));
    expect(sw).toBeLessThanOrEqual(cw);
  });
});

/** Tra cứu đơn theo số điện thoại (cần database). */
const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const tag = randomBytes(4).toString("hex");
const phoneA = `08${String(randomInt(0, 100_000_000)).padStart(8, "0")}`;
const phoneB = phoneA.slice(0, 9) + ((Number(phoneA[9]) + 1) % 10);
let shopId = "";
let pointId = "";
let todayShopMealId = "";
let yesterdayShopMealId = "";

test.describe("khách tra cứu đơn (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    const db = prisma!;
    shopId = (await db.shop.create({ data: { slug: `e2e-lookup-${tag}`, name: `Quán tra cứu ${tag}`, saleMode: "COMBO" } })).id;
    pointId = (await db.deliveryPoint.create({ data: { name: `Điểm tra cứu ${tag}`, sortOrder: 9100 } })).id;
    const now = Date.now();
    const todayDate = new Date(`${getVnDate()}T00:00:00.000Z`);
    const yesterdayDate = new Date(todayDate.getTime() - 24 * 60 * 60 * 1000);
    todayShopMealId = (
      await db.shopMeal.create({
        data: {
          shopId,
          serviceDate: todayDate,
          mealType: MealType.LUNCH,
          openAt: new Date(now - 60_000),
          closeAt: new Date(now + 3_600_000),
        },
      })
    ).id;
    yesterdayShopMealId = (
      await db.shopMeal.create({
        data: {
          shopId,
          serviceDate: yesterdayDate,
          mealType: MealType.LUNCH,
          openAt: yesterdayDate,
          closeAt: yesterdayDate,
          isOpen: false,
        },
      })
    ).id;
    await db.order.create({
      data: {
        code: `L${tag}`.toUpperCase().slice(0, 8).padEnd(8, "X"),
        shopId,
        shopMealId: todayShopMealId,
        deliveryPointId: pointId,
        phoneNormalized: phoneA,
        status: "COOKING",
        // Đơn kiểu cũ (trước khi có mức giá): giá suất đã chụp 32.500 đ, không thuộc mức giá nào.
        totalVnd: 2 * 32500 + 45000,
        items: {
          create: [
            { ordererName: "Khách", itemName: `Suất lookup ${tag}`, unitPriceVnd: 45000, quantity: 1, note: `Không hành ${tag}`, createdAt: new Date(now - 2000) },
            { ordererName: "Bạn", itemName: `Suất cũ ${tag}`, unitPriceVnd: 32500, quantity: 2, createdAt: new Date(now - 1000) },
          ],
        },
      },
    });
    await db.order.create({
      data: {
        code: `Y${tag}`.toUpperCase().slice(0, 8).padEnd(8, "Z"),
        shopId,
        shopMealId: yesterdayShopMealId,
        deliveryPointId: pointId,
        phoneNormalized: phoneA,
        status: "SHIPPED",
        totalVnd: 35000,
        items: { create: [{ ordererName: "Khách", itemName: `Suất hôm qua ${tag}`, unitPriceVnd: 35000, quantity: 1 }] },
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

  test("nhập số thì thấy đơn hôm nay và trạng thái; không thấy đơn hôm qua; số khác không thấy; URL không lộ số", async ({
    page,
  }) => {
    await page.goto("/tra-cuu");
    await page.waitForLoadState("networkidle");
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
    await expect(page.getByTestId("lookup-status")).toHaveText("Đang làm");
    await expect(page.getByTestId("lookup-total")).toHaveText(/^Tổng: 110\.000\s*đ$/);
    // Ghi chú hiện dưới đúng suất; suất không ghi chú thì không có dòng ghi chú.
    const items = order.getByTestId("lookup-item");
    await expect(items).toHaveCount(2);
    await expect(items.nth(0).getByTestId("lookup-item-note")).toHaveText(`Ghi chú: Không hành ${tag}`);
    await expect(items.nth(1).getByTestId("lookup-item-note")).toHaveCount(0);
    // Không hiện giá món lẻ / giá từng suất: chỉ có tổng đơn.
    await expect(order).not.toContainText("45.000");
    await expect(order).not.toContainText("32.500");
    await expect(page.locator("body")).not.toContainText(`Suất hôm qua ${tag}`);
    assertNoPhoneInUrl(page.url(), phoneA);

    const { sw, cw } = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }));
    expect(sw).toBeLessThanOrEqual(cw);

    await input.fill(phoneB);
    await button.click();
    await expect(page.getByTestId("lookup-empty")).toBeVisible();
    await expect(page.getByTestId("lookup-order")).toHaveCount(0);
    assertNoPhoneInUrl(page.url(), phoneB);
  });
});
