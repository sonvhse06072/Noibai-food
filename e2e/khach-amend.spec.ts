import { randomBytes, randomInt } from "node:crypto";
import { MealType, OrderStatus, PrismaClient, Role } from "@prisma/client";
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";
import { getVnDate, getVnDateTimeParts } from "../src/lib/time";

/**
 * Khách sửa/hủy đơn ở trang Tra cứu; quán đang mở tab Đơn thấy Đã sửa / Đã hủy
 * qua SSE mà không tải lại trang.
 *
 * Tra cứu, sửa và hủy dùng chung giới hạn theo IP (10 lần/phút, mọi request e2e
 * cùng một khóa), nên cả luồng chỉ tra cứu 2 lần và chạy trong project riêng,
 * sau các spec khác (playwright.config.ts).
 */

const PASSWORD = "mat-khau-thu-nghiem-1";
const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const tag = randomBytes(4).toString("hex");
const phone = `08${String(randomInt(0, 100_000_000)).padStart(8, "0")}`;

let shopId = "";
let username = "";
let pointA = "";
let pointB = "";
const pointBName = `Điểm B sửa ${tag}`;
const noteBefore = `Ít cơm ${tag}`;
const noteAfter = `Thêm ớt ${tag}`;
/** Đơn NEW, COOKING, READY của cùng một số, tạo theo thứ tự này. */
const orders: Record<"fresh" | "cooking" | "ready", { id: string; code: string }> = {
  fresh: { id: "", code: "" },
  cooking: { id: "", code: "" },
  ready: { id: "", code: "" },
};

function orderCode(prefix: string): string {
  return `${prefix}${tag}`.toUpperCase().slice(0, 8).padEnd(8, "Q");
}

async function createOrder(code: string, status: OrderStatus, shopMealId: string, createdAt: Date) {
  const order = await prisma!.order.create({
    data: {
      code,
      shopId,
      shopMealId,
      deliveryPointId: pointA,
      phoneNormalized: phone,
      status,
      totalVnd: 2 * 35000 + 40000,
      createdAt,
      items: {
        create: [
          {
            ordererName: "Lan",
            itemName: `Cơm gà ${tag}`,
            unitPriceVnd: 35000,
            quantity: 2,
            note: noteBefore,
            createdAt,
          },
          {
            ordererName: "Minh",
            itemName: `Bún chả ${tag}`,
            unitPriceVnd: 40000,
            quantity: 1,
            createdAt: new Date(createdAt.getTime() + 1),
          },
        ],
      },
    },
    select: { id: true, code: true },
  });
  return order;
}

async function login(page: Page) {
  await page.goto("/dang-nhap");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu").fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page).toHaveURL(/\/quan\/mon$/);
}

async function sellerOrdersPage(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 } });
  const page = await ctx.newPage();
  await login(page);
  await page.goto("/quan/don?bua=lunch");
  await expect(page.getByTestId("order-live")).toHaveAttribute("data-state", "connected");
  await page.evaluate(() => {
    (window as unknown as { __noReload?: boolean }).__noReload = true;
  });
  return { ctx, page };
}

async function expectNotReloaded(page: Page) {
  const flag = await page.evaluate(
    () => (window as unknown as { __noReload?: boolean }).__noReload === true,
  );
  expect(flag).toBe(true);
}

async function unseenCount(page: Page): Promise<number> {
  const el = page.getByTestId("unseen-orders-count");
  if ((await el.count()) === 0) return 0;
  return Number(await el.getAttribute("data-count"));
}

function sellerCard(page: Page, orderId: string): Locator {
  return page.locator(`li[data-testid="order-card"][data-order-id="${orderId}"]`);
}

function lookupCard(page: Page, code: string): Locator {
  return page.locator(`li[data-testid="lookup-order"][data-code="${code}"]`);
}

async function expectTapTarget(el: Locator) {
  const box = await el.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
}

async function expectNoHorizontalScroll(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(sw).toBeLessThanOrEqual(cw);
}

test.describe("khách sửa/hủy đơn, quán thấy ngay (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    const { hour, minute } = getVnDateTimeParts(new Date());
    test.skip(hour * 60 + minute >= 23 * 60 + 50, "quá sát nửa đêm giờ VN");
    const db = prisma!;
    pointA = (await db.deliveryPoint.create({ data: { name: `Điểm A sửa ${tag}`, sortOrder: 9400 } })).id;
    pointB = (await db.deliveryPoint.create({ data: { name: pointBName, sortOrder: 9401 } })).id;
    shopId = (await db.shop.create({ data: { slug: `e2e-amend-${tag}`, name: `Quán sửa đơn ${tag}` } })).id;
    username = `e2e-amend-${tag}`;
    await db.account.create({
      data: {
        username,
        displayName: "Người bán sửa đơn",
        passwordHash: await hashPassword(PASSWORD, 4),
        role: Role.SELLER,
        shopId,
      },
    });
    const now = Date.now();
    const shopMealId = (
      await db.shopMeal.create({
        data: {
          shopId,
          serviceDate: new Date(`${getVnDate()}T00:00:00.000Z`),
          mealType: MealType.LUNCH,
          openAt: new Date(now - 60_000),
          closeAt: new Date(now + 2 * 60 * 60_000),
          isOpen: true,
        },
      })
    ).id;
    orders.fresh = await createOrder(orderCode("N"), OrderStatus.NEW, shopMealId, new Date(now - 30_000));
    orders.cooking = await createOrder(orderCode("C"), OrderStatus.COOKING, shopMealId, new Date(now - 20_000));
    orders.ready = await createOrder(orderCode("R"), OrderStatus.READY, shopMealId, new Date(now - 10_000));
  });

  test.afterAll(async () => {
    if (!prisma) return;
    if (shopId) {
      await prisma.notification.deleteMany({ where: { shopId } });
      await prisma.order.deleteMany({ where: { shopId } });
      await prisma.shopMeal.deleteMany({ where: { shopId } });
    }
    if (username) {
      await prisma.session.deleteMany({ where: { account: { username } } });
      await prisma.account.deleteMany({ where: { username } });
      await prisma.loginAttempt.deleteMany({ where: { identifier: username } });
    }
    if (shopId) await prisma.shop.deleteMany({ where: { id: shopId } });
    await prisma.deliveryPoint.deleteMany({ where: { id: { in: [pointA, pointB].filter(Boolean) } } });
    await prisma.$disconnect();
  });

  test("sửa ở Đơn mới/Đang làm đúng tổng tiền, hủy thì quán thấy Đã hủy ở cuối, từ Chuẩn bị ship không còn nút", async ({
    page,
    browser,
  }) => {
    const seller = await sellerOrdersPage(browser);
    try {
      const sp = seller.page;
      const countBefore = await unseenCount(sp);

      // Khách tra cứu (lượt 1).
      await page.goto("/tra-cuu");
      await page.waitForLoadState("networkidle");
      await page.getByLabel("Số điện thoại").fill(phone);
      await page.getByRole("button", { name: "Tra cứu" }).click();
      await expect(page.getByTestId("lookup-order")).toHaveCount(3);

      const fresh = lookupCard(page, orders.fresh.code);
      const cooking = lookupCard(page, orders.cooking.code);
      const ready = lookupCard(page, orders.ready.code);
      await expect(fresh.getByTestId("lookup-status")).toHaveText("Đơn mới");
      await expect(cooking.getByTestId("lookup-status")).toHaveText("Đang làm");
      await expect(ready.getByTestId("lookup-status")).toHaveText("Chuẩn bị ship");
      for (const card of [fresh, cooking]) {
        await expect(card.getByRole("button", { name: "Sửa đơn" })).toBeVisible();
        await expect(card.getByRole("button", { name: "Hủy đơn" })).toBeVisible();
        await expectTapTarget(card.getByRole("button", { name: "Sửa đơn" }));
        await expectTapTarget(card.getByRole("button", { name: "Hủy đơn" }));
      }
      await expect(ready.getByRole("button", { name: "Sửa đơn" })).toHaveCount(0);
      await expect(ready.getByRole("button", { name: "Hủy đơn" })).toHaveCount(0);
      // Ghi chú từng suất hiện ở tra cứu; không hiện giá món lẻ / giá suất (chỉ tổng).
      await expect(fresh.getByTestId("lookup-item-note")).toHaveText(`Ghi chú: ${noteBefore}`);
      await expect(fresh).not.toContainText("35.000");
      await expect(fresh).not.toContainText("40.000");
      // Quán cũng thấy ghi chú trong tab Đơn.
      await expect(sellerCard(sp, orders.fresh.id).getByTestId("order-item-note")).toHaveText(
        `Ghi chú: ${noteBefore}`,
      );

      /* --- Đơn mới: giảm Cơm gà 2 → 1 và đổi điểm giao. --- */
      await fresh.getByRole("button", { name: "Sửa đơn" }).click();
      const form1 = fresh.getByTestId("order-edit-form");
      await expect(form1).toBeVisible();
      const minus = form1.getByRole("button", { name: `Giảm Cơm gà ${tag}` });
      await expectTapTarget(minus);
      await expectTapTarget(form1.getByRole("button", { name: `Tăng Cơm gà ${tag}` }));
      await minus.click();
      // Ô ghi chú điền sẵn ghi chú cũ; giá trong form là giá suất đã chụp lúc đặt.
      await expect(form1.getByLabel("Ghi chú").first()).toHaveValue(noteBefore);
      await expect(form1.getByTestId("edit-line").first()).toContainText("35.000 đ/suất");
      await form1.getByLabel("Điểm giao").selectOption(pointB);
      await expect(form1.getByTestId("edit-total")).toContainText("75.000");
      for (const el of [
        form1.getByLabel("Điểm giao"),
        form1.getByRole("button", { name: "Lưu thay đổi" }),
        form1.getByRole("button", { name: "Thôi" }),
        form1.getByRole("button", { name: "Bỏ suất" }).first(),
        form1.getByLabel("Tên người đặt").first(),
        form1.getByLabel("Ghi chú").first(),
      ]) {
        await expectTapTarget(el);
      }
      await expectNoHorizontalScroll(page);
      await form1.getByRole("button", { name: "Lưu thay đổi" }).click();
      await expect(page.getByTestId("order-change-notice")).toContainText(orders.fresh.code);
      await expect(fresh.getByTestId("lookup-total")).toContainText("75.000");
      await expect(fresh).toContainText(pointBName);
      await expect(fresh.getByTestId("lookup-status")).toHaveText("Đơn mới");

      // Quán thấy Đã sửa + phần thay đổi trong ≤5 giây, số đếm tăng, không tải lại trang.
      const card1 = sellerCard(sp, orders.fresh.id);
      await expect(card1.getByTestId("order-amended")).toHaveText("Đã sửa", { timeout: 5_000 });
      const summary1 = card1.getByTestId("order-change-summary");
      await expect(summary1).toContainText("2 → 1 suất");
      await expect(summary1).toContainText(`Đổi điểm giao: Điểm A sửa ${tag} → ${pointBName}`);
      await expect(summary1).toContainText("110.000 đ → 75.000 đ");
      await expect(card1).toContainText(pointBName);
      await expect(card1.getByTestId("order-new-badge")).toBeVisible();
      await expect.poll(() => unseenCount(sp), { timeout: 5_000 }).toBe(countBefore + 1);
      await expectNotReloaded(sp);
      const saved1 = await prisma!.order.findUnique({ where: { id: orders.fresh.id } });
      expect(saved1?.totalVnd).toBe(75000);
      expect(saved1?.deliveryPointId).toBe(pointB);

      /* --- Đang làm: bỏ Bún chả, đổi tên, đổi điểm giao. --- */
      await cooking.getByRole("button", { name: "Sửa đơn" }).click();
      const form2 = cooking.getByTestId("order-edit-form");
      const lines = form2.getByTestId("edit-line");
      await lines.nth(1).getByRole("button", { name: "Bỏ suất" }).click();
      await expect(lines.nth(1)).toHaveAttribute("data-removed", "true");
      await lines.nth(0).getByLabel("Tên người đặt").fill("Lan Anh");
      await lines.nth(0).getByLabel("Ghi chú").fill(noteAfter);
      await form2.getByLabel("Điểm giao").selectOption(pointB);
      await expect(form2.getByTestId("edit-total")).toContainText("70.000");
      await form2.getByRole("button", { name: "Lưu thay đổi" }).click();
      await expect(cooking.getByTestId("lookup-total")).toContainText("70.000");
      await expect(cooking).toContainText("Lan Anh");
      await expect(cooking).not.toContainText(`Bún chả ${tag}`);
      await expect(cooking.getByTestId("lookup-item-note")).toHaveText(`Ghi chú: ${noteAfter}`);
      await expect(cooking.getByTestId("lookup-status")).toHaveText("Đang làm");

      const card2 = sellerCard(sp, orders.cooking.id);
      await expect(card2.getByTestId("order-amended")).toHaveText("Đã sửa", { timeout: 5_000 });
      await expect(card2.getByTestId("order-change-summary")).toContainText(`Bỏ 1 Bún chả ${tag} (Minh)`);
      await expect(card2.getByTestId("order-change-summary")).toContainText("Lan → Lan Anh");
      await expect(card2.getByTestId("order-change-summary")).toContainText(`"${noteBefore}" → "${noteAfter}"`);
      await expect(card2.getByTestId("order-item-note")).toHaveText(`Ghi chú: ${noteAfter}`);
      await expect.poll(() => unseenCount(sp), { timeout: 5_000 }).toBe(countBefore + 2);
      await expectNotReloaded(sp);
      const saved2 = await prisma!.order.findUnique({
        where: { id: orders.cooking.id },
        include: { items: true },
      });
      expect(saved2?.totalVnd).toBe(70000);
      expect(saved2?.items.find((i) => i.itemName === `Cơm gà ${tag}`)?.note).toBe(noteAfter);

      /* --- Khách hủy đơn mới: quán thấy Đã hủy ≤5 giây và đơn xuống cuối. --- */
      await expect(sp.getByTestId("order-card").first()).toHaveAttribute("data-order-id", orders.fresh.id);
      await fresh.getByRole("button", { name: "Hủy đơn" }).click();
      const confirm = fresh.getByTestId("order-cancel-confirm");
      await expectTapTarget(confirm.getByRole("button", { name: "Xác nhận hủy" }));
      await expectTapTarget(confirm.getByRole("button", { name: "Không hủy" }));
      await confirm.getByRole("button", { name: "Xác nhận hủy" }).click();
      await expect(fresh.getByTestId("lookup-status")).toHaveText("Đã hủy");
      await expect(fresh.getByRole("button", { name: "Sửa đơn" })).toHaveCount(0);
      await expect(fresh.getByRole("button", { name: "Hủy đơn" })).toHaveCount(0);

      await expect(card1.getByTestId("order-status")).toHaveText("Đã hủy", { timeout: 5_000 });
      await expect(card1.getByTestId("order-change-summary")).toContainText("Khách hủy đơn.");
      await expect(card1.getByTestId("order-amended")).toHaveCount(0);
      await expect(sp.getByTestId("order-card").last()).toHaveAttribute("data-order-id", orders.fresh.id);
      await expectNotReloaded(sp);

      /* --- Quán bấm Làm xong: đơn sang Chuẩn bị ship, khách không sửa/hủy được nữa. --- */
      await card2.getByTestId("order-advance").click();
      await expect(card2.getByTestId("order-status")).toHaveText("Chuẩn bị ship");
      // Trang khách còn cũ: bấm Hủy thì nhận lỗi tiếng Việt.
      await cooking.getByRole("button", { name: "Hủy đơn" }).click();
      await cooking.getByRole("button", { name: "Xác nhận hủy" }).click();
      await expect(cooking.getByTestId("order-change-error")).toHaveText("Quán đã làm xong, không hủy được.");
      // Tra cứu lại (lượt 2): hai nút biến mất.
      await page.getByRole("button", { name: "Tra cứu" }).click();
      await expect(cooking.getByTestId("lookup-status")).toHaveText("Chuẩn bị ship");
      await expect(cooking.getByRole("button", { name: "Sửa đơn" })).toHaveCount(0);
      await expect(cooking.getByRole("button", { name: "Hủy đơn" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Sửa đơn" })).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoHorizontalScroll(sp);
    } finally {
      await seller.ctx.close();
    }
  });
});
