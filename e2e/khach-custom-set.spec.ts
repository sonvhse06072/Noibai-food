import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { findOrCreatePriceTier } from "../src/lib/shared-price-tier";

/* Tự chọn suất: lưới card món + thanh dính đáy, màn hình 360 px (cần database). */

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const tag = randomBytes(4).toString("hex");

const DISH_COUNT = 12;
const ids = { shop: "", dishes: [] as string[], tiers: {} as Record<number, string> };
const dishName = (i: number) => `Món ${i + 1} ${tag}`;
/** Giá món lẻ (không được hiện trên trang). */
const dishPrice = (i: number) => 12_345 + i;

const IMAGE =
  "data:image/svg+xml;utf8," +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="#84cc16"/></svg>');

const priceText = (vnd: number) => new RegExp(`^${vnd.toLocaleString("vi-VN").replace(/\./g, "\\.")}\\s*đ$`);

async function expectTouchSize(el: Locator) {
  const box = await el.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
}

async function expectNoHorizontalScroll(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(sw).toBeLessThanOrEqual(cw);
}

const dishCard = (page: Page, i: number) =>
  page.locator(`[data-builder-dish-id="${ids.dishes[i]}"] label`);

test.describe("tự chọn suất: lưới card + thanh đáy (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    const db = prisma!;
    ids.shop = (await db.shop.create({ data: { slug: `e2e-custom-${tag}`, name: `Quán tự chọn ${tag}`, saleMode: "COMBO" } })).id;
    for (let i = 0; i < DISH_COUNT; i++) {
      const dish = await db.dish.create({
        data: {
          shopId: ids.shop,
          name: dishName(i),
          priceVnd: dishPrice(i),
          sortOrder: i,
          imageUrl: i % 2 === 0 ? IMAGE : null,
        },
      });
      ids.dishes.push(dish.id);
    }
    for (const [i, priceVnd] of [35000, 40000, 50000].entries()) {
      const tier = await db.shopPriceTier.create({
        data: { shopId: ids.shop, priceVnd, sortOrder: i, priceTierId: (await findOrCreatePriceTier(db, priceVnd)).id },
      });
      ids.tiers[priceVnd] = tier.id;
    }
  });

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.shop.deleteMany({ where: { id: ids.shop } });
    await prisma.$disconnect();
  });

  test("tick 3 món, chọn mức 40.000, ghi chú, thêm vào giỏ mà không cần cuộn lên; 360px", async ({ page }) => {
    await page.goto(`/quan/${ids.shop}`);
    const b = page.getByTestId("custom-set");
    const bar = b.getByTestId("custom-set-bar");
    const add = bar.getByRole("button", { name: "Thêm suất vào giỏ" });

    // Lưới card: ảnh (nếu có) + tên + ô tick; không hiện giá món.
    await expect(b.locator("[data-builder-dish-id]")).toHaveCount(DISH_COUNT);
    await expect(dishCard(page, 0).locator("img")).toHaveAttribute("src", IMAGE);
    await expect(b).not.toContainText(/12\.3\d\d/);
    const first = await dishCard(page, 0).boundingBox();
    const second = await dishCard(page, 1).boundingBox();
    expect(Math.abs((first?.y ?? 0) - (second?.y ?? 1))).toBeLessThan(2); // 2 cột
    await expectTouchSize(dishCard(page, 0));

    // Các mức giá của quán là nút; chưa chọn món/mức thì chưa thêm được.
    const tiers = bar.getByRole("group", { name: "Mức giá suất" }).getByRole("button");
    await expect(tiers).toHaveCount(3);
    await expect(tiers.nth(0)).toHaveText(priceText(35000));
    await expect(tiers.nth(1)).toHaveText(priceText(40000));
    await expect(tiers.nth(2)).toHaveText(priceText(50000));
    await expect(add).toBeDisabled();

    // Cuộn xuống cuối lưới, chạm cả card (không phải ô tick) để chọn 3 món cuối.
    const picks = [DISH_COUNT - 3, DISH_COUNT - 2, DISH_COUNT - 1];
    await dishCard(page, DISH_COUNT - 1).scrollIntoViewIfNeeded();
    for (const i of picks) {
      await dishCard(page, i).click({ position: { x: 20, y: 20 } });
      await expect(b.getByLabel(dishName(i))).toBeChecked();
    }
    // Chạm lại thì bỏ tick, chạm nữa thì tick lại.
    await dishCard(page, picks[0]).click({ position: { x: 20, y: 20 } });
    await expect(b.getByLabel(dishName(picks[0]))).not.toBeChecked();
    await dishCard(page, picks[0]).click({ position: { x: 20, y: 20 } });
    await expect(bar.getByTestId("custom-set-count")).toHaveText("Đã chọn 3 món");
    await expect(add).toBeDisabled(); // chưa chọn mức giá

    // Thanh đáy vẫn nằm trong màn hình khi đầu lưới đã bị cuộn khỏi màn hình.
    const scrollBefore = await page.evaluate(() => window.scrollY);
    expect((await dishCard(page, 0).boundingBox())!.y).toBeLessThan(0);
    await expect(add).toBeInViewport();
    await expect(tiers.nth(1)).toBeInViewport();
    const barBox = (await bar.boundingBox())!;
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(740 + 1);

    for (let i = 0; i < 3; i++) await expectTouchSize(tiers.nth(i));
    await tiers.nth(1).click();
    await expect(tiers.nth(1)).toHaveAttribute("aria-pressed", "true");
    await expect(tiers.nth(0)).toHaveAttribute("aria-pressed", "false");

    const note = bar.getByLabel("Ghi chú");
    await expect(note).toHaveAttribute("maxlength", "200");
    expect((await note.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await note.fill("  Nhiều rau  ");
    await expectTouchSize(add);
    await expect(add).toBeEnabled();
    await add.click();
    await expect(bar.getByText("Đã thêm 1 suất vào giỏ.")).toBeVisible();
    // Không phải cuộn lên lần nào.
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);

    // Đặt lại để chọn suất mới.
    await expect(bar.getByTestId("custom-set-count")).toHaveText("Đã chọn 0 món");
    await expect(note).toHaveValue("");
    await expect(tiers.nth(1)).toHaveAttribute("aria-pressed", "false");

    // Giỏ: đúng các món, giá 40.000, ghi chú.
    const pickedIds = picks.map((i) => ids.dishes[i]).sort();
    const key = `custom:${pickedIds.join(",")}@${ids.tiers[40000]}#Nhiều rau`;
    const line = page.locator(`li[data-cart-line="${key}"]`);
    await expect(line).toHaveAttribute("data-quantity", "1");
    for (const i of picks) await expect(line).toContainText(dishName(i));
    await expect(line).toContainText(/40\.000\s*đ\/suất/);
    await expect(line.getByTestId("cart-line-note")).toHaveText("Ghi chú: Nhiều rau");
    await expect(page.getByTestId("cart-total")).toHaveText(priceText(40000));
    await expectNoHorizontalScroll(page);
  });
});
