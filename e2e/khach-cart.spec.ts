import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { findOrCreatePriceTier } from "../src/lib/shared-price-tier";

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
  tier35: "",
};

/** Ảnh suất mẫu (SVG nhúng, không cần file upload). */
const SET_IMAGE =
  "data:image/svg+xml;utf8," +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="#f59e0b"/></svg>');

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
    ids.shopA = (await db.shop.create({ data: { slug: `e2e-cart-a-${tag}`, name: `Quán giỏ A ${tag}`, saleMode: "COMBO" } })).id;
    ids.shopB = (await db.shop.create({ data: { slug: `e2e-cart-b-${tag}`, name: `Quán giỏ B ${tag}`, saleMode: "COMBO" } })).id;
    const dish = async (shopId: string, name: string, priceVnd: number, isAvailable = true) =>
      (await db.dish.create({ data: { shopId, name: `${name} ${tag}`, priceVnd, isAvailable } })).id;
    ids.rice = await dish(ids.shopA, "Cơm trắng", 10000);
    ids.egg = await dish(ids.shopA, "Trứng rán", 15000);
    ids.soup = await dish(ids.shopA, "Canh rau", 7000);
    ids.soldOut = await dish(ids.shopA, "Gà hết", 40000, false);
    // Quán A có mức giá (có phần tự chọn suất); quán B chưa có.
    ids.tier35 = (
      await db.shopPriceTier.create({
        data: { shopId: ids.shopA, priceVnd: 35000, priceTierId: (await findOrCreatePriceTier(db, 35000)).id },
      })
    ).id;
    const setMeal = async (shopId: string, name: string, priceVnd: number, dishIds: string[]) =>
      (
        await db.setMeal.create({
          data: { shopId, name: `${name} ${tag}`, priceVnd, items: { create: dishIds.map((dishId) => ({ dishId })) } },
        })
      ).id;
    ids.setA = await setMeal(ids.shopA, "Suất trứng", 30000, [ids.rice, ids.egg]);
    await db.setMeal.update({ where: { id: ids.setA }, data: { imageUrl: SET_IMAGE } });
    ids.setA2 = await setMeal(ids.shopA, "Suất canh", 20000, [ids.rice, ids.soup]);
    const dishB = await dish(ids.shopB, "Bún", 25000);
    ids.setB = await setMeal(ids.shopB, "Suất bún", 25000, [dishB]);
  });

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.shop.deleteMany({ where: { id: { in: [ids.shopA, ids.shopB] } } });
    await prisma.$disconnect();
  });

  test("quán chưa có mức giá: không có phần tự chọn suất, chỉ một dòng thông báo; suất mẫu vẫn bán", async ({
    page,
  }) => {
    await page.goto(`/quan/${ids.shopB}`);
    await expect(page.getByTestId("custom-set-no-tier")).toHaveText("Quán chưa đặt mức giá cho suất tự chọn.");
    await expect(builder(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Thêm suất vào giỏ" })).toHaveCount(0);
    await expect(page.locator("[data-builder-dish-id]")).toHaveCount(0);

    const cardB = setCard(page, ids.setB);
    await cardB.getByRole("button", { name: "Thêm một suất" }).click();
    await cardB.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(cartLine(page, `set:${ids.setB}`)).toHaveAttribute("data-quantity", "1");
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(25000));

    // Quán có mức giá thì có phần tự chọn, không có dòng thông báo.
    await page.goto(`/quan/${ids.shopA}`);
    await expect(builder(page)).toBeVisible();
    await expect(page.getByTestId("custom-set-no-tier")).toHaveCount(0);
    // Món hết không có trong danh sách tự chọn.
    await expect(builder(page).getByText(`Gà hết ${tag}`)).toHaveCount(0);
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
    await b.getByRole("button", { name: /^35\.000\s*đ$/ }).click();
    await b.getByRole("button", { name: "Thêm suất vào giỏ" }).click();

    await expect(cart(page).locator("li[data-cart-line]")).toHaveCount(3);
    await expect(cartLine(page, `set:${ids.setA2}`)).toHaveAttribute("data-quantity", "2");
    await expect(cartLine(page, `custom:${ids.egg}@${ids.tier35}`)).toHaveAttribute("data-quantity", "1");
    const total = 5 * 30000 + 2 * 20000 + 35000;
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
    await cartLine(page, `custom:${ids.egg}@${ids.tier35}`).getByRole("button", { name: /^Xóa / }).click();
    await expect(cart(page).locator("li[data-cart-line]")).toHaveCount(2);
  });

  test("suất mẫu dạng card có ảnh, các món, giá; thêm kèm ghi chú thì giỏ hiện ghi chú; 360px", async ({ page }) => {
    await page.goto(`/quan/${ids.shopA}`);
    const cardA = setCard(page, ids.setA);

    // Card: ảnh, tên, các món, giá.
    const img = cardA.getByRole("img", { name: `Suất trứng ${tag}` });
    await expect(img).toBeVisible();
    await expect(img).toHaveAttribute("src", SET_IMAGE);
    const imgBox = await img.boundingBox();
    expect(imgBox?.width ?? 0).toBeGreaterThan(200);
    await expect(cardA.getByRole("heading", { name: `Suất trứng ${tag}` })).toBeVisible();
    await expect(cardA.getByText(`Cơm trắng ${tag}`)).toBeVisible();
    await expect(cardA.getByText(`Trứng rán ${tag}`)).toBeVisible();
    await expect(cardA.getByTestId("set-meal-price")).toHaveText(priceText(30000));
    // Suất không có ảnh vẫn có ô thay thế (chữ cái đầu), không có thẻ img.
    await expect(setCard(page, ids.setA2).getByRole("img")).toHaveCount(0);

    // Trang quán không hiện giá món lẻ.
    const dishes = page.getByRole("list", { name: "Món lẻ" });
    await expect(dishes).toContainText(`Cơm trắng ${tag}`);
    await expect(dishes).not.toContainText(/\d\s*đ/);

    // Ô ghi chú tối đa 200 ký tự.
    const note = cardA.getByLabel("Ghi chú");
    await expect(note).toHaveAttribute("maxlength", "200");
    await note.fill("x".repeat(250));
    await expect(note).toHaveValue("x".repeat(200));
    await note.fill("  Ít cơm, không hành  ");

    const plus = cardA.getByRole("button", { name: "Thêm một suất" });
    const add = cardA.getByRole("button", { name: "Thêm vào giỏ" });
    await expectTouchSize(plus);
    await plus.click();
    await plus.click();
    await expectTouchSize(add);
    await add.click();
    await expect(cardA.getByText("Đã thêm 2 suất vào giỏ.")).toBeVisible();
    await expect(note).toHaveValue("");

    const noted = cartLine(page, `set:${ids.setA}#Ít cơm, không hành`);
    await expect(noted).toHaveAttribute("data-quantity", "2");
    await expect(noted.getByTestId("cart-line-note")).toHaveText("Ghi chú: Ít cơm, không hành");

    // Cùng suất không ghi chú là một dòng riêng, không hiện ghi chú.
    await plus.click();
    await add.click();
    const plain = cartLine(page, `set:${ids.setA}`);
    await expect(plain).toHaveAttribute("data-quantity", "1");
    await expect(plain.getByTestId("cart-line-note")).toHaveCount(0);
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(3 * 30000));

    // Tải lại: ghi chú vẫn còn trong giỏ.
    await page.reload();
    await expect(noted.getByTestId("cart-line-note")).toHaveText("Ghi chú: Ít cơm, không hành");
    await expectNoHorizontalScroll(page);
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
