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
  soldOutB: "",
  tier35: "",
  // Quán món lẻ (ITEM).
  shopItem: "",
  bunCha: "",
  traDa: "",
  quay: "",
  unpriced: "",
  itemSoldOut: "",
  itemSet: "",
  // Quán suất (COMBO) có món lẻ / đồ uống.
  shopCombo: "",
  comboRice: "",
  comboTea: "",
  comboSet: "",
  comboTier: "",
  // Quán giống dữ liệu seed "Bún Phở Sân Bay" (món lẻ).
  shopBunPho: "",
  bunPhoBunCha: "",
  // Quán dùng để đổi kiểu bán.
  shopSwitch: "",
  switchSet: "",
  switchDish: "",
};

/** Ảnh suất mẫu (SVG nhúng, không cần file upload). */
const SET_IMAGE =
  "data:image/svg+xml;utf8," +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="#f59e0b"/></svg>');

const priceText = (vnd: number) => new RegExp(`^${vnd.toLocaleString("vi-VN").replace(/\./g, "\\.")}\\s*đ$`);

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
    ids.soldOutB = await dish(ids.shopB, "Chả hết", 20000, false);
    ids.setB = await setMeal(ids.shopB, "Suất bún", 25000, [dishB]);

    const priced = async (shopId: string, name: string, unitPriceVnd: number | null, isAvailable = true) =>
      (await db.dish.create({ data: { shopId, name: `${name} ${tag}`, unitPriceVnd, isAvailable } })).id;

    ids.shopItem = (await db.shop.create({ data: { slug: `e2e-cart-item-${tag}`, name: `Quán bún ${tag}`, saleMode: "ITEM" } })).id;
    ids.bunCha = await priced(ids.shopItem, "Bún chả", 45000);
    ids.traDa = await priced(ids.shopItem, "Trà đá", 5000);
    ids.quay = await priced(ids.shopItem, "Quẩy", 5000);
    ids.unpriced = await priced(ids.shopItem, "Món chưa giá", null);
    ids.itemSoldOut = await priced(ids.shopItem, "Nem hết", 20000, false);
    // Suất của quán ITEM (dữ liệu cũ) không được hiện.
    ids.itemSet = await setMeal(ids.shopItem, "Suất cũ", 30000, [ids.bunCha]);
    await db.shopPriceTier.create({
      data: { shopId: ids.shopItem, priceVnd: 35000, priceTierId: (await findOrCreatePriceTier(db, 35000)).id },
    });

    ids.shopCombo = (await db.shop.create({ data: { slug: `e2e-cart-combo-${tag}`, name: `Quán cơm ${tag}`, saleMode: "COMBO" } })).id;
    ids.comboRice = await priced(ids.shopCombo, "Cơm gà", null);
    ids.comboTea = await priced(ids.shopCombo, "Trà đá", 5000);
    ids.comboSet = await setMeal(ids.shopCombo, "Suất gà", 40000, [ids.comboRice]);
    ids.comboTier = (
      await db.shopPriceTier.create({
        data: { shopId: ids.shopCombo, priceVnd: 35000, priceTierId: (await findOrCreatePriceTier(db, 35000)).id },
      })
    ).id;

    // Giống quán seed "Bún Phở Sân Bay" (prisma/seed.ts): cùng tên, mô tả, món, đơn giá.
    ids.shopBunPho = (
      await db.shop.create({
        data: {
          slug: `e2e-cart-bunpho-${tag}`,
          name: "Bún Phở Sân Bay",
          description: "Bún bò, phở bò, bún chả nóng hổi phục vụ trưa và tối.",
          saleMode: "ITEM",
        },
      })
    ).id;
    for (const [i, d] of [
      { name: "Phở bò tái", description: "Phở bò tái nước dùng xương.", unitPriceVnd: 50_000 },
      { name: "Bún chả Hà Nội", description: "Bún chả nướng than hoa.", unitPriceVnd: 45_000 },
      { name: "Bún bò Huế", description: "Bún bò Huế cay nhẹ.", unitPriceVnd: 45_000 },
      { name: "Quẩy", description: "Hai chiếc quẩy giòn.", unitPriceVnd: 5_000 },
      { name: "Trà đá", description: "Một cốc trà đá.", unitPriceVnd: 5_000 },
    ].entries()) {
      const id = (await db.dish.create({ data: { shopId: ids.shopBunPho, sortOrder: i, ...d } })).id;
      if (d.name === "Bún chả Hà Nội") ids.bunPhoBunCha = id;
    }

    ids.shopSwitch = (await db.shop.create({ data: { slug: `e2e-cart-switch-${tag}`, name: `Quán đổi ${tag}`, saleMode: "COMBO" } })).id;
    ids.switchDish = await priced(ids.shopSwitch, "Phở bò", 50000);
    const switchRice = await priced(ids.shopSwitch, "Cơm rang", null);
    ids.switchSet = await setMeal(ids.shopSwitch, "Suất rang", 35000, [switchRice]);
  });

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.shop.deleteMany({
      where: {
        id: { in: [ids.shopA, ids.shopB, ids.shopItem, ids.shopCombo, ids.shopBunPho, ids.shopSwitch].filter(Boolean) },
      },
    });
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
    // Quán suất chưa có mức giá vẫn giữ mục "Món trong suất"; món hết bị mờ.
    const setDishes = page.getByRole("list", { name: "Món trong suất", exact: true });
    await expect(setDishes).toContainText(`Bún ${tag}`);
    await expect(setDishes).not.toContainText(/\d\s*đ/);
    await expect(setDishes.locator(`li[data-dish-id="${ids.soldOutB}"]`)).toHaveAttribute("data-orderable", "false");
    await expect(setDishes.locator(`li[data-dish-id="${ids.soldOutB}"]`)).toContainText("Hết món");

    const cardB = setCard(page, ids.setB);
    // Số lượng mặc định 1: bấm "Thêm vào giỏ" ngay là thêm 1 suất.
    await expect(cardB.getByTestId("stepper-value")).toHaveText("1");
    await expect(cardB.getByTestId("in-cart")).toHaveCount(0);
    await cardB.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(cartLine(page, `set:${ids.setB}`)).toHaveAttribute("data-quantity", "1");
    await expect(cardB.getByTestId("in-cart")).toHaveText("Trong giỏ: 1");
    await expect(cardB.getByTestId("stepper-value")).toHaveText("1");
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
    // Giỏ trống thì không hiện khối giỏ (trang ngắn hơn).
    await expect(cart(page)).toHaveCount(0);

    const cardA = setCard(page, ids.setA);
    const plus = cardA.getByRole("button", { name: "Thêm một suất" });
    const minus = cardA.getByRole("button", { name: "Bớt một suất" });
    await expectTouchSize(plus);
    await expectTouchSize(minus);
    // Mặc định 1, nút thêm bật sẵn, không bớt xuống dưới 1.
    await expect(cardA.getByTestId("stepper-value")).toHaveText("1");
    await expect(cardA.getByRole("button", { name: "Thêm vào giỏ" })).toBeEnabled();
    await expect(minus).toBeDisabled();
    for (let i = 0; i < 4; i++) await plus.click();
    await expect(cardA.getByTestId("stepper-value")).toHaveText("5");
    await cardA.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(cardA.getByTestId("in-cart")).toHaveText("Trong giỏ: 5");
    await expect(cardA.getByTestId("stepper-value")).toHaveText("1");

    const lineA = cartLine(page, `set:${ids.setA}`);
    await expect(lineA).toHaveAttribute("data-quantity", "5");
    await expect(cart(page).locator("li[data-cart-line]")).toHaveCount(1);
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(5 * 30000));

    // Thêm suất mẫu khác và một suất tự chọn vào cùng giỏ.
    const cardA2 = setCard(page, ids.setA2);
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
    await cardA.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(lineA).toHaveAttribute("data-quantity", "6");
    await expect(cardA.getByTestId("in-cart")).toHaveText("Trong giỏ: 6");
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
    await expect(cart(page)).toHaveCount(0);
    const cardB = setCard(page, ids.setB);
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

    // Quán có khối tự chọn suất: không có mục "Món trong suất" (món đã hiện trong khối tự chọn,
    // không kèm giá).
    await expect(page.getByRole("heading", { name: "Món trong suất" })).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Món trong suất", exact: true })).toHaveCount(0);
    await expect(builder(page)).toContainText(`Cơm trắng ${tag}`);
    await expect(builder(page).locator("fieldset")).not.toContainText(/\d\s*đ/);

    // Ghi chú thu gọn: chỉ có nút "+ Ghi chú"; bấm thì mở ô và có con trỏ. Tối đa 200 ký tự.
    await expect(page.locator("textarea")).toHaveCount(0);
    const openNote = cardA.getByRole("button", { name: "+ Ghi chú" });
    await expectTouchSize(openNote);
    await openNote.click();
    const note = cardA.getByLabel("Ghi chú");
    await expect(note).toBeFocused();
    await expect(note).toHaveAttribute("maxlength", "200");
    await note.fill("x".repeat(250));
    await expect(note).toHaveValue("x".repeat(200));
    await note.fill("  Ít cơm, không hành  ");

    const plus = cardA.getByRole("button", { name: "Thêm một suất" });
    const add = cardA.getByRole("button", { name: "Thêm vào giỏ" });
    await expectTouchSize(plus);
    await plus.click();
    await expectTouchSize(add);
    await add.click();
    await expect(cardA.getByText("Đã thêm 2 suất vào giỏ.")).toBeVisible();
    // Thêm xong ô ghi chú thu gọn lại, số lượng về 1.
    await expect(note).toHaveCount(0);
    await expect(openNote).toBeVisible();
    await expect(cardA.getByTestId("stepper-value")).toHaveText("1");

    const noted = cartLine(page, `set:${ids.setA}#Ít cơm, không hành`);
    await expect(noted).toHaveAttribute("data-quantity", "2");
    await expect(noted.getByTestId("cart-line-note")).toHaveText("Ghi chú: Ít cơm, không hành");

    // Cùng suất không ghi chú là một dòng riêng, không hiện ghi chú.
    await add.click();
    await expect(cardA.getByTestId("in-cart")).toHaveText("Trong giỏ: 3");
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
    await expect(cart(page)).toHaveCount(0);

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

  const retailCard = (page: Page, id: string) => page.locator(`li[data-retail-dish-id="${id}"]`);

  async function addRetail(page: Page, id: string, quantity: number, note?: string) {
    const card = retailCard(page, id);
    if (note) {
      const openNote = card.getByRole("button", { name: "+ Ghi chú" });
      if (await openNote.isVisible()) await openNote.click();
      await card.getByLabel("Ghi chú").fill(note);
    }
    for (let i = 1; i < quantity; i++) await card.getByRole("button", { name: "Thêm một món" }).click();
    await expect(card.getByTestId("stepper-value")).toHaveText(String(quantity));
    await card.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(card.getByText(`Đã thêm ${quantity} món vào giỏ.`)).toBeVisible();
  }

  test("quán món lẻ: danh sách món có ảnh, đơn giá, −/+, ghi chú; không suất mẫu/tự chọn; 3 bún chả + 2 trà đá + 1 quẩy = 150.000 đ; 360px", async ({
    page,
  }) => {
    await page.goto(`/quan/${ids.shopItem}`);
    // Không có suất mẫu, tự chọn suất (kể cả khi quán còn suất/mức giá cũ).
    await expect(page.getByRole("heading", { name: "Suất mẫu" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Tự chọn suất" })).toHaveCount(0);
    await expect(builder(page)).toHaveCount(0);
    await expect(page.getByTestId("custom-set-no-tier")).toHaveCount(0);
    await expect(page.locator("[data-set-meal-id]")).toHaveCount(0);
    await expect(page.getByText(`Suất cũ ${tag}`)).toHaveCount(0);

    // Món chưa giá không hiện; món hết vẫn hiện, mờ, không thêm được.
    const list = page.getByRole("list", { name: "Thực đơn món lẻ" });
    await expect(list.locator("li[data-retail-dish-id]")).toHaveCount(4);
    await expect(page.getByText(`Món chưa giá ${tag}`)).toHaveCount(0);
    const soldOut = retailCard(page, ids.itemSoldOut);
    await expect(soldOut).toHaveAttribute("data-orderable", "false");
    await expect(soldOut.getByText("Hết món")).toBeVisible();
    await expect(soldOut.getByRole("button", { name: "Thêm vào giỏ" })).toHaveCount(0);

    const bun = retailCard(page, ids.bunCha);
    await expect(bun.getByRole("heading", { name: `Bún chả ${tag}` })).toBeVisible();
    await expect(bun.getByTestId("dish-unit-price")).toHaveText(priceText(45000));
    await expect(retailCard(page, ids.traDa).getByTestId("dish-unit-price")).toHaveText(priceText(5000));
    await expect(page.locator("textarea")).toHaveCount(0);
    await expectTouchSize(bun.getByRole("button", { name: "+ Ghi chú" }));
    await bun.getByRole("button", { name: "+ Ghi chú" }).click();
    await expect(bun.getByLabel("Ghi chú")).toBeFocused();
    await expect(bun.getByLabel("Ghi chú")).toHaveAttribute("maxlength", "200");
    await expectTouchSize(bun.getByRole("button", { name: "Thêm một món" }));
    await expectTouchSize(bun.getByRole("button", { name: "Bớt một món" }));
    await expectTouchSize(bun.getByRole("button", { name: "Thêm vào giỏ" }));

    await addRetail(page, ids.bunCha, 3, "Ít bún");
    await addRetail(page, ids.traDa, 2);
    await addRetail(page, ids.quay, 1);

    const noted = cartLine(page, `item:${ids.bunCha}#Ít bún`);
    await expect(noted).toHaveAttribute("data-quantity", "3");
    await expect(noted.getByTestId("cart-line-note")).toHaveText("Ghi chú: Ít bún");
    await expect(cartLine(page, `item:${ids.traDa}`)).toHaveAttribute("data-quantity", "2");
    await expect(cartLine(page, `item:${ids.quay}`)).toHaveAttribute("data-quantity", "1");
    // Dòng món lẻ: "2 × Trà đá — 5.000 đ", tổng dòng bên phải, không ghi "/món".
    await expect(cartLine(page, `item:${ids.traDa}`).getByTestId("cart-line-retail")).toHaveText(
      `2 × Trà đá ${tag} — 5.000 đ`,
    );
    await expect(cartLine(page, `item:${ids.traDa}`)).toContainText("10.000 đ");
    await expect(noted.getByTestId("cart-line-retail")).toHaveText(`3 × Bún chả ${tag} — 45.000 đ`);
    await expect(noted).toContainText("135.000 đ");
    await expect(cart(page)).not.toContainText("/món");
    await expect(cart(page).getByTestId("cart-portions")).toHaveText("6 món");
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(150000));
    await expectTouchSize(cartLine(page, `item:${ids.traDa}`).getByRole("button", { name: "Thêm một món" }));
    await expectNoHorizontalScroll(page);
    // 360px: giá ở giỏ cao đúng một dòng.
    expect(page.viewportSize()?.width).toBe(360);
    for (const line of [noted, cartLine(page, `item:${ids.traDa}`), cartLine(page, `item:${ids.quay}`)]) {
      await expectSingleLine(line.getByTestId("cart-line-total"));
    }
    await expectSingleLine(cart(page).getByTestId("cart-total"));

    // Tải lại vẫn còn; giỏ lưu kèm kiểu bán.
    await page.reload();
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(150000));
    const stored = await page.evaluate((id) => localStorage.getItem(`cart:${id}`), ids.shopItem);
    expect(JSON.parse(stored ?? "{}").mode).toBe("ITEM");

    // Trang đặt đơn (tóm tắt trước khi xác nhận): giá từng dòng và tổng cao đúng một dòng.
    await page.goto(`/quan/${ids.shopItem}/dat-don`);
    const summary = page.getByTestId("order-summary");
    await expect(summary.getByTestId("order-total")).toHaveText(priceText(150000));
    const lineTotals = summary.getByTestId("order-line-total");
    await expect(lineTotals).toHaveCount(3);
    for (let i = 0; i < 3; i++) await expectSingleLine(lineTotals.nth(i));
    await expectSingleLine(summary.getByTestId("order-total"));
    await expectNoHorizontalScroll(page);
  });

  test("quán suất: có mục Món lẻ / đồ uống; món có đơn giá không có trong tự chọn; 1 suất 40k + 2 trà đá = 50.000 đ", async ({
    page,
  }) => {
    await page.goto(`/quan/${ids.shopCombo}`);
    await expect(page.getByRole("heading", { name: "Suất mẫu" })).toBeVisible();
    await expect(builder(page)).toBeVisible();
    const section = page.getByRole("heading", { name: "Món lẻ / đồ uống" });
    await expect(section).toBeVisible();
    // Mục món lẻ nằm dưới phần suất.
    const setBox = await setCard(page, ids.comboSet).boundingBox();
    const sectionBox = await section.boundingBox();
    expect(sectionBox!.y).toBeGreaterThan(setBox!.y);

    // Trà đá (có đơn giá) chỉ ở mục món lẻ; Cơm gà (chưa giá) chỉ ở tự chọn.
    await expect(page.locator(`[data-builder-dish-id="${ids.comboTea}"]`)).toHaveCount(0);
    await expect(page.locator(`[data-builder-dish-id="${ids.comboRice}"]`)).toHaveCount(1);
    await expect(retailCard(page, ids.comboRice)).toHaveCount(0);
    const list = page.getByRole("list", { name: "Món lẻ / đồ uống" });
    await expect(list.locator("li[data-retail-dish-id]")).toHaveCount(1);
    await expect(retailCard(page, ids.comboTea).getByTestId("dish-unit-price")).toHaveText(priceText(5000));

    const card = setCard(page, ids.comboSet);
    await card.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await addRetail(page, ids.comboTea, 2);
    await expect(cartLine(page, `set:${ids.comboSet}`)).toHaveAttribute("data-quantity", "1");
    await expect(cartLine(page, `item:${ids.comboTea}`)).toHaveAttribute("data-quantity", "2");
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(50000));
    // Dòng suất giữ "đ/suất"; dòng món lẻ theo định dạng món lẻ.
    await expect(cartLine(page, `set:${ids.comboSet}`)).toContainText("/suất");
    await expect(cartLine(page, `item:${ids.comboTea}`).getByTestId("cart-line-retail")).toHaveText(
      `2 × Trà đá ${tag} — 5.000 đ`,
    );
    await expect(cartLine(page, `item:${ids.comboTea}`)).not.toContainText("/món");
    await expectTouchSize(retailCard(page, ids.comboTea).getByRole("button", { name: "Thêm một món" }));
    await expectNoHorizontalScroll(page);
  });

  test("đổi kiểu bán: giỏ cũ bị xóa kèm thông báo; trang khách đổi theo", async ({ page }) => {
    const db = prisma!;
    await db.shop.update({ where: { id: ids.shopSwitch }, data: { saleMode: "COMBO" } });
    await page.goto(`/quan/${ids.shopSwitch}`);
    const card = setCard(page, ids.switchSet);
    await card.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(35000));
    await expect(page.getByTestId("cart-cleared")).toHaveCount(0);

    // Quán chuyển sang bán món lẻ.
    await db.shop.update({ where: { id: ids.shopSwitch }, data: { saleMode: "ITEM" } });
    await page.reload();
    await expect(page.getByTestId("cart-cleared")).toBeVisible();
    await expect(page.getByTestId("cart-cleared")).toContainText("giỏ cũ đã được xóa");
    await expect(cart(page).getByText("Giỏ đang trống.")).toBeVisible();
    await expect(page.locator("[data-set-meal-id]")).toHaveCount(0);
    await expect(builder(page)).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Thực đơn món lẻ" })).toContainText(`Phở bò ${tag}`);
    await expect(page.getByText(`Cơm rang ${tag}`)).toHaveCount(0);
    expect(await page.evaluate((id) => localStorage.getItem(`cart:${id}`), ids.shopSwitch)).toBeNull();

    // Thêm món mới: thông báo biến mất; tải lại không báo nữa.
    await addRetail(page, ids.switchDish, 1);
    await expect(page.getByTestId("cart-cleared")).toHaveCount(0);
    await page.reload();
    await expect(cart(page).getByTestId("cart-total")).toHaveText(priceText(50000));
    await expect(page.getByTestId("cart-cleared")).toHaveCount(0);

    // Đổi lại sang bán suất: giỏ món lẻ bị xóa; màn đặt đơn cũng báo.
    await db.shop.update({ where: { id: ids.shopSwitch }, data: { saleMode: "COMBO" } });
    await page.goto(`/quan/${ids.shopSwitch}/dat-don`);
    await expect(page.getByTestId("order-empty")).toBeVisible();
    await expect(page.getByTestId("cart-cleared")).toBeVisible();
    await page.goto(`/quan/${ids.shopSwitch}`);
    await expect(setCard(page, ids.switchSet)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Món lẻ / đồ uống" })).toBeVisible();
    await expect(cart(page)).toHaveCount(0);
    await expect(page.getByTestId("cart-cleared")).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });

  test("thanh giỏ dính đáy (quán như seed Bún Phở): ẩn khi giỏ trống, '1 món · 45.000 đ', 'Xem giỏ' cuộn tới giỏ; trang ≤ 1.344 px; 360px", async ({
    page,
  }) => {
    await page.goto(`/quan/${ids.shopBunPho}`);
    await expect(page.locator("li[data-retail-dish-id]")).toHaveCount(5);
    const bar = page.getByTestId("sticky-cart-bar");
    // Giỏ trống: không có thanh, không có khối giỏ.
    await expect(bar).toHaveCount(0);
    await expect(cart(page)).toHaveCount(0);
    // Chiều cao trang lúc tải giảm ≥ 30% so với 1.920 px.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    expect(height).toBeLessThanOrEqual(1344);
    // Nút "+ Ghi chú" (nằm cạnh ảnh món) vẫn ≥ 44 px.
    const bunCard = page.locator(`li[data-retail-dish-id="${ids.bunPhoBunCha}"]`);
    await expectTouchSize(bunCard.getByRole("button", { name: "+ Ghi chú" }));

    await bunCard.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(bunCard.getByTestId("in-cart")).toHaveText("Trong giỏ: 1");
    await expect(bar).toBeVisible();
    await expect(bar.getByTestId("sticky-cart-summary")).toHaveText(/^1 món · 45\.000\s*đ$/);
    // Dính đáy màn hình, không che giỏ (giỏ chưa nằm trong màn hình).
    const barBox = (await bar.boundingBox())!;
    expect(Math.abs(barBox.y + barBox.height - 740)).toBeLessThanOrEqual(1);
    await expect(cart(page)).not.toBeInViewport();
    const showCart = bar.getByRole("button", { name: "Xem giỏ" });
    await expectTouchSize(showCart);
    await expectNoHorizontalScroll(page);

    // "Xem giỏ": khối giỏ nằm trong màn hình, thanh ẩn; "Đặt đơn" vẫn ở trong giỏ.
    await showCart.click();
    await expect(cart(page)).toBeInViewport();
    await expect(bar).toHaveCount(0);
    await expect(cart(page).getByRole("link", { name: "Đặt đơn" })).toBeVisible();

    // Cuộn lên đầu: thanh hiện lại, cùng số món/tổng tiền.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(bar.getByTestId("sticky-cart-summary")).toHaveText(/^1 món · 45\.000\s*đ$/);

    // Xóa hết món: giỏ trống thì thanh và khối giỏ đều ẩn.
    await cart(page).getByRole("button", { name: `Xóa Bún chả Hà Nội` }).click();
    await expect(cart(page)).toHaveCount(0);
    await expect(bar).toHaveCount(0);
  });
});
