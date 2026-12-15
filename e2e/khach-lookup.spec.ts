import { randomBytes, randomInt } from "node:crypto";
import { MealType, PrismaClient } from "@prisma/client";
import { expect, test, type Locator } from "@playwright/test";
import { getVnDate } from "../src/lib/time";
import { markLookupWindowStart } from "./lookup-window";

/** Phần tử giá cao đúng một dòng: không tách dòng giữa số và "đ". */
async function expectSingleLine(el: Locator) {
  await expect(el).toBeVisible();
  const { height, lineHeight } = await el.evaluate((node) => {
    const style = getComputedStyle(node);
    const lh = parseFloat(style.lineHeight);
    return {
      height: node.getBoundingClientRect().height,
      lineHeight: Number.isFinite(lh) ? lh : parseFloat(style.fontSize) * 1.5,
    };
  });
  expect(height).toBeGreaterThan(0);
  expect(height).toBeLessThan(lineHeight * 1.5);
}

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
const phoneC = `08${String(randomInt(0, 100_000_000)).padStart(8, "0")}`;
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
    // Đơn có món lẻ; quán đổi giá quẩy 5.000 → 7.000 đ sau khi khách đặt.
    const quay = await db.dish.create({
      data: { shopId, name: `Quẩy ${tag}`, priceVnd: null, unitPriceVnd: 7000 },
    });
    await db.order.create({
      data: {
        code: `M${tag}`.toUpperCase().slice(0, 8).padEnd(8, "X"),
        shopId,
        shopMealId: todayShopMealId,
        deliveryPointId: pointId,
        phoneNormalized: phoneC,
        status: "NEW",
        totalVnd: 3 * 45000 + 2 * 5000 + 5000,
        items: {
          create: [
            { ordererName: "Hà", itemName: `Bún chả ${tag}`, unitPriceVnd: 45000, quantity: 3, createdAt: new Date(now - 3000) },
            { ordererName: "Hà", itemName: `Trà đá ${tag}`, unitPriceVnd: 5000, quantity: 2, kind: "RETAIL", note: `Ít đá ${tag}`, createdAt: new Date(now - 2000) },
            { ordererName: "Hà", itemName: `Quẩy ${tag}`, unitPriceVnd: 5000, quantity: 1, kind: "RETAIL", dishId: quay.id, createdAt: new Date(now - 1000) },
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
    await prisma.dish.deleteMany({ where: { shopId } });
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
    // Đơn gộp nhiều tên: giữ tên theo từng dòng, không có dòng "Người đặt" chung.
    await expect(order.getByTestId("lookup-orderer")).toHaveCount(0);
    await expect(items.nth(0).getByTestId("lookup-item-orderer")).toHaveText("— Khách");
    await expect(items.nth(1).getByTestId("lookup-item-orderer")).toHaveText("— Bạn");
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

  test("dòng món lẻ hiện '2 × Trà đá — 5.000 đ' kèm tổng dòng; quán đổi giá thì vẫn hiện giá đã chụp; 360px", async ({
    page,
  }) => {
    await page.goto("/tra-cuu");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Số điện thoại").fill(phoneC);
    await page.getByRole("button", { name: "Tra cứu" }).click();
    const order = page.getByTestId("lookup-order");
    await expect(order).toHaveCount(1);
    const items = order.getByTestId("lookup-item");
    await expect(items).toHaveCount(3);
    await expect(items.nth(0)).toContainText(`3 × Bún chả ${tag}`);
    await expect(items.nth(0).getByTestId("lookup-item-retail")).toHaveCount(0);
    await expect(items.nth(1).getByTestId("lookup-item-retail")).toContainText(`2 × Trà đá ${tag} — 5.000 đ`);
    await expect(items.nth(1).getByTestId("lookup-item-total")).toHaveText("10.000 đ");
    await expect(items.nth(1).getByTestId("lookup-item-note")).toHaveText(`Ghi chú: Ít đá ${tag}`);
    // Quẩy: giá đã chụp 5.000 đ, không phải giá mới 7.000 đ.
    await expect(items.nth(2).getByTestId("lookup-item-retail")).toContainText(`1 × Quẩy ${tag} — 5.000 đ`);
    await expect(items.nth(2).getByTestId("lookup-item-total")).toHaveText("5.000 đ");
    await expect(order).not.toContainText("7.000");
    await expect(order).not.toContainText("đ/món");
    await expect(page.getByTestId("lookup-total")).toHaveText(/^Tổng: 150\.000\s*đ$/);
    // 3 bún chả + 2 trà đá + 1 quẩy cùng tên "Hà": tên hiện đúng một lần ở đầu đơn.
    await expect(order.getByTestId("lookup-orderer")).toHaveText("Người đặt: Hà");
    await expect(order.getByTestId("lookup-item-orderer")).toHaveCount(0);
    await expect(order.getByRole("list").first()).not.toContainText("Hà");
    // 360px: giá từng dòng và tổng cao đúng một dòng.
    expect(page.viewportSize()?.width).toBe(360);
    for (let i = 1; i < 3; i++) await expectSingleLine(items.nth(i).getByTestId("lookup-item-total"));
    await expectSingleLine(order.getByTestId("lookup-total-amount"));
    const { sw, cw } = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }));
    expect(sw).toBeLessThanOrEqual(cw);
    for (const el of [order.getByRole("button", { name: "Sửa đơn" }), order.getByRole("button", { name: "Hủy đơn" })]) {
      const box = await el.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });
});
