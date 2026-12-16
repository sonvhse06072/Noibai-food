import { randomBytes, randomInt } from "node:crypto";
import { MealType, PrismaClient, Role } from "@prisma/client";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";
import { getVnDate, getVnDateTimeParts } from "../src/lib/time";
import { findOrCreatePriceTier } from "../src/lib/shared-price-tier";

/**
 * Trang Đơn của quán nhận đơn trực tiếp qua SSE (/api/quan/events).
 * Phần cần database đặt bữa trưa quanh giờ VN hiện tại rồi khôi phục khi xong;
 * playwright.config.ts chạy spec này riêng, sau các spec khác.
 */

const PASSWORD = "mat-khau-thu-nghiem-1";

test.describe("API sự kiện của quán khi chưa đăng nhập", () => {
  test("gọi thẳng /api/quan/events không có phiên bị từ chối", async ({ request }) => {
    const res = await request.get("/api/quan/events");
    expect(res.status()).toBe(401);
    expect(res.headers()["content-type"] ?? "").not.toContain("text/event-stream");
  });
});

/* ---------- Cần database ---------- */

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const tag = randomBytes(4).toString("hex");

interface Seller {
  shopId: string;
  username: string;
  dishId: string;
  dishName: string;
  tierId: string;
}

let sellerA: Seller;
let sellerB: Seller;
let adminUsername = "";
let pointId = "";
const phones: string[] = [];
let savedWindows: { mealType: MealType; startTime: string; endTime: string }[] = [];
let snapshotted = false;

function newPhone(): string {
  const phone = `08${String(randomInt(0, 100_000_000)).padStart(8, "0")}`;
  phones.push(phone);
  return phone;
}

function hhmm(minutes: number): string {
  const m = Math.max(0, Math.min(23 * 60 + 59, minutes));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function nowMinutesVn(): number {
  const { hour, minute } = getVnDateTimeParts(new Date());
  return hour * 60 + minute;
}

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

async function createSeller(label: string): Promise<Seller> {
  const db = prisma!;
  const username = `e2e-live-${label}-${tag}`;
  const shop = await db.shop.create({
    data: { slug: `e2e-live-${label}-${tag}`, name: `Quán live ${label} ${tag}`, saleMode: "COMBO" },
  });
  await db.account.create({
    data: {
      username,
      displayName: `Người bán live ${label}`,
      passwordHash: await hashPassword(PASSWORD, 4),
      role: Role.SELLER,
      shopId: shop.id,
    },
  });
  const now = Date.now();
  await db.shopMeal.create({
    data: {
      shopId: shop.id,
      serviceDate: new Date(`${getVnDate()}T00:00:00.000Z`),
      mealType: MealType.LUNCH,
      openAt: new Date(now - 60_000),
      closeAt: new Date(now + 2 * 60 * 60_000),
      isOpen: true,
    },
  });
  const dishName = `Cơm live ${label} ${tag}`;
  const dish = await db.dish.create({ data: { shopId: shop.id, name: dishName, priceVnd: 35000 } });
  const tier = await db.shopPriceTier.create({
    data: { shopId: shop.id, priceVnd: 35000, priceTierId: (await findOrCreatePriceTier(db, 35000)).id },
  });
  return { shopId: shop.id, username, dishId: dish.id, dishName, tierId: tier.id };
}

async function login(page: Page, username: string, home: RegExp) {
  await page.goto("/dang-nhap");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu").fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page).toHaveURL(home);
}

/** Mở tab Đơn và chờ SSE nối xong; đánh dấu window để biết trang không bị tải lại. */
async function openLiveOrders(page: Page) {
  await page.goto("/quan/don?bua=lunch");
  await expect(page.getByTestId("order-live")).toHaveAttribute("data-state", "connected");
  await page.evaluate(() => {
    (window as unknown as { __noReload?: boolean }).__noReload = true;
  });
}

async function expectNotReloaded(page: Page) {
  const flag = await page.evaluate(
    () => (window as unknown as { __noReload?: boolean }).__noReload === true,
  );
  expect(flag).toBe(true);
}

async function sellerPage(browser: Browser, seller: Seller): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 } });
  const page = await ctx.newPage();
  await login(page, seller.username, /\/quan\/mon$/);
  return { ctx, page };
}

/** Khách đặt một suất qua giao diện thật, trong context riêng. Trả mã đơn. */
async function customerOrders(browser: Browser, seller: Seller, name: string, phone = newPhone()) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 } });
  try {
    const page = await ctx.newPage();
    await page.goto(`/quan/${seller.shopId}`);
    await page.evaluate(
      ([id, value]) => localStorage.setItem(`cart:${id}`, value),
      [
        seller.shopId,
        JSON.stringify({
          v: 2,
          lines: [
            {
              kind: "custom",
              dishIds: [seller.dishId],
              dishNames: [seller.dishName],
              priceTierId: seller.tierId,
              unitPriceVnd: 35000,
              quantity: 1,
            },
          ],
        }),
      ] as const,
    );
    await page.goto(`/quan/${seller.shopId}/dat-don`);
    await page.getByLabel("Số điện thoại").fill(phone);
    await page.getByLabel("Tên người đặt").fill(name);
    await page.getByLabel("Điểm giao").selectOption(pointId);
    await page.getByRole("button", { name: "Tiếp tục" }).click();
    await page.getByRole("button", { name: "Đặt đơn" }).click();
    await expect(page.getByTestId("order-done")).toBeVisible();
    return (await page.getByTestId("order-code").textContent())?.trim() ?? "";
  } finally {
    await ctx.close();
  }
}

async function orderIdByCode(code: string): Promise<string> {
  const order = await prisma!.order.findUnique({ where: { code }, select: { id: true } });
  expect(order).not.toBeNull();
  return order!.id;
}

function liveCard(page: Page, orderId: string) {
  return page.locator(`li[data-testid="order-card"][data-order-id="${orderId}"]`);
}

async function unseenCount(page: Page): Promise<number> {
  const el = page.getByTestId("unseen-orders-count");
  if ((await el.count()) === 0) return 0;
  return Number(await el.getAttribute("data-count"));
}

test.describe("tab Đơn nhận đơn trực tiếp (cần database)", () => {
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
    pointId = (await db.deliveryPoint.create({ data: { name: `Điểm live ${tag}`, sortOrder: 9300 } })).id;
    sellerA = await createSeller("a");
    sellerB = await createSeller("b");
    adminUsername = `e2e-live-admin-${tag}`;
    await db.account.create({
      data: {
        username: adminUsername,
        displayName: "Quản trị live",
        passwordHash: await hashPassword(PASSWORD, 4),
        role: Role.ADMIN,
      },
    });
  });

  test.afterAll(async () => {
    if (!prisma) return;
    const shopIds = [sellerA?.shopId, sellerB?.shopId].filter(Boolean) as string[];
    const usernames = [sellerA?.username, sellerB?.username, adminUsername].filter(Boolean);
    await prisma.notification.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.order.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.dish.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.shopMeal.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.session.deleteMany({ where: { account: { username: { in: usernames } } } });
    await prisma.account.deleteMany({ where: { username: { in: usernames } } });
    await prisma.shop.deleteMany({ where: { id: { in: shopIds } } });
    if (pointId) await prisma.deliveryPoint.deleteMany({ where: { id: pointId } });
    await prisma.knownPhone.deleteMany({ where: { phoneNormalized: { in: phones } } });
    await prisma.loginAttempt.deleteMany({ where: { identifier: { in: usernames } } });
    if (snapshotted) {
      await prisma.$transaction([
        prisma.mealWindow.deleteMany(),
        prisma.mealWindow.createMany({ data: savedWindows }),
      ]);
    }
    await prisma.$disconnect();
  });

  test("sai role (quản trị) gọi thẳng API bị từ chối", async ({ page }) => {
    await login(page, adminUsername, /\/admin/);
    const res = await page.request.get("/api/quan/events");
    expect(res.status()).toBe(403);
  });

  test("khách đặt đơn: quán A thấy đơn và số đếm tăng ≤5 giây, không tải lại trang; quán B không nhận", async ({
    browser,
  }) => {
    const a = await sellerPage(browser, sellerA);
    const b = await sellerPage(browser, sellerB);
    try {
      await openLiveOrders(a.page);
      await openLiveOrders(b.page);
      const before = await unseenCount(a.page);

      const code = await customerOrders(browser, sellerA, "Khách live");
      const orderId = await orderIdByCode(code);
      const card = liveCard(a.page, orderId);
      await expect(card).toBeVisible({ timeout: 5_000 });
      await expect(card.getByTestId("order-new-badge")).toBeVisible({ timeout: 5_000 });
      await expect
        .poll(() => unseenCount(a.page), { timeout: 5_000 })
        .toBe(before + 1);
      await expect(a.page.getByTestId("order-live")).toHaveAttribute("data-events", "1");
      await expectNotReloaded(a.page);

      // Quán B: không nhận sự kiện và không thấy đơn của quán A.
      await b.page.waitForTimeout(1_000);
      await expect(b.page.getByTestId("order-live")).toHaveAttribute("data-events", "0");
      await expect(liveCard(b.page, orderId)).toHaveCount(0);
      await expect(b.page.locator("body")).not.toContainText(code);
      await expectNotReloaded(b.page);
    } finally {
      await a.ctx.close();
      await b.ctx.close();
    }
  });

  test("hai trang của cùng quán: đổi trạng thái ở trang này thì trang kia cập nhật không cần tải lại", async ({
    browser,
  }) => {
    const one = await sellerPage(browser, sellerA);
    const two = await sellerPage(browser, sellerA);
    const other = await sellerPage(browser, sellerB);
    try {
      const code = await customerOrders(browser, sellerA, "Khách đổi trạng thái");
      const orderId = await orderIdByCode(code);
      await openLiveOrders(one.page);
      await openLiveOrders(two.page);
      await openLiveOrders(other.page);
      const cardOne = liveCard(one.page, orderId);
      const cardTwo = liveCard(two.page, orderId);
      await expect(cardOne).toHaveAttribute("data-status", "NEW");
      await expect(cardTwo).toHaveAttribute("data-status", "NEW");

      await cardOne.getByTestId("order-advance").click();
      await expect(cardOne).toHaveAttribute("data-status", "COOKING", { timeout: 5_000 });
      await expect(cardTwo).toHaveAttribute("data-status", "COOKING", { timeout: 5_000 });
      await expect(cardTwo.getByTestId("order-advance")).toHaveText("Làm xong");

      // Ngược lại: trang hai bấm tiếp, trang một thấy ngay.
      await cardTwo.getByTestId("order-advance").click();
      await expect(cardOne).toHaveAttribute("data-status", "READY", { timeout: 5_000 });
      await expectNotReloaded(one.page);
      await expectNotReloaded(two.page);

      // Quán khác không nhận sự kiện đổi trạng thái.
      await other.page.waitForTimeout(500);
      await expect(other.page.getByTestId("order-live")).toHaveAttribute("data-events", "0");
      await expectNotReloaded(other.page);
    } finally {
      await one.ctx.close();
      await two.ctx.close();
      await other.ctx.close();
    }
  });

  test("bấm nút trạng thái không xóa chấm Mới của lần gộp đơn đến sau lúc tải trang", async ({
    browser,
  }) => {
    const a = await sellerPage(browser, sellerA);
    try {
      const phone = newPhone();
      const code = await customerOrders(browser, sellerA, "Khách gộp", phone);
      const orderId = await orderIdByCode(code);
      await openLiveOrders(a.page);
      const card = liveCard(a.page, orderId);
      await expect(card.getByTestId("order-new-badge")).toBeVisible();

      // Trang đã tải; khách gộp thêm vào đơn nhưng trang chưa nhận được (chặn SSE
      // và chặn tải lại để mô phỏng bấm nút trước khi danh sách cập nhật).
      await a.page.route("**/api/quan/events", (route) => route.abort("connectionreset"));
      await a.page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await expect(a.page.getByTestId("order-live")).toHaveAttribute("data-state", "reconnecting", {
        timeout: 10_000,
      });
      const mergedCode = await customerOrders(browser, sellerA, "Khách gộp", phone);
      expect(mergedCode).toBe(code);
      const unreadBefore = await prisma!.notification.findMany({
        where: { orderId, isRead: false },
        select: { id: true, type: true },
      });
      expect(unreadBefore.map((n) => n.type).sort()).toEqual(["ORDER_MERGED", "ORDER_NEW"]);

      await card.getByTestId("order-advance").click();
      await expect(card).toHaveAttribute("data-status", "COOKING", { timeout: 5_000 });
      // Thông báo gộp đến sau lúc tải trang vẫn chưa đọc, nên đơn vẫn hiện Mới.
      const unreadAfter = await prisma!.notification.findMany({
        where: { orderId, isRead: false },
        select: { type: true },
      });
      expect(unreadAfter.map((n) => n.type)).toEqual(["ORDER_MERGED"]);
      await expect(card.getByTestId("order-new-badge")).toBeVisible({ timeout: 5_000 });
      await expectNotReloaded(a.page);
    } finally {
      await a.ctx.close();
    }
  });

  test("ngắt rồi nối lại SSE: đơn đặt trong lúc ngắt vẫn hiện", async ({ browser }) => {
    const a = await sellerPage(browser, sellerA);
    try {
      await openLiveOrders(a.page);
      const live = a.page.getByTestId("order-live");

      // Mất mạng: chặn mạng thật (các lần nối lại đều hỏng) và báo cho trang như
      // trình duyệt điện thoại (Playwright không tự phát sự kiện offline/online).
      await a.ctx.setOffline(true);
      await a.page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await expect(live).toHaveAttribute("data-state", "reconnecting", { timeout: 10_000 });

      const code = await customerOrders(browser, sellerA, "Khách lúc ngắt");
      const orderId = await orderIdByCode(code);
      await a.page.waitForTimeout(500);
      await expect(liveCard(a.page, orderId)).toHaveCount(0);

      await a.ctx.setOffline(false);
      await a.page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(live).toHaveAttribute("data-state", "connected", { timeout: 15_000 });
      await expect(liveCard(a.page, orderId)).toBeVisible({ timeout: 5_000 });
      await expect(liveCard(a.page, orderId).getByTestId("order-new-badge")).toBeVisible();
      await expectNotReloaded(a.page);
    } finally {
      await a.ctx.close();
    }
  });

  test("kết nối SSE bị lỗi thì tự thử lại và nối được khi server trả lời", async ({ browser }) => {
    const a = await sellerPage(browser, sellerA);
    try {
      let failed = 0;
      await a.page.route("**/api/quan/events", async (route) => {
        failed++;
        await route.abort("connectionreset");
      });
      await a.page.goto("/quan/don?bua=lunch");
      const live = a.page.getByTestId("order-live");
      await expect.poll(() => failed, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
      await expect(live).toHaveAttribute("data-state", "reconnecting");
      await a.page.unroute("**/api/quan/events");
      await expect(live).toHaveAttribute("data-state", "connected", { timeout: 15_000 });
    } finally {
      await a.ctx.close();
    }
  });

  test("chuông bị trình duyệt chặn: báo nhẹ, đơn mới vẫn hiện nhãn Mới", async ({ browser }) => {
    const a = await sellerPage(browser, sellerA);
    try {
      // Giả lập trình duyệt chặn âm thanh.
      await a.page.addInitScript(() => {
        class BlockedAudio {
          constructor() {
            throw new Error("NotAllowedError");
          }
        }
        Object.defineProperty(window, "AudioContext", { value: BlockedAudio, configurable: true });
        Object.defineProperty(window, "webkitAudioContext", { value: BlockedAudio, configurable: true });
      });
      await openLiveOrders(a.page);
      const bell = a.page.getByTestId("bell-enable");
      await expect(bell).toHaveText("Bật chuông");
      const box = await bell.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await bell.click();
      await expect(a.page.getByRole("status")).toContainText("chưa cho phát chuông");

      const code = await customerOrders(browser, sellerA, "Khách không chuông");
      const orderId = await orderIdByCode(code);
      await expect(liveCard(a.page, orderId).getByTestId("order-new-badge")).toBeVisible({
        timeout: 5_000,
      });
      await expectNotReloaded(a.page);
    } finally {
      await a.ctx.close();
    }
  });

  test("bật chuông được thì nút đổi thành Chuông đã bật", async ({ browser }) => {
    const a = await sellerPage(browser, sellerA);
    try {
      await openLiveOrders(a.page);
      await a.page.getByTestId("bell-enable").click();
      await expect(a.page.getByTestId("bell-on")).toHaveText("Chuông đã bật");
      await expect(a.page.getByTestId("bell-enable")).toHaveCount(0);
    } finally {
      await a.ctx.close();
    }
  });
});
