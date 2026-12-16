import { randomBytes, randomInt } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { MealType, PrismaClient } from "@prisma/client";
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { getVnDate, getVnDateTimeParts } from "../src/lib/time";
import { findOrCreatePriceTier } from "../src/lib/shared-price-tier";
import { markLookupWindowStart, waitForLookupWindow } from "./lookup-window";

/**
 * Màn đặt đơn của khách (cần database; bỏ qua nếu không có DATABASE_URL).
 * Khung giờ là cấu hình chung: spec đặt bữa trưa quanh giờ VN hiện tại rồi
 * khôi phục khi xong; playwright.config.ts chạy spec này riêng, sau các spec khác.
 */

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const tag = randomBytes(4).toString("hex");

const ids = {
  shopOpen: "",
  shopNotOpened: "",
  shopClosed: "",
  shopMealOpen: "",
  rice: "",
  egg: "",
  tier35: "",
  soup: "",
  setA: "",
  setB: "",
  setClosed: "",
  pointA: "",
  pointB: "",
  pointHidden: "",
  shopItem: "",
  bunCha: "",
  traDa: "",
  quay: "",
  shopCombo: "",
  comboSet: "",
  comboTea: "",
  shopLimit: "",
  limitMan: [] as string[],
  limitRau: [] as string[],
};
const names = {
  egg: `Trứng rán ${tag}`,
  setA: `Suất trứng ${tag}`,
  setB: `Suất canh ${tag}`,
  pointA: `Cổng A ${tag}`,
  pointB: `Sảnh B ${tag}`,
  pointHidden: `Điểm ẩn ${tag}`,
};
const phones: string[] = [];
// Mật khẩu sinh ngẫu nhiên mỗi lượt chạy, không ghi hằng số nào vào repo.
const SEED_PASSWORD = randomBytes(18).toString("base64url");
const seedAdmin = `e2eseed${tag}`;
const SEED_SLUGS = ["com-nha-noi-bai", "bun-pho-san-bay", "bep-xanh-healthy"];
const SEED_SELLERS = ["comnha", "bunpho", "bepxanh"];
const SEED_PRESENT_REASON = "database đã có dữ liệu mẫu, chạy trên database trống";
/**
 * "present": database đã có quán/tài khoản mẫu → bỏ qua, không ghi gì.
 * "seeded": lượt này đã chạy seed (kể cả khi lỗi giữa chừng) → dọn đúng phần đã tạo.
 */
let seedState: "unknown" | "present" | "seeded" = "unknown";
let seedUploadDir = "";
let savedWindows: { mealType: MealType; startTime: string; endTime: string }[] = [];
let snapshotted = false;

function newPhone(): string {
  const phone = `09${String(randomInt(0, 100_000_000)).padStart(8, "0")}`;
  phones.push(phone);
  return phone;
}

const priceText = (vnd: number) =>
  new RegExp(`^${vnd.toLocaleString("vi-VN").replace(/\./g, "\\.")}\\s*đ$`);

function hhmm(minutes: number): string {
  const m = Math.max(0, Math.min(23 * 60 + 59, minutes));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function nowMinutesVn(): number {
  const { hour, minute } = getVnDateTimeParts(new Date());
  return hour * 60 + minute;
}

/** Bữa trưa bao giờ hiện tại; bữa tối nằm ở phía còn lại, không chồng. */
async function setWindowsAroundNow() {
  const m = nowMinutesVn();
  const start = Math.max(0, m - 30);
  const end = Math.min(23 * 60 + 59, m + 60);
  const dinner: [string, string] =
    end < 23 * 60 + 59 ? [hhmm(end), "23:59"] : ["00:00", hhmm(Math.max(1, start))];
  await prisma!.$transaction([
    prisma!.mealWindow.deleteMany(),
    prisma!.mealWindow.createMany({
      data: [
        { mealType: MealType.LUNCH, startTime: hhmm(start), endTime: hhmm(end) },
        { mealType: MealType.DINNER, startTime: dinner[0], endTime: dinner[1] },
      ],
    }),
  ]);
}

async function expectNoHorizontalScroll(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(sw).toBeLessThanOrEqual(cw);
}

async function expectTouchHeight(el: Locator) {
  const box = await el.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
}

type SeedLine =
  | { kind: "set"; setMealId: string; name: string; unitPriceVnd: number; quantity: number; note?: string }
  | {
      kind: "custom";
      dishIds: string[];
      dishNames: string[];
      priceTierId: string;
      unitPriceVnd: number;
      quantity: number;
    };

/** Đặt giỏ thẳng vào localStorage (định dạng của src/lib/khach/cart.ts). */
async function seedCart(page: Page, shopId: string, lines: SeedLine[]) {
  await page.goto(`/quan/${shopId}`);
  await page.evaluate(
    ([id, value]) => localStorage.setItem(`cart:${id}`, value),
    [shopId, JSON.stringify({ v: 2, lines })] as const,
  );
}

const storedCart = (page: Page, shopId: string) =>
  page.evaluate((id) => localStorage.getItem(`cart:${id}`), shopId);

const phoneInput = (page: Page) => page.getByLabel("Số điện thoại");
const pointSelect = (page: Page) => page.getByLabel("Điểm giao");
const suggestions = (page: Page) => page.getByTestId("phone-suggestions");

async function fillAndConfirm(page: Page, phone: string, name: string, pointId: string) {
  await phoneInput(page).fill(phone);
  await page.getByLabel("Tên người đặt").fill(name);
  await pointSelect(page).selectOption(pointId);
  await page.getByRole("button", { name: "Tiếp tục" }).click();
  await expect(page.getByTestId("order-confirm")).toBeVisible();
}

function parsePlaceOrderBody(postData: string | null): unknown[] | null {
  if (!postData) return null;
  try {
    const parsed: unknown = JSON.parse(postData);
    if (!Array.isArray(parsed) || parsed.length !== 1) return null;
    const payload = parsed[0];
    if (payload && typeof payload === "object" && "shopId" in payload && "lines" in payload) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Lấy request gọi `placeOrderAction` thật (bấm Đặt đơn rồi chặn request lại,
 * không tạo đơn), để test có thể gọi thẳng server action với dữ liệu tùy ý.
 */
async function captureActionRequest(page: Page) {
  await seedCart(page, ids.shopOpen, [
    { kind: "set", setMealId: ids.setA, name: names.setA, unitPriceVnd: 30000, quantity: 1 },
  ]);
  await page.goto(`/quan/${ids.shopOpen}/dat-don`);
  await fillAndConfirm(page, newPhone(), "Khách chặn", ids.pointA);
  let captured: { url: string; headers: Record<string, string>; body: unknown[] } | null = null;
  await page.route(`**/quan/${ids.shopOpen}/dat-don`, async (route) => {
    const req = route.request();
    const headers = req.headers();
    if (req.method() === "POST" && headers["next-action"]) {
      const body = parsePlaceOrderBody(req.postData());
      if (body) {
        captured = { url: req.url(), headers, body };
        await route.abort();
        return;
      }
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Đặt đơn" }).click();
  await expect.poll(() => captured !== null).toBe(true);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const c = captured as unknown as { url: string; headers: Record<string, string>; body: unknown[] };
  expect(Array.isArray(c.body)).toBe(true);
  return c;
}

async function callPlaceOrder(
  request: APIRequestContext,
  captured: { url: string; headers: Record<string, string> },
  payload: Record<string, unknown>,
): Promise<string> {
  const res = await request.post(captured.url, {
    headers: {
      "next-action": captured.headers["next-action"],
      "content-type": captured.headers["content-type"] ?? "text/plain;charset=UTF-8",
      accept: "text/x-component",
    },
    data: JSON.stringify([payload]),
  });
  expect(res.status()).toBe(200);
  return res.text();
}

async function orderCount(phone: string) {
  return prisma!.order.count({ where: { phoneNormalized: phone } });
}

test.describe("khách đặt đơn (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    if (!prisma) return;
    test.skip(nowMinutesVn() >= 23 * 60 + 45, "quá sát nửa đêm giờ VN");
    const db = prisma;
    savedWindows = (await db.mealWindow.findMany()).map((r) => ({
      mealType: r.mealType,
      startTime: r.startTime,
      endTime: r.endTime,
    }));
    snapshotted = true;
    await setWindowsAroundNow();

    const shop = async (key: string, name: string) =>
      (await db.shop.create({ data: { slug: `e2e-order-${key}-${tag}`, name: `${name} ${tag}`, saleMode: "COMBO" } }))
        .id;
    ids.shopOpen = await shop("open", "Quán đặt");
    ids.shopNotOpened = await shop("not", "Quán chưa mở");
    ids.shopClosed = await shop("closed", "Quán đã đóng");
    ids.shopItem = (
      await db.shop.create({ data: { slug: `e2e-order-item-${tag}`, name: `Quán bún ${tag}`, saleMode: "ITEM" } })
    ).id;
    ids.shopCombo = await shop("combo", "Quán cơm gà");
    ids.shopLimit = await shop("limit", "Quán giới hạn món");

    const now = Date.now();
    const serviceDate = new Date(`${getVnDate()}T00:00:00.000Z`);
    ids.shopMealOpen = (
      await db.shopMeal.create({
        data: {
          shopId: ids.shopOpen,
          serviceDate,
          mealType: MealType.LUNCH,
          openAt: new Date(now - 60_000),
          closeAt: new Date(now + 2 * 60 * 60_000),
          isOpen: true,
        },
      })
    ).id;
    for (const shopId of [ids.shopItem, ids.shopCombo, ids.shopLimit]) {
      await db.shopMeal.create({
        data: {
          shopId,
          serviceDate,
          mealType: MealType.LUNCH,
          openAt: new Date(now - 60_000),
          closeAt: new Date(now + 2 * 60 * 60_000),
          isOpen: true,
        },
      });
    }
    await db.shopMeal.create({
      data: {
        shopId: ids.shopClosed,
        serviceDate,
        mealType: MealType.LUNCH,
        openAt: new Date(now - 60 * 60_000),
        closeAt: new Date(now - 60_000),
        isOpen: false,
      },
    });

    const dish = async (shopId: string, name: string, priceVnd: number) =>
      (await db.dish.create({ data: { shopId, name, priceVnd } })).id;
    ids.rice = await dish(ids.shopOpen, `Cơm trắng ${tag}`, 10000);
    ids.egg = await dish(ids.shopOpen, names.egg, 15000);
    ids.soup = await dish(ids.shopOpen, `Canh rau ${tag}`, 7000);
    ids.tier35 = (
      await db.shopPriceTier.create({
        data: { shopId: ids.shopOpen, priceVnd: 35000, priceTierId: (await findOrCreatePriceTier(db, 35000)).id },
      })
    ).id;
    const setMeal = async (shopId: string, name: string, priceVnd: number, dishIds: string[]) =>
      (
        await db.setMeal.create({
          data: { shopId, name, priceVnd, items: { create: dishIds.map((dishId) => ({ dishId })) } },
        })
      ).id;
    ids.setA = await setMeal(ids.shopOpen, names.setA, 30000, [ids.rice, ids.egg]);
    ids.setB = await setMeal(ids.shopOpen, names.setB, 20000, [ids.rice, ids.soup]);
    const closedDish = await dish(ids.shopClosed, `Bún ${tag}`, 25000);
    ids.setClosed = await setMeal(ids.shopClosed, `Suất bún ${tag}`, 25000, [closedDish]);
    await dish(ids.shopNotOpened, `Phở ${tag}`, 35000);
    const retail = async (shopId: string, name: string, unitPriceVnd: number | null) =>
      (await db.dish.create({ data: { shopId, name, unitPriceVnd } })).id;
    ids.bunCha = await retail(ids.shopItem, `Bún chả ${tag}`, 45000);
    ids.traDa = await retail(ids.shopItem, `Trà đá ${tag}`, 5000);
    ids.quay = await retail(ids.shopItem, `Quẩy ${tag}`, 5000);
    const chicken = await retail(ids.shopCombo, `Cơm gà ${tag}`, null);
    ids.comboTea = await retail(ids.shopCombo, `Trà đá ${tag}`, 5000);
    ids.comboSet = await setMeal(ids.shopCombo, `Suất gà ${tag}`, 40000, [chicken]);

    // Quán có giới hạn món theo nhóm: 35k = mặn ≤ 2, rau ≤ 1; 40k = mặn ≤ 3, rau ≤ 2, tổng ≤ 4.
    const groupMan = await db.shopDishGroup.create({
      data: { shopId: ids.shopLimit, name: "Mặn", nameKey: "man", sortOrder: 0 },
    });
    const groupRau = await db.shopDishGroup.create({
      data: { shopId: ids.shopLimit, name: "Rau", nameKey: "rau", sortOrder: 1 },
    });
    for (let i = 0; i < 3; i++) {
      ids.limitMan.push(
        (await db.dish.create({ data: { shopId: ids.shopLimit, name: `Mặn ${i + 1} ${tag}`, groupId: groupMan.id, sortOrder: i } })).id,
      );
    }
    for (let i = 0; i < 2; i++) {
      ids.limitRau.push(
        (await db.dish.create({ data: { shopId: ids.shopLimit, name: `Rau ${i + 1} ${tag}`, groupId: groupRau.id, sortOrder: 10 + i } })).id,
      );
    }
    for (const [priceVnd, man, rau, total] of [
      [35000, 2, 1, null],
      [40000, 3, 2, 4],
    ] as const) {
      const shared = await findOrCreatePriceTier(db, priceVnd);
      await db.shopPriceTier.create({ data: { shopId: ids.shopLimit, priceVnd, priceTierId: shared.id } });
      await db.shopTierLimit.create({
        data: {
          shopId: ids.shopLimit,
          priceTierId: shared.id,
          maxDishes: total,
          groups: { create: [{ groupId: groupMan.id, maxCount: man }, { groupId: groupRau.id, maxCount: rau }] },
        },
      });
    }

    const point = async (name: string, sortOrder: number, isHidden = false) =>
      (await db.deliveryPoint.create({ data: { name, sortOrder, isHidden } })).id;
    ids.pointA = await point(names.pointA, 9000);
    ids.pointB = await point(names.pointB, 9001);
    ids.pointHidden = await point(names.pointHidden, 9002, true);
  });

  test.afterAll(async () => {
    if (!prisma) return;
    const shopIds = [ids.shopOpen, ids.shopNotOpened, ids.shopClosed, ids.shopItem, ids.shopCombo, ids.shopLimit].filter(
      Boolean,
    );
    await prisma.order.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.shopMeal.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.shop.deleteMany({ where: { id: { in: shopIds } } });
    await prisma.knownPhone.deleteMany({ where: { phoneNormalized: { in: phones } } });
    if (seedState === "seeded") {
      // Trước khi seed đã kiểm: không có quán/tài khoản mẫu nào, nên mọi thứ dưới đây do lượt
      // này tạo. Xóa quán kéo theo món, suất, nhóm, giới hạn, mức giá của quán, bữa.
      // Điểm giao, loại món và mức giá chung do seed tạo được để lại.
      const seedShopIds = (
        await prisma.shop.findMany({ where: { slug: { in: SEED_SLUGS } }, select: { id: true } })
      ).map((x) => x.id);
      await prisma.order.deleteMany({ where: { shopId: { in: seedShopIds } } });
      await prisma.shopMeal.deleteMany({ where: { shopId: { in: seedShopIds } } });
      await prisma.account.deleteMany({ where: { username: { in: [...SEED_SELLERS, seedAdmin] } } });
      await prisma.shop.deleteMany({ where: { id: { in: seedShopIds } } });
      await prisma.loginAttempt.deleteMany({ where: { identifier: { in: [...SEED_SELLERS, seedAdmin] } } });
      if (seedUploadDir) await rm(seedUploadDir, { recursive: true, force: true });
    }
    await prisma.deliveryPoint.deleteMany({
      where: { id: { in: [ids.pointA, ids.pointB, ids.pointHidden].filter(Boolean) } },
    });
    if (snapshotted) {
      await prisma.$transaction([
        prisma.mealWindow.deleteMany(),
        prisma.mealWindow.createMany({ data: savedWindows }),
      ]);
    }
    await prisma.$disconnect();
  });

  test("đặt một lần nhiều suất khác nhau thành công, tổng tiền khớp; không có bước thanh toán", async ({
    page,
  }) => {
    await page.goto(`/quan/${ids.shopOpen}`);
    const card = (id: string) => page.locator(`li[data-set-meal-id="${id}"]`);
    await card(ids.setA).getByRole("button", { name: "Thêm một suất" }).click();
    await card(ids.setA).getByRole("button", { name: "Thêm vào giỏ" }).click();
    await card(ids.setB).getByRole("button", { name: "Thêm vào giỏ" }).click();
    const builder = page.getByTestId("custom-set");
    await builder.getByLabel(`Cơm trắng ${tag}`).check();
    await builder.getByLabel(`Canh rau ${tag}`).check();
    await builder.getByRole("button", { name: /^35\.000\s*đ$/ }).click();
    await builder.getByRole("button", { name: "Thêm suất vào giỏ" }).click();
    const expected = 2 * 30000 + 20000 + 35000;
    await expect(page.getByTestId("cart-total")).toHaveText(priceText(expected));

    const orderLink = page.getByTestId("cart").getByRole("link", { name: "Đặt đơn" });
    await expectTouchHeight(orderLink);
    await orderLink.click();
    await expect(page).toHaveURL(new RegExp(`/quan/${ids.shopOpen}/dat-don$`));
    await expect(page.getByTestId("order-total")).toHaveText(priceText(expected));
    await expect(page.getByTestId("order-portions")).toHaveText("4 suất");

    // Điểm ẩn không có trong danh sách.
    await expect(pointSelect(page).locator("option", { hasText: names.pointA })).toHaveCount(1);
    await expect(pointSelect(page).locator("option", { hasText: names.pointHidden })).toHaveCount(0);
    await expectTouchHeight(phoneInput(page));
    await expectTouchHeight(pointSelect(page));
    await expectTouchHeight(page.getByRole("button", { name: "Tiếp tục" }));
    await expectNoHorizontalScroll(page);

    const phone = newPhone();
    await fillAndConfirm(page, phone, "Nguyễn Văn Khách", ids.pointA);
    await expect(page.getByTestId("order-total")).toHaveText(priceText(expected));
    await expect(page.getByTestId("confirm-point")).toHaveText(names.pointA);
    await expect(page.getByTestId("confirm-phone")).toHaveText(phone);
    await expect(page.getByText(/thanh toán trực tuyến|chuyển khoản/i)).toHaveCount(0);
    const submit = page.getByRole("button", { name: "Đặt đơn" });
    await expectTouchHeight(submit);
    await expectNoHorizontalScroll(page);
    await submit.click();

    await expect(page.getByTestId("order-done")).toBeVisible();
    await expect(page.getByText("Cảm ơn bạn đã đặt đơn!")).toBeVisible();
    const code = (await page.getByTestId("order-code").textContent())?.trim() ?? "";
    expect(code).toMatch(/^[A-Z0-9]{8}$/);
    await expect(page.getByTestId("order-done-total")).toHaveText(priceText(expected));
    const lookup = page.getByTestId("order-done").getByRole("link", { name: "Tra cứu đơn" });
    await expect(lookup).toHaveAttribute("href", "/tra-cuu");
    await expectTouchHeight(lookup);
    await expectNoHorizontalScroll(page);
    // Thành công thì giỏ được xóa.
    expect(await storedCart(page, ids.shopOpen)).toBeNull();

    const order = await prisma!.order.findUnique({ where: { code }, include: { items: true } });
    expect(order?.shopId).toBe(ids.shopOpen);
    expect(order?.totalVnd).toBe(expected);
    expect(order?.deliveryPointId).toBe(ids.pointA);
    expect(order?.phoneNormalized).toBe(phone);
    expect(order?.items).toHaveLength(3);
    expect(order?.items.reduce((s, i) => s + i.unitPriceVnd * i.quantity, 0)).toBe(expected);
  });

  async function addRetail(page: Page, dishId: string, quantity: number) {
    const card = page.locator(`li[data-retail-dish-id="${dishId}"]`);
    for (let i = 1; i < quantity; i++) await card.getByRole("button", { name: "Thêm một món" }).click();
    await card.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(card.getByText(`Đã thêm ${quantity} món vào giỏ.`)).toBeVisible();
  }

  test("quán món lẻ: 3 bún chả 45k + 2 trà đá 5k + 1 quẩy 5k, đặt đơn, tổng 150.000 đ; 360px", async ({
    page,
  }) => {
    await page.goto(`/quan/${ids.shopItem}`);
    await expect(page.locator("[data-set-meal-id]")).toHaveCount(0);
    await expect(page.getByTestId("custom-set")).toHaveCount(0);
    await addRetail(page, ids.bunCha, 3);
    await addRetail(page, ids.traDa, 2);
    await addRetail(page, ids.quay, 1);
    await expect(page.getByTestId("cart-total")).toHaveText(priceText(150000));

    await page.getByTestId("cart").getByRole("link", { name: "Đặt đơn" }).click();
    await expect(page).toHaveURL(new RegExp(`/quan/${ids.shopItem}/dat-don$`));
    await expect(page.getByRole("heading", { name: "Món đã chọn" })).toBeVisible();
    await expect(page.getByTestId("order-portions")).toHaveText("6 món");
    await expect(page.getByTestId("order-total")).toHaveText(priceText(150000));
    // Tóm tắt (bước nhập và bước xác nhận): "2 × Trà đá — 5.000 đ", tổng dòng bên phải.
    const expectRetailSummary = async () => {
      const summary = page.getByTestId("order-summary");
      const teaLine = summary.locator(`li[data-order-line="item:${ids.traDa}"]`);
      await expect(teaLine.getByTestId("order-line-retail")).toHaveText(`2 × Trà đá ${tag} — 5.000 đ`);
      await expect(teaLine).toContainText("10.000 đ");
      await expect(summary.locator(`li[data-order-line="item:${ids.bunCha}"]`).getByTestId("order-line-retail")).toHaveText(
        `3 × Bún chả ${tag} — 45.000 đ`,
      );
      await expect(summary).not.toContainText("/món");
      await expect(summary).not.toContainText(`Trà đá ${tag} × 2`);
    };
    await expectRetailSummary();
    await expectNoHorizontalScroll(page);
    const phone = newPhone();
    await fillAndConfirm(page, phone, "Khách bún chả", ids.pointA);
    await expect(page.getByTestId("order-total")).toHaveText(priceText(150000));
    await expectRetailSummary();
    await expectNoHorizontalScroll(page);
    const submit = page.getByRole("button", { name: "Đặt đơn" });
    await expectTouchHeight(submit);
    await submit.click();
    await expect(page.getByTestId("order-done")).toBeVisible();
    await expect(page.getByTestId("order-done-total")).toHaveText(priceText(150000));
    expect(await storedCart(page, ids.shopItem)).toBeNull();

    const order = await prisma!.order.findFirst({ where: { phoneNormalized: phone }, include: { items: true } });
    expect(order?.shopId).toBe(ids.shopItem);
    expect(order?.totalVnd).toBe(150000);
    expect(order?.items).toHaveLength(3);
    expect(order?.items.every((i) => i.kind === "RETAIL")).toBe(true);
    const qty = Object.fromEntries(order!.items.map((i) => [i.dishId, i.quantity]));
    expect(qty).toEqual({ [ids.bunCha]: 3, [ids.traDa]: 2, [ids.quay]: 1 });
  });

  test("quán suất: 1 suất 40k + 2 trà đá (mục Món lẻ / đồ uống) đặt đơn, tổng 50.000 đ", async ({ page }) => {
    await page.goto(`/quan/${ids.shopCombo}`);
    await expect(page.getByRole("heading", { name: "Món lẻ / đồ uống" })).toBeVisible();
    const card = page.locator(`li[data-set-meal-id="${ids.comboSet}"]`);
    await card.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await addRetail(page, ids.comboTea, 2);
    await expect(page.getByTestId("cart-total")).toHaveText(priceText(50000));

    await page.getByTestId("cart").getByRole("link", { name: "Đặt đơn" }).click();
    await expect(page.getByTestId("order-total")).toHaveText(priceText(50000));
    const phone = newPhone();
    await fillAndConfirm(page, phone, "Khách cơm gà", ids.pointA);
    await page.getByRole("button", { name: "Đặt đơn" }).click();
    await expect(page.getByTestId("order-done")).toBeVisible();
    await expect(page.getByTestId("order-done-total")).toHaveText(priceText(50000));

    const order = await prisma!.order.findFirst({ where: { phoneNormalized: phone }, include: { items: true } });
    expect(order?.totalVnd).toBe(50000);
    const tea = order?.items.find((i) => i.dishId === ids.comboTea);
    expect(tea).toMatchObject({ kind: "RETAIL", quantity: 2, unitPriceVnd: 5000 });
    expect(order?.items.find((i) => i.setMealId === ids.comboSet)).toMatchObject({ quantity: 1, unitPriceVnd: 40000 });
  });

  test("giới hạn món: 35k chặn mặn thứ 3; 40k chọn 3 mặn + 1 rau và 2 mặn + 2 rau; đặt đơn thành công; 360px", async ({
    page,
  }) => {
    await page.goto(`/quan/${ids.shopLimit}`);
    const b = page.getByTestId("custom-set");
    const bar = b.getByTestId("custom-set-bar");
    const tier = (vnd: number) =>
      bar.getByRole("group", { name: "Mức giá suất" }).locator("button", {
        hasText: new RegExp(`^${vnd.toLocaleString("vi-VN").replace(/\./g, "\\.")}`),
      });
    const tick = (id: string) =>
      b.locator(`[data-builder-dish-id="${id}"] label`).click({ position: { x: 20, y: 20 } });
    const box = (id: string) => b.locator(`[data-builder-dish-id="${id}"] input[type=checkbox]`);
    const add = bar.getByRole("button", { name: "Thêm suất vào giỏ" });
    const [m1, m2, m3] = ids.limitMan;
    const [r1, r2] = ids.limitRau;

    // 35k: mặn thứ 3 bị chặn, có thông báo.
    await expectTouchHeight(tier(35000));
    await expectTouchHeight(tier(40000));
    await tier(35000).click();
    await tick(m1);
    await tick(m2);
    await tick(m3);
    await expect(box(m3)).not.toBeChecked();
    await expect(bar.getByRole("alert")).toHaveText("Suất 35.000 đ tối đa 2 món mặn");
    await expect(bar.getByTestId("custom-set-group-counts")).toHaveText("Mặn 2/2 · Rau 0/1");

    // Đổi 40k: 3 mặn + 1 rau.
    await tier(40000).click();
    await tick(m3);
    await tick(r1);
    await expect(box(m3)).toBeChecked();
    await expect(box(r1)).toBeChecked();
    await expect(bar.getByTestId("custom-set-group-counts")).toHaveText("Mặn 3/3 · Rau 1/2 · Tổng 4/4");
    await expect(tier(35000).getByTestId("tier-reason")).toHaveText("tối đa 2 món mặn");
    await add.click();
    await expect(bar.getByText("Đã thêm 1 suất vào giỏ.")).toBeVisible();

    // 40k: 2 mặn + 2 rau.
    for (const id of [m1, m2, r1, r2]) await tick(id);
    await tier(40000).click();
    await expect(bar.getByTestId("custom-set-group-counts")).toHaveText("Mặn 2/3 · Rau 2/2 · Tổng 4/4");
    await add.click();
    await expect(bar.getByText("Đã thêm 1 suất vào giỏ.")).toBeVisible();
    await expect(page.getByTestId("cart-total")).toHaveText(priceText(80000));
    await expectNoHorizontalScroll(page);

    await page.getByTestId("cart").getByRole("link", { name: "Đặt đơn" }).click();
    await expect(page.getByTestId("order-total")).toHaveText(priceText(80000));
    const phone = newPhone();
    await fillAndConfirm(page, phone, "Khách giới hạn", ids.pointA);
    await page.getByRole("button", { name: "Đặt đơn" }).click();
    await expect(page.getByTestId("order-done")).toBeVisible();
    await expect(page.getByTestId("order-done-total")).toHaveText(priceText(80000));

    const order = await prisma!.order.findFirst({ where: { phoneNormalized: phone }, include: { items: true } });
    expect(order?.shopId).toBe(ids.shopLimit);
    expect(order?.totalVnd).toBe(80000);
    expect(order?.items).toHaveLength(2);
    expect(order?.items.every((i) => i.unitPriceVnd === 40000 && i.quantity === 1)).toBe(true);
  });

  test("màn xác nhận hiện ghi chú từng suất, không hiện giá món lẻ; ghi chú được lưu vào đơn", async ({
    page,
  }) => {
    const phone = newPhone();
    const note = `Ít cơm, nhiều rau ${tag}`;
    await seedCart(page, ids.shopOpen, [
      { kind: "set", setMealId: ids.setA, name: names.setA, unitPriceVnd: 30000, quantity: 2, note },
      { kind: "set", setMealId: ids.setB, name: names.setB, unitPriceVnd: 20000, quantity: 1 },
    ]);
    await page.goto(`/quan/${ids.shopOpen}/dat-don`);
    await expect(page.getByTestId("order-line-note")).toHaveText(`Ghi chú: ${note}`);
    await fillAndConfirm(page, phone, "Khách ghi chú", ids.pointA);
    const summary = page.getByTestId("order-summary");
    await expect(summary.getByTestId("order-line-note")).toHaveCount(1);
    await expect(summary.locator(`li[data-order-line="set:${ids.setA}#${note}"]`)).toContainText(
      `Ghi chú: ${note}`,
    );
    // Chỉ giá suất (thành tiền từng dòng) và tổng; không có giá món lẻ (10.000 / 15.000 / 7.000).
    for (const dishPrice of ["10.000", "15.000", "7.000"]) {
      await expect(page.getByTestId("order-confirm")).not.toContainText(dishPrice);
    }
    await expect(page.getByTestId("order-total")).toHaveText(priceText(80000));
    await expectNoHorizontalScroll(page);
    await page.getByRole("button", { name: "Đặt đơn" }).click();
    await expect(page.getByTestId("order-done")).toBeVisible();

    const order = await prisma!.order.findFirst({
      where: { phoneNormalized: phone },
      include: { items: true },
    });
    expect(order?.items.find((i) => i.setMealId === ids.setA)?.note).toBe(note);
    expect(order?.items.find((i) => i.setMealId === ids.setB)?.note ?? null).toBeNull();
  });

  test("màn xác nhận lấy giá từ server: giỏ 35.000 đ, quán đổi 40.000 đ thì hiện 40.000 đ kèm 'Giá đã cập nhật'; món hết bị bỏ; tổng sau khi đặt bằng tổng xác nhận; 360px", async ({
    page,
  }) => {
    const db = prisma!;
    const phone = newPhone();
    const setName = `Suất đổi giá ${tag}`;
    const setId = (
      await db.setMeal.create({
        data: { shopId: ids.shopOpen, name: setName, priceVnd: 35000, items: { create: [{ dishId: ids.rice }] } },
      })
    ).id;
    const goneName = `Suất vừa hết ${tag}`;
    const goneId = (
      await db.setMeal.create({
        data: { shopId: ids.shopOpen, name: goneName, priceVnd: 25000, items: { create: [{ dishId: ids.rice }] } },
      })
    ).id;
    try {
      await seedCart(page, ids.shopOpen, [
        { kind: "set", setMealId: setId, name: setName, unitPriceVnd: 35000, quantity: 1 },
        { kind: "set", setMealId: goneId, name: goneName, unitPriceVnd: 25000, quantity: 1 },
      ]);
      await page.goto(`/quan/${ids.shopOpen}/dat-don`);
      await expect(page.getByTestId("order-total")).toHaveText(priceText(60000));
      // Quán đổi giá và hết một suất sau khi khách đã cho vào giỏ.
      await db.setMeal.update({ where: { id: setId }, data: { priceVnd: 40000 } });
      await db.setMeal.update({ where: { id: goneId }, data: { isAvailable: false } });

      await fillAndConfirm(page, phone, "Khách đổi giá", ids.pointA);
      expect(page.viewportSize()?.width).toBe(360);
      const line = page.locator(`li[data-order-line="set:${setId}"]`);
      await expect(line.getByTestId("order-line-total")).toHaveText(priceText(40000));
      await expect(line.getByTestId("order-line-price-updated")).toContainText("Giá đã cập nhật");
      await expect(page.getByTestId("order-price-updated")).toContainText("Giá đã cập nhật");
      await expect(page.locator(`li[data-order-line="set:${goneId}"]`)).toHaveCount(0);
      await expect(page.getByTestId("order-removed")).toContainText(`${goneName}: đã hết`);
      const total = page.getByTestId("order-total");
      await expect(total).toHaveText(priceText(40000));
      const confirmTotal = await total.textContent();
      await expectNoHorizontalScroll(page);
      // Giỏ đã được cập nhật theo giá mới và bỏ suất hết.
      const stored = JSON.parse((await storedCart(page, ids.shopOpen)) ?? "null");
      expect(stored.lines).toEqual([
        expect.objectContaining({ kind: "set", setMealId: setId, unitPriceVnd: 40000, quantity: 1 }),
      ]);

      await page.getByRole("button", { name: "Đặt đơn" }).click();
      await expect(page.getByTestId("order-done")).toBeVisible();
      await expect(page.getByTestId("order-done-total")).toHaveText(confirmTotal!);
      const order = await db.order.findFirst({ where: { phoneNormalized: phone }, include: { items: true } });
      expect(order?.totalVnd).toBe(40000);
      expect(order?.items.map((i) => [i.setMealId, i.unitPriceVnd])).toEqual([[setId, 40000]]);
    } finally {
      await db.order.deleteMany({ where: { phoneNormalized: phone } });
      await db.setMeal.deleteMany({ where: { id: { in: [setId, goneId] } } });
    }
  });

  test("gợi ý số chỉ từ máy này: số đặt ở máy khác không gợi ý; 6 chữ số chưa gợi ý, 7 thì có kèm điểm giao lần trước; lần sau điền điểm mới; 360px", async ({
    page,
    browser,
  }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const phone = newPhone();
    // Số này đã đặt ở máy khác (server có KnownPhone, điểm A) nhưng máy này chưa đặt lần nào.
    await prisma!.knownPhone.create({
      data: {
        phoneNormalized: phone,
        lastCustomerName: "Khách cũ",
        lastDeliveryPointId: ids.pointA,
        orderCount: 1,
        lastOrderAt: new Date(),
      },
    });
    const cartLines: SeedLine[] = [
      { kind: "set", setMealId: ids.setB, name: names.setB, unitPriceVnd: 20000, quantity: 1 },
    ];
    await seedCart(page, ids.shopOpen, cartLines);
    await page.goto(`/quan/${ids.shopOpen}/dat-don`);
    await expect(page.getByTestId("order-form")).toBeVisible();
    await phoneInput(page).fill(phone.slice(0, 7));
    await page.waitForTimeout(800);
    await expect(suggestions(page)).toHaveCount(0);
    await phoneInput(page).fill(phone);
    await page.waitForTimeout(300);
    await expect(suggestions(page)).toHaveCount(0);

    // Đặt đơn trên máy này ở điểm A.
    await fillAndConfirm(page, phone, "Khách quen", ids.pointA);
    await page.getByRole("button", { name: "Đặt đơn" }).click();
    await expect(page.getByTestId("order-done")).toBeVisible();

    await seedCart(page, ids.shopOpen, cartLines);
    await page.goto(`/quan/${ids.shopOpen}/dat-don`);
    await phoneInput(page).fill(phone.slice(0, 6));
    await page.waitForTimeout(500);
    await expect(suggestions(page)).toHaveCount(0);

    await phoneInput(page).fill(phone.slice(0, 7));
    const option = suggestions(page).getByRole("button", { name: new RegExp(`^${phone}`) });
    await expect(option).toBeVisible();
    await expect(option).toContainText(`Giao lần trước: ${names.pointA}`);
    await expect(suggestions(page).getByRole("button", { name: `Xóa ${phone}` })).toBeVisible();
    await expectTouchHeight(option);
    await expectTouchHeight(suggestions(page).getByRole("button", { name: `Xóa ${phone}` }));
    await expectNoHorizontalScroll(page);
    await option.click();
    await expect(phoneInput(page)).toHaveValue(phone);
    await expect(pointSelect(page)).toHaveValue(ids.pointA);
    await expect(suggestions(page)).toHaveCount(0);

    // Vẫn sửa được điểm giao.
    await pointSelect(page).selectOption(ids.pointB);
    await page.getByLabel("Tên người đặt").fill("Khách quen");
    await page.getByRole("button", { name: "Tiếp tục" }).click();
    await expect(page.getByTestId("confirm-point")).toHaveText(names.pointB);
    await page.getByRole("button", { name: "Đặt đơn" }).click();
    await expect(page.getByTestId("order-done")).toBeVisible();

    // Lần đặt sau: gợi ý điền điểm mới (B); gõ đủ 10 chữ số vẫn hiện gợi ý để bấm điền điểm giao.
    await seedCart(page, ids.shopOpen, cartLines);
    await page.goto(`/quan/${ids.shopOpen}/dat-don`);
    await phoneInput(page).fill(phone.slice(0, 7));
    const again = suggestions(page).getByRole("button", { name: new RegExp(`^${phone}`) });
    await expect(again).toContainText(`Giao lần trước: ${names.pointB}`);
    await phoneInput(page).fill("");
    await expect(suggestions(page)).toHaveCount(0);
    await phoneInput(page).fill(phone);
    const exact = suggestions(page).getByRole("button", { name: new RegExp(`^${phone}`) });
    await expect(exact).toBeVisible();
    await expect(exact).toContainText(`Giao lần trước: ${names.pointB}`);
    await exact.click();
    await expect(pointSelect(page)).toHaveValue(ids.pointB);

    // Máy khác (trình duyệt mới, localStorage trống): không gợi ý số này dù server đã có đơn.
    const other = await browser.newContext();
    try {
      const otherPage = await other.newPage();
      await seedCart(otherPage, ids.shopOpen, cartLines);
      await otherPage.goto(`/quan/${ids.shopOpen}/dat-don`);
      await expect(otherPage.getByTestId("order-form")).toBeVisible();
      await phoneInput(otherPage).fill(phone.slice(0, 7));
      await otherPage.waitForTimeout(800);
      await expect(suggestions(otherPage)).toHaveCount(0);
    } finally {
      await other.close();
    }
  });

  test("gợi ý số: máy giữ tối đa 5 số, số mới đặt lên đầu; nút Xóa bỏ đúng số đó", async ({ page }) => {
    const prefix = `09${String(randomInt(0, 100_000)).padStart(5, "0")}`;
    const old = Array.from({ length: 5 }, (_, i) => `${prefix}00${i}`);
    const phone = `${prefix}009`;
    phones.push(...old, phone);
    const cartLines: SeedLine[] = [
      { kind: "set", setMealId: ids.setB, name: names.setB, unitPriceVnd: 20000, quantity: 1 },
    ];
    await seedCart(page, ids.shopOpen, cartLines);
    // Máy này đã đặt 5 số (cũ nhất ở cuối).
    await page.evaluate(
      (list) =>
        localStorage.setItem(
          "phones",
          JSON.stringify({ v: 1, phones: list.map((p) => ({ phone: p, deliveryPointId: null })) }),
        ),
      [...old].reverse(),
    );
    await page.goto(`/quan/${ids.shopOpen}/dat-don`);
    await phoneInput(page).fill(prefix);
    await expect(suggestions(page).getByRole("button", { name: /^Xóa / })).toHaveCount(5);

    // Đặt thêm số thứ 6: số cũ nhất bị bỏ.
    await fillAndConfirm(page, phone, "Khách sáu", ids.pointA);
    await page.getByRole("button", { name: "Đặt đơn" }).click();
    await expect(page.getByTestId("order-done")).toBeVisible();
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("phones") ?? "{}"));
    expect(stored.phones.map((e: { phone: string }) => e.phone)).toEqual([phone, old[4], old[3], old[2], old[1]]);
    expect(stored.phones[0].deliveryPointId).toBe(ids.pointA);

    await seedCart(page, ids.shopOpen, cartLines);
    await page.goto(`/quan/${ids.shopOpen}/dat-don`);
    await phoneInput(page).fill(prefix);
    await expect(suggestions(page).getByRole("button", { name: /^Xóa / })).toHaveCount(5);
    await expect(suggestions(page).getByRole("button", { name: `Xóa ${old[0]}` })).toHaveCount(0);

    // Xóa đúng số old[2]; các số khác còn nguyên, cả sau khi tải lại trang.
    await suggestions(page).getByRole("button", { name: `Xóa ${old[2]}` }).click();
    await expect(suggestions(page).getByRole("button", { name: `Xóa ${old[2]}` })).toHaveCount(0);
    await expect(suggestions(page).getByRole("button", { name: /^Xóa / })).toHaveCount(4);
    await page.reload();
    await phoneInput(page).fill(prefix);
    await expect(suggestions(page).getByRole("button", { name: /^Xóa / })).toHaveCount(4);
    const left = await page.evaluate(() => JSON.parse(localStorage.getItem("phones") ?? "{}"));
    expect(left.phones.map((e: { phone: string }) => e.phone)).toEqual([phone, old[4], old[3], old[1]]);
  });

  test("bấm đúp Đặt đơn chỉ gửi một lần, không nhân đôi suất trong đơn", async ({ page }) => {
    const phone = newPhone();
    const lines: SeedLine[] = [
      { kind: "set", setMealId: ids.setA, name: names.setA, unitPriceVnd: 30000, quantity: 2 },
      {
        kind: "custom",
        dishIds: [ids.egg],
        dishNames: [names.egg],
        priceTierId: ids.tier35,
        unitPriceVnd: 35000,
        quantity: 1,
      },
    ];
    const expectedTotal = 2 * 30000 + 35000;
    await seedCart(page, ids.shopOpen, lines);
    await page.goto(`/quan/${ids.shopOpen}/dat-don`);
    await fillAndConfirm(page, phone, "Khách bấm đúp", ids.pointA);

    let placeOrderCalls = 0;
    let releaseRequest!: () => void;
    const requestHeld = new Promise<void>((resolve) => {
      releaseRequest = resolve;
    });
    let markRequestSeen!: () => void;
    const firstRequestArrived = new Promise<void>((resolve) => {
      markRequestSeen = resolve;
    });
    await page.route(`**/quan/${ids.shopOpen}/dat-don`, async (route) => {
      const req = route.request();
      if (
        req.method() === "POST" &&
        req.headers()["next-action"] &&
        parsePlaceOrderBody(req.postData()) !== null
      ) {
        placeOrderCalls++;
        markRequestSeen();
        await requestHeld;
      }
      await route.continue();
    });

    try {
      await page.getByRole("button", { name: "Đặt đơn" }).dblclick();
      await firstRequestArrived;
      await expect(page.getByRole("button", { name: "Đang gửi đơn…" })).toBeDisabled();
      releaseRequest();
      await expect(page.getByTestId("order-done")).toBeVisible();
    } finally {
      releaseRequest();
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }

    expect(placeOrderCalls).toBe(1);
    await expect(page.getByTestId("order-done-total")).toHaveText(priceText(expectedTotal));

    const orders = await prisma!.order.findMany({
      where: { phoneNormalized: phone },
      include: { items: true },
    });
    expect(orders).toHaveLength(1);
    expect(orders[0].totalVnd).toBe(expectedTotal);
    expect(orders[0].items).toHaveLength(2);
    const setItem = orders[0].items.find((i) => i.setMealId === ids.setA);
    const customItem = orders[0].items.find((i) => i.setMealId === null && i.dishId === ids.egg);
    expect(setItem?.quantity).toBe(2);
    expect(customItem?.quantity).toBe(1);
  });

  test("đặt nhóm: số đã có đơn 49 suất, đặt thêm 2 suất thì tách thành đơn mới; tra cứu thấy 2 đơn; 360px", async ({
    page,
  }) => {
    // Tra cứu dùng chung giới hạn theo IP với khach-lookup/khach-amend: chờ cửa sổ trước.
    test.setTimeout(150_000);
    const phone = newPhone();
    const full = await prisma!.order.create({
      data: {
        code: `G${randomBytes(4).toString("hex").toUpperCase().slice(0, 7)}`,
        shopId: ids.shopOpen,
        shopMealId: ids.shopMealOpen,
        deliveryPointId: ids.pointA,
        phoneNormalized: phone,
        totalVnd: 49 * 30000,
        items: {
          create: [
            {
              setMealId: ids.setA,
              ordererName: "Nhóm",
              itemName: names.setA,
              unitPriceVnd: 30000,
              quantity: 49,
            },
          ],
        },
      },
      include: { items: true },
    });

    await seedCart(page, ids.shopOpen, [
      { kind: "set", setMealId: ids.setA, name: names.setA, unitPriceVnd: 30000, quantity: 2 },
    ]);
    await page.goto(`/quan/${ids.shopOpen}/dat-don`);
    await fillAndConfirm(page, phone, "Người đặt sau", ids.pointB);
    await page.getByRole("button", { name: "Đặt đơn" }).click();

    await expect(page.getByTestId("order-done")).toBeVisible();
    const code = (await page.getByTestId("order-code").textContent())?.trim() ?? "";
    expect(code).toMatch(/^[A-Z0-9]{8}$/);
    expect(code).not.toBe(full.code);
    await expect(page.getByTestId("order-done-split")).toHaveText(
      `Đơn chung của số này đã đủ 50 suất, phần của bạn được đặt thành đơn mới mã ${code}.`,
    );
    await expect(page.getByText("Lần đặt này được gộp vào đơn bạn đã đặt trước đó ở bữa này.")).toHaveCount(0);
    await expect(page.getByTestId("order-done-total")).toHaveText(priceText(2 * 30000));
    await expectNoHorizontalScroll(page);

    const after = await prisma!.order.findUniqueOrThrow({ where: { id: full.id }, include: { items: true } });
    expect(after).toEqual(full);
    const fresh = await prisma!.order.findUniqueOrThrow({ where: { code }, include: { items: true } });
    expect(fresh).toMatchObject({ phoneNormalized: phone, deliveryPointId: ids.pointB, totalVnd: 60000 });
    expect(fresh.items.reduce((sum, i) => sum + i.quantity, 0)).toBe(2);

    await waitForLookupWindow();
    markLookupWindowStart();
    await page.goto("/tra-cuu");
    await page.getByLabel("Số điện thoại").fill(phone);
    await page.getByRole("button", { name: "Tra cứu" }).click();
    const found = page.getByTestId("lookup-order");
    await expect(found).toHaveCount(2);
    await expect(page.locator(`[data-testid="lookup-order"][data-code="${code}"]`)).toHaveCount(1);
    await expect(page.locator(`[data-testid="lookup-order"][data-code="${full.code}"]`)).toHaveCount(1);
    await expectNoHorizontalScroll(page);
  });

  test("số điện thoại sai bị từ chối bằng tiếng Việt (form và server action)", async ({
    page,
    request,
  }) => {
    await seedCart(page, ids.shopOpen, [
      { kind: "set", setMealId: ids.setA, name: names.setA, unitPriceVnd: 30000, quantity: 1 },
    ]);
    await page.goto(`/quan/${ids.shopOpen}/dat-don`);
    const message = "Số điện thoại không hợp lệ. Vui lòng nhập 10 chữ số, bắt đầu bằng 0.";
    for (const bad of ["12345", "091234567", "1912345678"]) {
      await phoneInput(page).fill(bad);
      await page.getByLabel("Tên người đặt").fill("Khách");
      await pointSelect(page).selectOption(ids.pointA);
      await page.getByRole("button", { name: "Tiếp tục" }).click();
      await expect(page.getByText(message)).toBeVisible();
      await expect(page.getByTestId("order-confirm")).toHaveCount(0);
    }

    const captured = await captureActionRequest(page);
    const text = await callPlaceOrder(request, captured, {
      shopId: ids.shopOpen,
      customerName: "Khách",
      phone: "12345",
      deliveryPointId: ids.pointA,
      lines: [{ setMealId: ids.setA, quantity: 1 }],
    });
    expect(text).toContain('"code":"INVALID_PHONE"');
    expect(text).toContain(message);
  });

  test("quán chưa mở hoặc đã đóng thì không đặt được, cả khi gọi thẳng server action", async ({
    page,
    request,
  }) => {
    for (const shopId of [ids.shopNotOpened, ids.shopClosed]) {
      await seedCart(page, shopId, [
        { kind: "set", setMealId: ids.setClosed, name: "Suất", unitPriceVnd: 25000, quantity: 1 },
      ]);
      await page.goto(`/quan/${shopId}/dat-don`);
      await expect(page.getByTestId("order-closed")).toBeVisible();
      await expect(page.getByRole("button", { name: "Tiếp tục" })).toBeDisabled();
      await expectNoHorizontalScroll(page);
    }

    const captured = await captureActionRequest(page);
    // Gọi đúng action thật: quán đang mở thì đặt được (đảm bảo cách gọi thẳng là đúng).
    const okPhone = newPhone();
    const okText = await callPlaceOrder(request, captured, {
      shopId: ids.shopOpen,
      customerName: "Khách gọi thẳng",
      phone: okPhone,
      deliveryPointId: ids.pointA,
      lines: [{ setMealId: ids.setA, quantity: 1 }],
    });
    expect(okText).toContain('"ok":true');
    expect(await orderCount(okPhone)).toBe(1);

    for (const [shopId, lines] of [
      [ids.shopClosed, [{ setMealId: ids.setClosed, quantity: 1 }]],
      [ids.shopNotOpened, [{ setMealId: ids.setA, quantity: 1 }]],
    ] as const) {
      const phone = newPhone();
      const text = await callPlaceOrder(request, captured, {
        shopId,
        customerName: "Khách gọi thẳng",
        phone,
        deliveryPointId: ids.pointA,
        lines,
      });
      expect(text).toContain('"code":"NOT_OPEN"');
      expect(text).toContain("Quán chưa mở hoặc đã đóng nhận đơn cho bữa này.");
      expect(await orderCount(phone)).toBe(0);
    }
    expect(
      await prisma!.order.count({ where: { shopId: { in: [ids.shopClosed, ids.shopNotOpened] } } }),
    ).toBe(0);
  });

  test("món vừa hết/ẩn hoặc quán vừa đóng lúc bấm Đặt: không tạo đơn, báo tên món, giỏ giữ nguyên", async ({
    page,
  }) => {
    const db = prisma!;
    const lines: SeedLine[] = [
      { kind: "set", setMealId: ids.setB, name: names.setB, unitPriceVnd: 20000, quantity: 2 },
      {
        kind: "custom",
        dishIds: [ids.egg],
        dishNames: [names.egg],
        priceTierId: ids.tier35,
        unitPriceVnd: 35000,
        quantity: 1,
      },
    ];
    const cases: Array<{
      label: string;
      breakIt: () => Promise<unknown>;
      fixIt: () => Promise<unknown>;
      expectText: string[];
    }> = [
      {
        label: "món vừa hết",
        breakIt: () => db.dish.update({ where: { id: ids.egg }, data: { isAvailable: false } }),
        fixIt: () => db.dish.update({ where: { id: ids.egg }, data: { isAvailable: true } }),
        expectText: ["Món đã hết hoặc ngừng bán", names.egg],
      },
      {
        label: "suất vừa ẩn",
        breakIt: () => db.setMeal.update({ where: { id: ids.setB }, data: { isHidden: true } }),
        fixIt: () => db.setMeal.update({ where: { id: ids.setB }, data: { isHidden: false } }),
        expectText: ["Món đã hết hoặc ngừng bán", names.setB],
      },
      {
        label: "quán vừa đóng",
        breakIt: () =>
          db.shopMeal.update({ where: { id: ids.shopMealOpen }, data: { isOpen: false } }),
        fixIt: () =>
          db.shopMeal.update({ where: { id: ids.shopMealOpen }, data: { isOpen: true } }),
        expectText: ["Quán chưa mở hoặc đã đóng nhận đơn cho bữa này."],
      },
    ];

    for (const c of cases) {
      const phone = newPhone();
      await seedCart(page, ids.shopOpen, lines);
      await page.goto(`/quan/${ids.shopOpen}/dat-don`);
      await fillAndConfirm(page, phone, "Khách", ids.pointA);
      const before = await storedCart(page, ids.shopOpen);
      expect(before, c.label).not.toBeNull();

      await c.breakIt();
      try {
        await page.getByRole("button", { name: "Đặt đơn" }).click();
        const error = page.getByTestId("order-error");
        await expect(error, c.label).toBeVisible();
        for (const t of c.expectText) await expect(error, c.label).toContainText(t);
        await expect(page.getByTestId("order-done")).toHaveCount(0);
        await expect(page.getByTestId("order-total")).toHaveText(priceText(2 * 20000 + 35000));
        await expectNoHorizontalScroll(page);
        expect(await storedCart(page, ids.shopOpen), c.label).toBe(before);
        expect(await orderCount(phone), c.label).toBe(0);
      } finally {
        await c.fixIt();
      }

      // Sau khi khôi phục, bấm lại thì đặt được với giỏ cũ.
      await page.getByRole("button", { name: "Đặt đơn" }).click();
      await expect(page.getByTestId("order-done"), c.label).toBeVisible();
      await expect(page.getByTestId("order-done-total")).toHaveText(priceText(2 * 20000 + 35000));
      expect(await orderCount(phone), c.label).toBe(1);
    }
  });

  /**
   * Chạy seed demo hai lần (lần hai phải không lỗi), chỉ khi database chưa có quán hay tài
   * khoản mẫu; nếu đã có thì bỏ qua test, không ghi gì (seed ghi đè mật khẩu, cấu hình quán).
   */
  async function ensureSeed() {
    if (seedState === "unknown") {
      const [shops, sellers] = await Promise.all([
        prisma!.shop.count({ where: { slug: { in: SEED_SLUGS } } }),
        prisma!.account.count({ where: { username: { in: SEED_SELLERS } } }),
      ]);
      if (shops > 0 || sellers > 0) {
        seedState = "present";
      } else {
        seedState = "seeded";
        seedUploadDir = await mkdtemp(path.join(tmpdir(), "e2e-seed-"));
        // prisma/seed.ts dùng import.meta nên chạy bằng tsx như `npm run seed -- --demo`.
        const run = () =>
          execFileSync(path.resolve(__dirname, "..", "node_modules", ".bin", "tsx"), ["prisma/seed.ts", "--demo"], {
            cwd: path.resolve(__dirname, ".."),
            stdio: "pipe",
            env: {
              ...process.env,
              ADMIN_USERNAME: seedAdmin,
              ADMIN_PASSWORD: SEED_PASSWORD,
              DEMO_SELLER_PASSWORD: SEED_PASSWORD,
              UPLOAD_DIR: seedUploadDir,
            },
          });
        run();
        run();
      }
    }
    test.skip(seedState === "present", SEED_PRESENT_REASON);
  }

  const seedShop = async (slug: string) => prisma!.shop.findUniqueOrThrow({ where: { slug } });
  const seedDish = async (shopId: string, name: string) =>
    (await prisma!.dish.findFirstOrThrow({ where: { shopId, name } })).id;

  async function fillAndConfirmByPointName(page: Page, phone: string, name: string, pointName: string) {
    await phoneInput(page).fill(phone);
    await page.getByLabel("Tên người đặt").fill(name);
    await pointSelect(page).selectOption({ label: pointName });
    await page.getByRole("button", { name: "Tiếp tục" }).click();
    await expect(page.getByTestId("order-confirm")).toBeVisible();
  }

  test("dữ liệu seed, Bún Phở (Món lẻ): 3 bún chả 45k + 2 trà đá 5k + 1 quẩy 5k, đặt đơn, tổng 150.000 đ; 360px", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await ensureSeed();
    const shop = await seedShop("bun-pho-san-bay");
    expect(shop.saleMode).toBe("ITEM");
    const bunCha = await seedDish(shop.id, "Bún chả Hà Nội");
    const traDa = await seedDish(shop.id, "Trà đá");
    const quay = await seedDish(shop.id, "Quẩy");

    await page.goto(`/quan/${shop.id}`);
    await expect(page.locator("[data-set-meal-id]")).toHaveCount(0);
    await expect(page.getByTestId("custom-set")).toHaveCount(0);
    // Tải trang chưa có ô ghi chú nào; bấm "+ Ghi chú" thì mở ô và có con trỏ.
    await expect(page.locator("textarea")).toHaveCount(0);
    const bunCard = page.locator(`li[data-retail-dish-id="${bunCha}"]`);
    // Bấm "Thêm vào giỏ" một lần: giỏ có 1 món, card hiện "Trong giỏ: 1".
    await bunCard.getByRole("button", { name: "Thêm vào giỏ" }).click();
    await expect(page.getByTestId("cart-portions")).toHaveText("1 món");
    await expect(bunCard.getByTestId("in-cart")).toHaveText("Trong giỏ: 1");
    await expect(bunCard.getByTestId("stepper-value")).toHaveText("1");
    await bunCard.getByRole("button", { name: "+ Ghi chú" }).click();
    await expect(bunCard.getByLabel("Ghi chú")).toBeFocused();
    await addRetail(page, bunCha, 2);
    await expect(bunCard.getByTestId("in-cart")).toHaveText("Trong giỏ: 3");
    await addRetail(page, traDa, 2);
    await addRetail(page, quay, 1);
    await expect(page.getByTestId("cart-total")).toHaveText(priceText(150000));
    await expectNoHorizontalScroll(page);

    await page.getByTestId("cart").getByRole("link", { name: "Đặt đơn" }).click();
    await expect(page.getByTestId("order-total")).toHaveText(priceText(150000));
    const phone = newPhone();
    await fillAndConfirmByPointName(page, phone, "Khách seed bún chả", "Nhà ga T1 - Cổng nhân viên");
    await expect(page.getByTestId("order-total")).toHaveText(priceText(150000));
    await page.getByRole("button", { name: "Đặt đơn" }).click();
    await expect(page.getByTestId("order-done")).toBeVisible();
    await expect(page.getByTestId("order-done-total")).toHaveText(priceText(150000));

    const order = await prisma!.order.findFirst({ where: { phoneNormalized: phone }, include: { items: true } });
    expect(order?.shopId).toBe(shop.id);
    expect(order?.totalVnd).toBe(150000);
    expect(order?.items.every((i) => i.kind === "RETAIL")).toBe(true);
    expect(Object.fromEntries(order!.items.map((i) => [i.dishId, i.quantity]))).toEqual({
      [bunCha]: 3,
      [traDa]: 2,
      [quay]: 1,
    });
  });

  test("dữ liệu seed, Cơm Nhà (Suất): 35k chặn mặn thứ 3; 40k 3 mặn + 1 rau + 1 trà đá lẻ, tổng 45.000 đ; 360px", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await ensureSeed();
    const shop = await seedShop("com-nha-noi-bai");
    expect(shop.saleMode).toBe("COMBO");
    const [m1, m2, m3] = [
      await seedDish(shop.id, "Thịt kho trứng"),
      await seedDish(shop.id, "Cá rô phi sốt cà chua"),
      await seedDish(shop.id, "Gà rang gừng"),
    ];
    const r1 = await seedDish(shop.id, "Rau muống xào tỏi");
    const traDa = await seedDish(shop.id, "Trà đá");

    await page.goto(`/quan/${shop.id}`);
    const b = page.getByTestId("custom-set");
    const bar = b.getByTestId("custom-set-bar");
    const tier = (vnd: number) =>
      bar.getByRole("group", { name: "Mức giá suất" }).locator("button", {
        hasText: new RegExp(`^${vnd.toLocaleString("vi-VN").replace(/\./g, "\\.")}`),
      });
    const tick = (id: string) =>
      b.locator(`[data-builder-dish-id="${id}"] label`).click({ position: { x: 20, y: 20 } });
    const box = (id: string) => b.locator(`[data-builder-dish-id="${id}"] input[type=checkbox]`);

    await tier(35000).click();
    await tick(m1);
    await tick(m2);
    await tick(m3);
    await expect(box(m3)).not.toBeChecked();
    await expect(bar.getByRole("alert")).toHaveText("Suất 35.000 đ tối đa 2 món mặn");

    await tier(40000).click();
    await tick(m3);
    await tick(r1);
    await expect(bar.getByTestId("custom-set-group-counts")).toHaveText("Mặn 3/3 · Rau 1/2 · Tổng 4/4");
    await bar.getByRole("button", { name: "Thêm suất vào giỏ" }).click();
    await expect(bar.getByText("Đã thêm 1 suất vào giỏ.")).toBeVisible();
    await addRetail(page, traDa, 1);
    await expect(page.getByTestId("cart-total")).toHaveText(priceText(45000));
    await expectNoHorizontalScroll(page);

    await page.getByTestId("cart").getByRole("link", { name: "Đặt đơn" }).click();
    await expect(page.getByTestId("order-total")).toHaveText(priceText(45000));
    const phone = newPhone();
    await fillAndConfirmByPointName(page, phone, "Khách seed cơm nhà", "Nhà ga T2 - Sảnh đến");
    await page.getByRole("button", { name: "Đặt đơn" }).click();
    await expect(page.getByTestId("order-done-total")).toHaveText(priceText(45000));
    const order = await prisma!.order.findFirst({ where: { phoneNormalized: phone }, include: { items: true } });
    expect(order?.totalVnd).toBe(45000);
    expect(order?.items.find((i) => i.dishId === traDa)).toMatchObject({ kind: "RETAIL", unitPriceVnd: 5000 });
  });

  test("dữ liệu seed: admin đổi kiểu bán Cơm Nhà sang Món lẻ thì trang khách đổi theo, rồi trả lại Suất", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await ensureSeed();
    const shop = await seedShop("com-nha-noi-bai");
    const traDa = await seedDish(shop.id, "Trà đá");

    await page.goto("/dang-nhap");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Tên đăng nhập").fill(seedAdmin);
    await page.getByLabel("Mật khẩu").fill(SEED_PASSWORD);
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    await expect(page).toHaveURL(/\/admin\/quan$/);

    await page.goto(`/quan/${shop.id}`);
    await expect(page.getByTestId("custom-set")).toBeVisible();

    try {
      await page.goto(`/admin/quan/${shop.id}/sua`);
      await page.waitForLoadState("networkidle");
      await page.getByLabel("Kiểu bán").selectOption("ITEM");
      await page.getByRole("button", { name: "Lưu thay đổi" }).click();
      await expect(page).toHaveURL(/\/admin\/quan$/);
      expect((await seedShop("com-nha-noi-bai")).saleMode).toBe("ITEM");

      await page.goto(`/quan/${shop.id}`);
      await expect(page.locator("[data-set-meal-id]")).toHaveCount(0);
      await expect(page.getByTestId("custom-set")).toHaveCount(0);
      await expect(page.locator(`li[data-retail-dish-id="${traDa}"]`)).toBeVisible();
      await expectNoHorizontalScroll(page);
    } finally {
      await prisma!.shop.update({ where: { id: shop.id }, data: { saleMode: "COMBO" } });
    }
    await page.goto(`/quan/${shop.id}`);
    await expect(page.getByTestId("custom-set")).toBeVisible();
  });
});
