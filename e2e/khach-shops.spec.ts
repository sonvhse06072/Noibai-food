import { randomBytes } from "node:crypto";
import path from "node:path";
import { MealType, OrderStatus, PrismaClient } from "@prisma/client";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { countSoldLast7Days, soldWindowStart } from "../src/lib/khach/shops";
import { findOrCreatePriceTier } from "../src/lib/shared-price-tier";

/* ---------- Không cần database ---------- */

test.describe("trang khách không cần đăng nhập", () => {
  test("/quan/<id> không chuyển về /dang-nhap, các trang quán vẫn bị chặn", async ({ page }) => {
    await page.goto("/quan/cnotexistingshopid0000000");
    await expect(page).toHaveURL(/\/quan\/cnotexistingshopid0000000$/);
    await page.goto("/quan/mon");
    await expect(page).toHaveURL(/\/dang-nhap$/);
  });
});

/* ---------- Cần database (bỏ qua nếu không có DATABASE_URL) ---------- */

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const tag = randomBytes(4).toString("hex");

function requirePrisma(): PrismaClient {
  if (!prisma) {
    throw new Error("PrismaClient chưa được khởi tạo dù DATABASE_URL đã đặt");
  }
  return prisma;
}

const ids = {
  shopOpen: "",
  shopLocked: "",
  shopNoPhone: "",
  deliveryPoint: "",
  shopMeal: "",
  dishOk: "",
  dishSoldOut: "",
  dishHidden: "",
  setOk: "",
  setSoldOut: "",
  setHiddenDish: "",
  setHidden: "",
};
let seededNow = new Date();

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

/** Chạy axe-core (đã có trong node_modules) trên trang, trả về các lỗi a11y. */
async function axeViolations(page: Page): Promise<Array<{ id: string; targets: string[] }>> {
  const axePath = path.join(process.cwd(), "node_modules/axe-core/axe.min.js");
  await page.addScriptTag({ path: axePath });
  return page.evaluate(async () => {
    const w = window as unknown as {
      axe: { run: (ctx: Document) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown[] }> }> }> };
    };
    const res = await w.axe.run(document);
    return res.violations.map((v) => ({
      id: v.id,
      targets: v.nodes.map((n) => n.target.map(String).join(" ")),
    }));
  });
}

async function opacity(el: Locator): Promise<number> {
  return Number(await el.evaluate((n) => getComputedStyle(n).opacity));
}

test.describe("trang khách: danh sách quán và menu (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    const db = requirePrisma();
    ids.shopOpen = (
      await db.shop.create({
        data: { slug: `e2e-kh-a-${tag}`, name: `Quán khách A ${tag}`, saleMode: "COMBO",
          address: `12 Phố Test ${tag}`,
          phone: "0901 234 567",
          dishCategories: {
            create: [
              { category: { create: { name: `Cơm ${tag}`, nameKey: `com-${tag}` } } },
              { category: { create: { name: `Bún ${tag}`, nameKey: `bun-${tag}` } } },
            ],
          },
        },
      })
    ).id;
    ids.shopLocked = (
      await db.shop.create({
        data: { slug: `e2e-kh-x-${tag}`, name: `Quán khóa ${tag}`, isLocked: true },
      })
    ).id;
    ids.shopNoPhone = (
      await db.shop.create({
        data: { slug: `e2e-kh-n-${tag}`, name: `Quán không số ${tag}`, saleMode: "ITEM" },
      })
    ).id;
    ids.deliveryPoint = (await db.deliveryPoint.create({ data: { name: `Điểm e2e-kh ${tag}` } })).id;
    const now = new Date();
    seededNow = now;
    ids.shopMeal = (
      await db.shopMeal.create({
        data: {
          shopId: ids.shopOpen,
          // Ngày cũ, đã đóng: quán vẫn "chưa nhận đơn" ở bữa hiện tại.
          serviceDate: new Date(Date.UTC(2026, 0, 3)),
          mealType: MealType.LUNCH,
          openAt: now,
          closeAt: now,
          isOpen: false,
        },
      })
    ).id;

    // Đơn: đúng mốc 00:00 VN của ngày thứ 7 gồm nhiều món (tính 2+1=3),
    // 1 giây trước mốc (không tính), đơn hủy hôm nay gồm nhiều món (không tính),
    // đơn đang nấu hôm nay (1), đơn đã giao hôm nay (1) => tổng 5.
    const start = soldWindowStart(now);
    const orders: Array<[Date, OrderStatus, number[]]> = [
      [start, OrderStatus.NEW, [2, 1]],
      [new Date(start.getTime() - 1000), OrderStatus.SHIPPED, [30, 20]],
      [now, OrderStatus.CANCELLED, [25, 15]],
      [now, OrderStatus.COOKING, [1]],
      [now, OrderStatus.SHIPPED, [1]],
    ];
    for (const [i, [createdAt, status, quantities]] of orders.entries()) {
      const totalQty = quantities.reduce((sum, q) => sum + q, 0);
      await db.order.create({
        data: {
          code: `E2EKH${tag}${i}`,
          shopId: ids.shopOpen,
          shopMealId: ids.shopMeal,
          deliveryPointId: ids.deliveryPoint,
          phoneNormalized: "0912345678",
          totalVnd: 10000 * totalQty,
          status,
          createdAt,
          items: {
            create: quantities.map((quantity, j) => ({
              ordererName: "Khách",
              itemName: `Món ${j + 1}`,
              unitPriceVnd: 10000,
              quantity,
            })),
          },
        },
      });
    }

    const dish = (name: string, extra: { isAvailable?: boolean; isHidden?: boolean } = {}) =>
      db.dish.create({ data: { shopId: ids.shopOpen, name: `${name} ${tag}`, priceVnd: 30000, ...extra } });
    ids.dishOk = (await dish("Cơm rang")).id;
    // Có mức giá thì trang mới hiện phần tự chọn suất.
    await db.shopPriceTier.create({
      data: { shopId: ids.shopOpen, priceVnd: 35000, priceTierId: (await findOrCreatePriceTier(db, 35000)).id },
    });
    ids.dishSoldOut = (await dish("Gà luộc", { isAvailable: false })).id;
    ids.dishHidden = (await dish("Canh cua", { isHidden: true })).id;
    const setMeal = (name: string, dishIds: string[], isHidden = false) =>
      db.setMeal.create({
        data: {
          shopId: ids.shopOpen,
          name: `${name} ${tag}`,
          priceVnd: 45000,
          isHidden,
          items: { create: dishIds.map((dishId) => ({ dishId })) },
        },
      });
    ids.setOk = (await setMeal("Suất rang", [ids.dishOk])).id;
    ids.setSoldOut = (await setMeal("Suất gà", [ids.dishOk, ids.dishSoldOut])).id;
    ids.setHiddenDish = (await setMeal("Suất canh", [ids.dishOk, ids.dishHidden])).id;
    ids.setHidden = (await setMeal("Suất đã ẩn", [ids.dishOk], true)).id;
  });

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.order.deleteMany({ where: { shopId: { in: [ids.shopOpen, ids.shopLocked] } } });
    await prisma.shopMeal.deleteMany({ where: { id: ids.shopMeal } });
    await prisma.deliveryPoint.deleteMany({ where: { id: ids.deliveryPoint } });
    await prisma.shop.deleteMany({ where: { id: { in: [ids.shopOpen, ids.shopLocked, ids.shopNoPhone] } } });
    await prisma.dishCategory.deleteMany({ where: { nameKey: { endsWith: tag } } });
    await prisma.$disconnect();
  });

  test("danh sách: chủ đề, số suất 7 ngày, quán khóa ẩn, 'Quán chưa nhận đơn'; 360px", async ({
    page,
  }) => {
    await page.goto("/");
    const item = page.locator(`li[data-shop-id="${ids.shopOpen}"]`);
    await expect(item.getByRole("heading", { name: `Quán khách A ${tag}` })).toBeVisible();
    await expect(item.getByTestId("shop-address")).toHaveText(`12 Phố Test ${tag}`);
    // Số điện thoại quán chỉ hiện ở trang chi tiết quán, không ở trang chủ.
    await expect(page.getByTestId("shop-phone")).toHaveCount(0);
    await expect(page.locator('a[href^="tel:"]')).toHaveCount(0);
    await expect(page.getByText("0901 234 567")).toHaveCount(0);
    await expect(item.getByTestId("shop-category")).toHaveText([`Bún ${tag}`, `Cơm ${tag}`]);
    // 3 (đúng mốc 00:00 VN) + 2 (hôm nay); bỏ đơn hủy và đơn trước mốc.
    await expect(item.getByTestId("sold-7d")).toHaveText("Đã bán 5 suất / 7 ngày");
    await expect(item.getByText("Quán chưa nhận đơn")).toBeVisible();

    await expect(page.locator(`li[data-shop-id="${ids.shopLocked}"]`)).toHaveCount(0);
    await expect(page.getByText(`Quán khóa ${tag}`)).toHaveCount(0);

    expect(page.viewportSize()?.width).toBe(360);
    await expectNoHorizontalScroll(page);
    expect(await axeViolations(page)).toEqual([]);
    const shopLink = item.locator(`a[href="/quan/${ids.shopOpen}"]`);
    await expectTouchSize(shopLink);

    await shopLink.click();
    await expect(page).toHaveURL(new RegExp(`/quan/${ids.shopOpen}$`));
  });

  test("countSoldLast7Days cộng trên Postgres nhiều đơn/món, bỏ đơn hủy và đơn trước mốc 7 ngày VN", async () => {
    const db = requirePrisma();
    expect(ids.shopOpen).toBeTruthy();
    expect(ids.shopLocked).toBeTruthy();
    const sold = await countSoldLast7Days([ids.shopOpen, ids.shopLocked], {
      db,
      now: () => seededNow,
    });
    expect(sold.get(ids.shopOpen)).toBe(5);
    expect(sold.get(ids.shopLocked)).toBe(0);

    const onlyLocked = await countSoldLast7Days([ids.shopLocked], {
      db,
      now: () => seededNow,
    });
    expect(onlyLocked.get(ids.shopLocked)).toBe(0);
    expect(onlyLocked.has(ids.shopOpen)).toBe(false);
  });

  test("trang quán: suất hiện, suất chứa món hết/ẩn bị mờ, tự chọn chỉ có món còn bán; 360px", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto(`/quan/${ids.shopOpen}`);
    await expect(page).toHaveURL(new RegExp(`/quan/${ids.shopOpen}$`));
    await expect(page.getByRole("heading", { level: 1, name: `Quán khách A ${tag}` })).toBeVisible();
    await expect(page.getByText("Quán chưa nhận đơn")).toBeVisible();

    const dishCard = (id: string) => page.locator(`li[data-dish-id="${id}"]`);
    const setCard = (id: string) => page.locator(`li[data-set-meal-id="${id}"]`);

    // Quán có khối tự chọn suất: không có mục "Món trong suất"; món còn bán hiện trong khối tự chọn,
    // món hết/ẩn không hiện (xem cuối test). Mục "Món trong suất" (mờ món hết) được kiểm ở
    // e2e/khach-cart.spec.ts với quán chưa có mức giá.
    await expect(page.getByRole("heading", { name: "Món trong suất" })).toHaveCount(0);
    await expect(dishCard(ids.dishOk)).toHaveCount(0);
    const builderDish = page.locator(`[data-builder-dish-id="${ids.dishOk}"]`);
    await expect(builderDish).toContainText(`Cơm rang ${tag}`);
    // Trang quán không hiện giá món lẻ (kể cả trong danh sách tự chọn).
    await expect(builderDish).not.toContainText(/30\.000\s*đ/);

    await expect(setCard(ids.setOk).getByRole("heading", { name: `Suất rang ${tag}` })).toBeVisible();
    await expect(setCard(ids.setOk).getByText(/45\.000\s*đ/)).toBeVisible();
    await expect(setCard(ids.setOk)).toHaveAttribute("data-orderable", "true");
    expect(await opacity(setCard(ids.setOk))).toBe(1);
    for (const id of [ids.setSoldOut, ids.setHiddenDish]) {
      await expect(setCard(id)).toBeVisible();
      await expect(setCard(id)).toHaveAttribute("data-orderable", "false");
      expect(await opacity(setCard(id))).toBeLessThan(1);
    }
    await expect(setCard(ids.setHidden)).toHaveCount(0);

    // Chỉ suất đặt được mới có nút thêm vào giỏ; suất/món hết thì không có nút.
    await expect(setCard(ids.setOk).getByRole("button", { name: "Thêm vào giỏ" })).toBeVisible();
    for (const id of [ids.setSoldOut, ids.setHiddenDish, ids.dishSoldOut, ids.dishHidden]) {
      await expect(page.locator(`[data-set-meal-id="${id}"], [data-dish-id="${id}"]`).getByRole("button")).toHaveCount(0);
    }
    // Tự chọn suất chỉ liệt kê món còn bán.
    await expect(page.locator(`[data-builder-dish-id="${ids.dishOk}"]`)).toHaveCount(1);
    await expect(page.locator(`[data-builder-dish-id="${ids.dishSoldOut}"]`)).toHaveCount(0);
    await expect(page.locator(`[data-builder-dish-id="${ids.dishHidden}"]`)).toHaveCount(0);

    await expectNoHorizontalScroll(page);
    await expectTouchSize(page.getByRole("link", { name: "← Tất cả quán" }));
    await expectTouchSize(page.getByRole("link", { name: "Nội Bài Food" }));
  });

  test("trang quán: nút gọi số quán dưới tên quán; quán không có số thì không có nút; 360px, axe", async ({
    page,
  }) => {
    await page.goto(`/quan/${ids.shopOpen}`);
    const header = page.locator("header", { has: page.getByRole("heading", { level: 1 }) });
    const tel = header.getByTestId("shop-phone");
    await expect(tel).toHaveCount(1);
    await expect(tel).toHaveAttribute("href", "tel:0901234567");
    await expect(tel).toHaveText("Gọi 0901 234 567");
    await expectTouchSize(tel);
    // Nằm dưới tên quán.
    const h1Box = await header.getByRole("heading", { level: 1 }).boundingBox();
    const telBox = await tel.boundingBox();
    expect(telBox!.y).toBeGreaterThanOrEqual(h1Box!.y + h1Box!.height - 1);
    await expect(page.locator('a[href^="tel:"]')).toHaveCount(1);
    expect(page.viewportSize()?.width).toBe(360);
    await expectNoHorizontalScroll(page);
    expect(await axeViolations(page)).toEqual([]);

    await page.goto(`/quan/${ids.shopNoPhone}`);
    await expect(page.getByRole("heading", { level: 1, name: `Quán không số ${tag}` })).toBeVisible();
    await expect(page.getByTestId("shop-phone")).toHaveCount(0);
    await expect(page.locator('a[href^="tel:"]')).toHaveCount(0);
    await expectNoHorizontalScroll(page);
    expect(await axeViolations(page)).toEqual([]);
  });

  test("quán khóa và id không tồn tại hiện 'Không tìm thấy quán'", async ({ page }) => {
    for (const id of [ids.shopLocked, "cnotexistingshopid0000000"]) {
      const res = await page.goto(`/quan/${id}`);
      expect(res?.status()).toBe(404);
      await expect(page.getByRole("heading", { name: "Không tìm thấy quán" })).toBeVisible();
      await expectNoHorizontalScroll(page);
    }
  });
});
