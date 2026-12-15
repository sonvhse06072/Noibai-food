import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { findOrCreatePriceTier } from "../src/lib/shared-price-tier";

/* Tự chọn suất: lưới card món + thanh dính đáy, màn hình 360 px (cần database). */

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const tag = randomBytes(4).toString("hex");

const DISH_COUNT = 12;
const ids = {
  shop: "",
  dishes: [] as string[],
  tiers: {} as Record<number, string>,
  // Quán giống dữ liệu seed "Cơm Nhà Nội Bài" (suất, có mức giá).
  comNha: "",
  comNhaSet: "",
  comNhaTea: "",
};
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

    // Giống quán seed "Cơm Nhà Nội Bài" (prisma/seed.ts): cùng món, suất mẫu, mức giá.
    ids.comNha = (
      await db.shop.create({
        data: {
          slug: `e2e-custom-comnha-${tag}`,
          name: "Cơm Nhà Nội Bài",
          description: "Cơm văn phòng, món mặn truyền thống giao nhanh khu vực sân bay.",
          saleMode: "COMBO",
        },
      })
    ).id;
    const comNhaDish: Record<string, string> = {};
    for (const [i, d] of [
      { name: "Cơm trắng", description: "Một bát cơm trắng." },
      { name: "Thịt kho trứng", description: "Thịt ba chỉ kho trứng vịt." },
      { name: "Cá rô phi sốt cà chua", description: "Cá rô phi chiên sốt cà chua." },
      { name: "Gà rang gừng", description: "Gà ta rang gừng." },
      { name: "Rau muống xào tỏi", description: "Rau muống xào tỏi giòn." },
      { name: "Canh bí nấu tôm", description: "Canh bí xanh nấu tôm khô." },
      { name: "Trà đá", description: "Một cốc trà đá.", unitPriceVnd: 5_000 },
    ].entries()) {
      comNhaDish[d.name] = (await db.dish.create({ data: { shopId: ids.comNha, sortOrder: i, ...d } })).id;
    }
    ids.comNhaTea = comNhaDish["Trà đá"];
    const comNhaSets = [
      { name: "Suất thịt kho", priceVnd: 45_000, dishes: ["Cơm trắng", "Thịt kho trứng", "Rau muống xào tỏi", "Canh bí nấu tôm"] },
      { name: "Suất cá sốt", priceVnd: 50_000, dishes: ["Cơm trắng", "Cá rô phi sốt cà chua", "Rau muống xào tỏi"] },
    ];
    for (const [i, sm] of comNhaSets.entries()) {
      const id = (
        await db.setMeal.create({
          data: {
            shopId: ids.comNha,
            name: sm.name,
            priceVnd: sm.priceVnd,
            sortOrder: i,
            items: { create: sm.dishes.map((n) => ({ dishId: comNhaDish[n] })) },
          },
        })
      ).id;
      if (i === 0) ids.comNhaSet = id;
    }
    for (const [i, priceVnd] of [35000, 40000, 45000, 50000].entries()) {
      await db.shopPriceTier.create({
        data: { shopId: ids.comNha, priceVnd, sortOrder: i, priceTierId: (await findOrCreatePriceTier(db, priceVnd)).id },
      });
    }
  });

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.shop.deleteMany({ where: { id: { in: [ids.shop, ids.comNha].filter(Boolean) } } });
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
    expect((await dishCard(page, 0).boundingBox())!.y).toBeLessThan(0);
    await expect(add).toBeInViewport();
    await expect(tiers.nth(1)).toBeInViewport();
    const barBox = (await bar.boundingBox())!;
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(740 + 1);

    for (let i = 0; i < 3; i++) await expectTouchSize(tiers.nth(i));
    await tiers.nth(1).click();
    await expect(tiers.nth(1)).toHaveAttribute("aria-pressed", "true");
    await expect(tiers.nth(0)).toHaveAttribute("aria-pressed", "false");

    expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(200);
    const noteBtn = bar.getByRole("button", { name: "+ Ghi chú" });
    await expectTouchSize(noteBtn);
    await noteBtn.click();
    const note = bar.getByLabel("Ghi chú");
    await expect(note).toHaveAttribute("maxlength", "200");
    await note.fill("  Nhiều rau  ");
    await expectTouchSize(add);
    await expect(add).toBeEnabled();
    // Mở ô ghi chú làm trình duyệt cuộn để thấy ô vừa mở (focus); mốc cuộn lấy sau đó,
    // vì điều cần giữ là việc thêm suất không làm khách nhảy màn hình.
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await add.click();
    await expect(bar.getByText("Đã thêm 1 suất vào giỏ.")).toBeVisible();
    // Không phải cuộn lên lần nào.
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);

    // Đặt lại để chọn suất mới.
    await expect(bar.getByTestId("custom-set-count")).toHaveText("Đã chọn 0 món");
    // Ô ghi chú giữ nguyên trạng thái mở (chỉ xóa chữ) để thanh không ngắn đi và trang không bị kéo lên.
    await expect(note).toBeVisible();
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
  test("quán Cơm Nhà: 1 suất mẫu + 1 trà đá, thanh giỏ dính và chân khối giỏ ghi '1 suất, 1 món'; 360px", async ({
    page,
  }) => {
    await page.goto(`/quan/${ids.comNha}`);
    const card = page.locator(`li[data-set-meal-id="${ids.comNhaSet}"]`);
    await card.getByRole("button", { name: "Thêm vào giỏ" }).click();
    const tea = page.locator(`li[data-retail-dish-id="${ids.comNhaTea}"]`);
    await tea.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(tea.getByText("Đã thêm 1 món vào giỏ.")).toBeVisible();
    await expect(page.getByTestId("cart-portions")).toHaveText("1 suất, 1 món");
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByTestId("sticky-cart-summary")).toHaveText(/^1 suất, 1 món · 50\.000\s*đ$/);
    await expectNoHorizontalScroll(page);
  });

  test("quán như seed Cơm Nhà: không có mục 'Món trong suất'; thanh giỏ dính ẩn khi khối tự chọn suất hiện; 360px", async ({
    page,
  }) => {
    await page.goto(`/quan/${ids.comNha}`);
    const b = page.getByTestId("custom-set");
    const bar = page.getByTestId("sticky-cart-bar");
    await expect(b).toBeVisible();
    // Món trong suất đã hiện ở khối tự chọn: không còn mục riêng.
    await expect(page.getByRole("heading", { name: "Món trong suất" })).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Món trong suất", exact: true })).toHaveCount(0);
    await expect(b.locator("[data-builder-dish-id]")).toHaveCount(6);
    await expect(bar).toHaveCount(0); // giỏ trống

    // Thêm suất mẫu ở đầu trang (khối tự chọn chưa vào màn hình): thanh hiện.
    const card = page.locator(`li[data-set-meal-id="${ids.comNhaSet}"]`);
    await card.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(card.getByTestId("in-cart")).toHaveText("Trong giỏ: 1");
    await expect(b).not.toBeInViewport();
    await expect(bar).toBeVisible();
    await expect(bar.getByTestId("sticky-cart-summary")).toHaveText(/^1 suất · 45\.000\s*đ$/);

    // Khối tự chọn suất hiện: thanh giỏ dính không hiện (chỉ còn thanh của khối tự chọn).
    await b.locator("[data-builder-dish-id]").first().scrollIntoViewIfNeeded();
    await expect(b).toBeInViewport();
    await expect(bar).toHaveCount(0);
    await expect(b.getByTestId("custom-set-bar")).toBeInViewport();
    expect((await b.getByTestId("custom-set-bar").boundingBox())!.height).toBeLessThanOrEqual(200);

    // Tự chọn 1 suất ngay tại đó: thanh giỏ dính vẫn không hiện.
    await b.locator("[data-builder-dish-id] label").first().click({ position: { x: 20, y: 20 } });
    await b.getByTestId("custom-set-bar").getByRole("button", { name: /^35\.000\s*đ$/ }).click();
    await b.getByRole("button", { name: "Thêm suất vào giỏ" }).click();
    await expect(b.getByText("Đã thêm 1 suất vào giỏ.")).toBeVisible();
    await expect(bar).toHaveCount(0);

    // Cuộn lên đầu trang (khối tự chọn ra khỏi màn hình): thanh hiện lại với 2 suất.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(b).not.toBeInViewport();
    await expect(bar.getByTestId("sticky-cart-summary")).toHaveText(/^2 suất · 80\.000\s*đ$/);
    await expectNoHorizontalScroll(page);
  });
});

/* Giới hạn món theo nhóm ở từng mức giá: 35k = mặn ≤ 2, rau ≤ 1; 40k = mặn ≤ 3, rau ≤ 2,
 * tổng ≤ 4; 50k chưa cấu hình (không giới hạn). Nhóm tên "Món mặn" để kiểm câu báo không
 * lặp chữ "món". */
const lim = {
  shop: "",
  man: [] as string[],
  rau: [] as string[],
  free: "",
  tiers: {} as Record<number, string>,
};
const manName = (i: number) => `Thịt ${i + 1} ${tag}`;
const rauName = (i: number) => `Rau ${i + 1} ${tag}`;
const freeName = `Cơm trắng ${tag}`;

test.describe("tự chọn suất: nhóm món + giới hạn theo mức giá (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    const db = prisma!;
    lim.shop = (
      await db.shop.create({
        data: { slug: `e2e-custom-lim-${tag}`, name: `Quán giới hạn ${tag}`, saleMode: "COMBO" },
      })
    ).id;
    const man = await db.shopDishGroup.create({
      data: { shopId: lim.shop, name: "Món mặn", nameKey: `mon man ${tag}`, sortOrder: 0 },
    });
    const rau = await db.shopDishGroup.create({
      data: { shopId: lim.shop, name: "Rau", nameKey: `rau ${tag}`, sortOrder: 1 },
    });
    let order = 0;
    for (let i = 0; i < 4; i++) {
      const d = await db.dish.create({
        data: { shopId: lim.shop, name: manName(i), groupId: man.id, sortOrder: order++ },
      });
      lim.man.push(d.id);
    }
    for (let i = 0; i < 2; i++) {
      const d = await db.dish.create({
        data: { shopId: lim.shop, name: rauName(i), groupId: rau.id, sortOrder: order++ },
      });
      lim.rau.push(d.id);
    }
    lim.free = (
      await db.dish.create({ data: { shopId: lim.shop, name: freeName, sortOrder: order++ } })
    ).id;
    for (const [i, priceVnd] of [35000, 40000, 50000].entries()) {
      const shared = await findOrCreatePriceTier(db, priceVnd);
      lim.tiers[priceVnd] = (
        await db.shopPriceTier.create({
          data: { shopId: lim.shop, priceVnd, sortOrder: i, priceTierId: shared.id },
        })
      ).id;
      if (priceVnd === 50000) continue;
      await db.shopTierLimit.create({
        data: {
          shopId: lim.shop,
          priceTierId: shared.id,
          maxDishes: priceVnd === 40000 ? 4 : null,
          groups: {
            create: [
              { groupId: man.id, maxCount: priceVnd === 35000 ? 2 : 3 },
              { groupId: rau.id, maxCount: priceVnd === 35000 ? 1 : 2 },
            ],
          },
        },
      });
    }
  });

  test.afterAll(async () => {
    if (!prisma || !lim.shop) return;
    await prisma.shop.deleteMany({ where: { id: lim.shop } });
  });

  test("tên nhóm trên card, đếm theo nhóm, mức không hợp bị mờ, tick vượt bị chặn; 360px", async ({
    page,
  }) => {
    await page.goto(`/quan/${lim.shop}`);
    const b = page.getByTestId("custom-set");
    const bar = b.getByTestId("custom-set-bar");
    const counts = bar.getByTestId("custom-set-group-counts");
    const tier = (vnd: number) =>
      bar.getByRole("group", { name: "Mức giá suất" }).locator("button", {
        hasText: new RegExp(`^${vnd.toLocaleString("vi-VN").replace(/\./g, "\\.")}`),
      });
    const card = (id: string) => b.locator(`[data-builder-dish-id="${id}"] label`);
    const tick = (id: string) => card(id).click({ position: { x: 20, y: 20 } });
    const box = (name: string) => b.getByLabel(name, { exact: true });

    // Tên nhóm trên card; món "Không tính" không có nhãn nhóm.
    await expect(card(lim.man[0]).getByTestId("builder-dish-group")).toHaveText("Món mặn");
    await expect(card(lim.rau[0]).getByTestId("builder-dish-group")).toHaveText("Rau");
    await expect(card(lim.free).getByTestId("builder-dish-group")).toHaveCount(0);
    for (const vnd of [35000, 40000, 50000]) await expectTouchSize(tier(vnd));

    // Chọn 35k trước: tick mặn thứ 3 bị chặn, có thông báo.
    await tier(35000).click();
    await expect(tier(35000)).toHaveAttribute("aria-pressed", "true");
    await expect(counts).toHaveText("Món mặn 0/2 · Rau 0/1");
    await tick(lim.man[0]);
    await tick(lim.man[1]);
    await expect(counts).toHaveText("Món mặn 2/2 · Rau 0/1");
    await tick(lim.man[2]);
    await expect(box(manName(2))).not.toBeChecked();
    await expect(bar.getByRole("alert")).toHaveText("Suất 35.000 đ tối đa 2 món mặn");
    await expect(counts).toHaveText("Món mặn 2/2 · Rau 0/1");
    // Món "Không tính" vẫn tick được, không đếm.
    await tick(lim.free);
    await expect(box(freeName)).toBeChecked();
    await expect(bar.getByTestId("custom-set-count")).toHaveText("Đã chọn 3 món");
    await tick(lim.free);

    // Đổi sang 40k: chọn được 3 mặn + 1 rau; 35k bị mờ kèm lý do.
    await tier(40000).click();
    await expect(tier(40000)).toHaveAttribute("aria-pressed", "true");
    await expect(counts).toHaveText("Món mặn 2/3 · Rau 0/2 · Tổng 2/4");
    await tick(lim.man[2]);
    await tick(lim.rau[0]);
    await expect(box(manName(2))).toBeChecked();
    await expect(box(rauName(0))).toBeChecked();
    await expect(counts).toHaveText("Món mặn 3/3 · Rau 1/2 · Tổng 4/4");
    await expect(tier(35000)).toHaveAttribute("data-tier-fits", "false");
    await expect(tier(35000)).toHaveAttribute("aria-disabled", "true");
    await expect(tier(35000).getByTestId("tier-reason")).toHaveText("tối đa 2 món mặn");
    await expect(tier(50000)).toHaveAttribute("data-tier-fits", "true");
    // Chạm mức mờ (aria-disabled, vẫn nhận chạm): không đổi mức, báo lý do.
    await tier(35000).click({ force: true });
    await expect(tier(40000)).toHaveAttribute("aria-pressed", "true");
    await expect(bar.getByRole("alert")).toHaveText("Suất 35.000 đ tối đa 2 món mặn.");
    // Tick rau thứ 2 vượt tổng 4 → bị chặn.
    await tick(lim.rau[1]);
    await expect(box(rauName(1))).not.toBeChecked();
    await expect(bar.getByRole("alert")).toContainText("Suất 40.000 đ tối đa 4 món");

    // 2 mặn + 2 rau cũng được ở 40k.
    await tick(lim.man[2]);
    await tick(lim.rau[1]);
    await expect(box(rauName(1))).toBeChecked();
    await expect(counts).toHaveText("Món mặn 2/3 · Rau 2/2 · Tổng 4/4");
    await expect(tier(35000).getByTestId("tier-reason")).toHaveText("tối đa 1 món rau");

    // Mức chưa cấu hình (50k): giữ hành vi cũ, chọn bao nhiêu cũng được.
    await tier(50000).click();
    await expect(tier(50000)).toHaveAttribute("aria-pressed", "true");
    for (const id of [lim.man[2], lim.man[3], lim.free]) await tick(id);
    await expect(bar.getByTestId("custom-set-count")).toHaveText("Đã chọn 7 món");
    await expect(counts).toHaveText("Món mặn 4 · Rau 2");
    await expect(tier(40000)).toHaveAttribute("data-tier-fits", "false");
    const add = bar.getByRole("button", { name: "Thêm suất vào giỏ" });
    await expect(add).toBeEnabled();
    await add.click();
    await expect(bar.getByText("Đã thêm 1 suất vào giỏ.")).toBeVisible();
    await expect(page.getByTestId("cart-total")).toHaveText(priceText(50000));
    await expectNoHorizontalScroll(page);
  });
});
