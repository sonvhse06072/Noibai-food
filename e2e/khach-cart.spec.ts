import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Locator, type Page } from "@playwright/test";

/* Giỏ hàng trên trang quán (cần database; bỏ qua nếu không có DATABASE_URL). */

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const tag = randomBytes(4).toString("hex");

const ids = {
  shopA: "",
  shopB: "",
  rice: "",
  egg: "",
  soup: "",
  soldOut: "",
  setA: "",
  setA2: "",
  setB: "",
};

const priceText = (vnd: number) => new RegExp(`^${vnd.toLocaleString("vi-VN").replace(/\./g, "\\.")}\\s*đ$`);

async function expectNoHorizontalScroll(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(sw).toBeLessThanOrEqual(cw);
}

async function expectTouchSize(el: Locator) {
  const box = await el.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
}

const setCard = (page: Page, id: string) => page.locator(`li[data-set-meal-id="${id}"]`);
const cart = (page: Page) => page.getByTestId("cart");
const cartLine = (page: Page, key: string) => page.locator(`li[data-cart-line="${key}"]`);
const builder = (page: Page) => page.getByTestId("custom-set");

test.describe("giỏ hàng của khách (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    const db = prisma!;
    ids.shopA = (await db.shop.create({ data: { slug: `e2e-cart-a-${tag}`, name: `Quán giỏ A ${tag}` } })).id;
    ids.shopB = (await db.shop.create({ data: { slug: `e2e-cart-b-${tag}`, name: `Quán giỏ B ${tag}` } })).id;
    const dish = async (shopId: string, name: string, priceVnd: number, isAvailable = true) =>
      (await db.dish.create({ data: { shopId, name: `${name} ${tag}`, priceVnd, isAvailable } })).id;
    ids.rice = await dish(ids.shopA, "Cơm trắng", 10000);
    ids.egg = await dish(ids.shopA, "Trứng rán", 15000);
    ids.soup = await dish(ids.shopA, "Canh rau", 7000);
    ids.soldOut = await dish(ids.shopA, "Gà hết", 40000, false);
    const setMeal = async (shopId: string, name: string, priceVnd: number, dishIds: string[]) =>
      (
        await db.setMeal.create({
          data: { shopId, name: `${name} ${tag}`, priceVnd, items: { create: dishIds.map((dishId) => ({ dishId })) } },
        })
      ).id;
    ids.setA = await setMeal(ids.shopA, "Suất trứng", 30000, [ids.rice, ids.egg]);
    ids.setA2 = await setMeal(ids.shopA, "Suất canh", 20000, [ids.rice, ids.soup]);
    const dishB = await dish(ids.shopB, "Bún", 25000);
    ids.setB = await setMeal(ids.shopB, "Suất bún", 25000, [dishB]);
  });

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.shop.deleteMany({ where: { id: { in: [ids.shopA, ids.shopB] } } });
    await prisma.$disconnect();
  });

  test("tự chọn 3 món: giá suất bằng tổng 3 món, thêm vào giỏ", async ({ page }) => {
    await page.goto(`/quan/${ids.shopA}`);
    const b = builder(page);
    await expect(b.getByTestId("custom-set-price")).toHaveText(priceText(0));
    await expect(b.getByRole("button", { name: "Thêm vào giỏ" })).toBeDisabled();
    // Món hết không có trong danh sách tự chọn.
    await expect(b.getByText(`Gà hết ${tag}`)).toHaveCount(0);

    await b.getByLabel(`Cơm trắng ${tag}`).check();
    await expect(b.getByTestId("custom-set-price")).toHaveText(priceText(10000));
    await b.getByLabel(`Trứng rán ${tag}`).check();
    await b.getByLabel(`Canh rau ${tag}`).check();
    await expect(b.getByTestId("custom-set-price")).toHaveText(priceText(10000 + 15000 + 7000));
    await expect(b.getByText("Giá suất (3 món)")).toBeVisible();

    await b.getByRole("button", { name: "Thêm một suất" }).click();
    await b.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(b.getByText("Đã thêm 1 suất vào giỏ.")).toBeVisible();

    const key = `custom:${[ids.rice, ids.egg, ids.soup].sort().join(",")}`;
    await expect(cartLine(page, key)).toHaveAttribute("data-quantity", "1");
    await expect(cartLine(page, key)).toContainText("Suất tự chọn:");
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(32000));
    // Sau khi thêm, bỏ tick để chọn suất mới.
    await expect(b.getByTestId("custom-set-price")).toHaveText(priceText(0));
    await expectNoHorizontalScroll(page);
  });

  test("bấm + 5 lần ra 5 suất giống nhau; nhiều suất khác nhau cùng giỏ; tải lại vẫn còn; mỗi quán một giỏ", async ({
    page,
  }) => {
    await page.goto(`/quan/${ids.shopA}`);
    await expect(cart(page).getByText("Giỏ đang trống.")).toBeVisible();

    const cardA = setCard(page, ids.setA);
    const plus = cardA.getByRole("button", { name: "Thêm một suất" });
    const minus = cardA.getByRole("button", { name: "Bớt một suất" });
    await expectTouchSize(plus);
    await expectTouchSize(minus);
    await expect(cardA.getByRole("button", { name: "Thêm vào giỏ" })).toBeDisabled();
    for (let i = 0; i < 5; i++) await plus.click();
    await expect(cardA.getByTestId("stepper-value")).toHaveText("5");
    await cardA.getByRole("button", { name: "Thêm vào giỏ" }).click();

    const lineA = cartLine(page, `set:${ids.setA}`);
    await expect(lineA).toHaveAttribute("data-quantity", "5");
    await expect(cart(page).locator("li[data-cart-line]")).toHaveCount(1);
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(5 * 30000));

    // Thêm suất mẫu khác và một suất tự chọn vào cùng giỏ.
    const cardA2 = setCard(page, ids.setA2);
    await cardA2.getByRole("button", { name: "Thêm một suất" }).click();
    await cardA2.getByRole("button", { name: "Thêm một suất" }).click();
    await cardA2.getByRole("button", { name: "Thêm vào giỏ" }).click();
    const b = builder(page);
    await b.getByLabel(`Trứng rán ${tag}`).check();
    await b.getByRole("button", { name: "Thêm một suất" }).click();
    await b.getByRole("button", { name: "Thêm vào giỏ" }).click();

    await expect(cart(page).locator("li[data-cart-line]")).toHaveCount(3);
    await expect(cartLine(page, `set:${ids.setA2}`)).toHaveAttribute("data-quantity", "2");
    await expect(cartLine(page, `custom:${ids.egg}`)).toHaveAttribute("data-quantity", "1");
    const total = 5 * 30000 + 2 * 20000 + 15000;
    await expect(cart(page).getByTestId("cart-portions")).toHaveText("8 suất");
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(total));

    // Thêm lại suất giống hệt thì gộp vào dòng cũ.
    await plus.click();
    await cardA.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(lineA).toHaveAttribute("data-quantity", "6");
    // Nút −/+ trong giỏ.
    await lineA.getByRole("button", { name: "Bớt một suất" }).click();
    await expect(lineA).toHaveAttribute("data-quantity", "5");
    await expectTouchSize(lineA.getByRole("button", { name: "Thêm một suất" }));
    await expectNoHorizontalScroll(page);

    // Tải lại trang: giỏ vẫn còn.
    await page.reload();
    await expect(cart(page).locator("li[data-cart-line]")).toHaveCount(3);
    await expect(lineA).toHaveAttribute("data-quantity", "5");
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(total));

    // Quán khác có giỏ riêng.
    await page.goto(`/quan/${ids.shopB}`);
    await expect(cart(page).getByText("Giỏ đang trống.")).toBeVisible();
    const cardB = setCard(page, ids.setB);
    await cardB.getByRole("button", { name: "Thêm một suất" }).click();
    await cardB.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(25000));

    await page.goto(`/quan/${ids.shopA}`);
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(total));
    await expect(cartLine(page, `set:${ids.setB}`)).toHaveCount(0);

    const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("cart:")).sort());
    expect(keys).toEqual([`cart:${ids.shopA}`, `cart:${ids.shopB}`].sort());

    // Xóa dòng.
    await cartLine(page, `custom:${ids.egg}`).getByRole("button", { name: /^Xóa / }).click();
    await expect(cart(page).locator("li[data-cart-line]")).toHaveCount(2);
  });

  test("giỏ tối đa 50 suất; localStorage hỏng không làm lỗi trang", async ({ page }) => {
    await page.goto(`/quan/${ids.shopA}`);
    await page.evaluate((shopId) => localStorage.setItem(`cart:${shopId}`, "{hỏng"), ids.shopA);
    await page.reload();
    await expect(cart(page).getByText("Giỏ đang trống.")).toBeVisible();

    const cardA = setCard(page, ids.setA);
    const plus = cardA.getByRole("button", { name: "Thêm một suất" });
    for (let i = 0; i < 52; i++) {
      if (await plus.isDisabled()) break;
      await plus.click();
    }
    await expect(cardA.getByTestId("stepper-value")).toHaveText("50");
    await expect(plus).toBeDisabled();
    await cardA.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(cart(page).getByTestId("cart-portions")).toHaveText("50 suất");
    await expect(page.getByText("Giỏ đã đủ 50 suất.").first()).toBeVisible();
    await expect(setCard(page, ids.setA2).getByRole("button", { name: "Thêm một suất" })).toBeDisabled();
    await expect(cartLine(page, `set:${ids.setA}`).getByRole("button", { name: "Thêm một suất" })).toBeDisabled();
    await expectNoHorizontalScroll(page);
  });
});
