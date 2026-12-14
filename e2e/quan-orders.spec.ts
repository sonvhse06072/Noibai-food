import { randomBytes, randomInt } from "node:crypto";
import { MealType, OrderStatus, PrismaClient, Role } from "@prisma/client";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";
import { getVnDate } from "../src/lib/time";

const PASSWORD = "mat-khau-thu-nghiem-1";

test.describe("chặn tab Đơn khi chưa đăng nhập", () => {
  test("/quan/don chuyển về /dang-nhap", async ({ page }) => {
    await page.goto("/quan/don?bua=lunch");
    await expect(page).toHaveURL(/\/dang-nhap$/);
  });
});

/* ---------- Cần database ---------- */

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const tag = randomBytes(4).toString("hex");

interface Seller {
  shopId: string;
  accountId: string;
  username: string;
  shopMealId: string;
}

let sellerA: Seller;
let sellerB: Seller;
let pointId = "";
let movedPointId = "";
const ids = { newA: "", cookingA: "", shippedA: "", cancelledA: "", orderB: "" };
const codes = { newA: "", cookingA: "", shippedA: "", cancelledA: "", orderB: "" };

function code(prefix: string): string {
  return `${prefix}${tag}`.toUpperCase().slice(0, 8).padEnd(8, "Q");
}

function phone(): string {
  return `07${String(randomInt(0, 100_000_000)).padStart(8, "0")}`;
}

async function createSeller(label: string): Promise<Seller> {
  const db = prisma!;
  const username = `e2e-qo-${label}-${tag}`;
  const shop = await db.shop.create({
    data: { slug: `e2e-qo-${label}-${tag}`, name: `Quán đơn ${label} ${tag}` },
  });
  const account = await db.account.create({
    data: {
      username,
      displayName: `Người bán ${label}`,
      passwordHash: await hashPassword(PASSWORD, 4),
      role: Role.SELLER,
      shopId: shop.id,
    },
  });
  const now = Date.now();
  const shopMeal = await db.shopMeal.create({
    data: {
      shopId: shop.id,
      serviceDate: new Date(`${getVnDate()}T00:00:00.000Z`),
      mealType: MealType.LUNCH,
      openAt: new Date(now - 60_000),
      closeAt: new Date(now + 3_600_000),
    },
  });
  return { shopId: shop.id, accountId: account.id, username, shopMealId: shopMeal.id };
}

async function createOrder(
  seller: Seller,
  opts: {
    code: string;
    status: OrderStatus;
    minutesAgo: number;
    itemName: string;
    ordererName: string;
    unseen?: boolean;
    deliveryChanged?: boolean;
    phone?: string;
  },
): Promise<string> {
  const db = prisma!;
  const order = await db.order.create({
    data: {
      code: opts.code,
      shopId: seller.shopId,
      shopMealId: seller.shopMealId,
      deliveryPointId: opts.deliveryChanged ? movedPointId : pointId,
      deliveryChanged: opts.deliveryChanged ?? false,
      phoneNormalized: opts.phone ?? phone(),
      status: opts.status,
      totalVnd: 45000,
      createdAt: new Date(Date.now() - opts.minutesAgo * 60_000),
      items: {
        create: [
          { ordererName: opts.ordererName, itemName: opts.itemName, unitPriceVnd: 45000, quantity: 1 },
        ],
      },
    },
  });
  if (opts.unseen) {
    await db.notification.create({
      data: {
        shopId: seller.shopId,
        orderId: order.id,
        type: "ORDER_NEW",
        title: `Đơn mới ${opts.code}`,
        body: `${opts.ordererName} đặt 1 suất.`,
      },
    });
  }
  return order.id;
}

async function login(page: Page, username: string) {
  await page.goto("/dang-nhap");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu").fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page).toHaveURL(/\/quan\/mon$/);
}

async function openOrders(page: Page) {
  await page.goto("/quan/don?bua=lunch");
  await page.waitForLoadState("networkidle");
}

function card(page: Page, orderId: string): Locator {
  return page.locator(`li[data-testid="order-card"][data-order-id="${orderId}"]`);
}

async function expectNoHorizontalScroll(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(sw).toBeLessThanOrEqual(cw);
}

test.describe("tab Đơn của quán (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    const db = prisma!;
    pointId = (await db.deliveryPoint.create({ data: { name: `Điểm đơn ${tag}`, sortOrder: 9200 } })).id;
    movedPointId = (
      await db.deliveryPoint.create({ data: { name: `Điểm mới ${tag}`, sortOrder: 9201 } })
    ).id;
    sellerA = await createSeller("a");
    sellerB = await createSeller("b");
    codes.shippedA = code("S");
    codes.cancelledA = code("C");
    codes.cookingA = code("K");
    codes.newA = code("N");
    codes.orderB = code("B");
    // Đơn Ship/Đã hủy tạo sớm nhất: vẫn phải nằm dưới đơn đang xử lý.
    ids.shippedA = await createOrder(sellerA, {
      code: codes.shippedA, status: OrderStatus.SHIPPED, minutesAgo: 50,
      itemName: `Suất đã ship ${tag}`, ordererName: "Ship",
    });
    ids.cancelledA = await createOrder(sellerA, {
      code: codes.cancelledA, status: OrderStatus.CANCELLED, minutesAgo: 40,
      itemName: `Suất đã hủy ${tag}`, ordererName: "Hủy",
    });
    ids.cookingA = await createOrder(sellerA, {
      code: codes.cookingA, status: OrderStatus.COOKING, minutesAgo: 20,
      itemName: `Suất đang làm ${tag}`, ordererName: "Bình", unseen: true, deliveryChanged: true,
    });
    ids.newA = await createOrder(sellerA, {
      code: codes.newA, status: OrderStatus.NEW, minutesAgo: 10,
      itemName: `Cơm gà ${tag}`, ordererName: "Lan", unseen: true, phone: "0912345678",
    });
    ids.orderB = await createOrder(sellerB, {
      code: codes.orderB, status: OrderStatus.NEW, minutesAgo: 5,
      itemName: `Suất quán B ${tag}`, ordererName: "Khách B", unseen: true,
    });
  });

  test.afterAll(async () => {
    if (!prisma) return;
    const shopIds = [sellerA?.shopId, sellerB?.shopId].filter(Boolean) as string[];
    const usernames = [sellerA?.username, sellerB?.username].filter(Boolean) as string[];
    await prisma.notification.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.order.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.shopMeal.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.account.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.shop.deleteMany({ where: { id: { in: shopIds } } });
    await prisma.deliveryPoint.deleteMany({ where: { id: { in: [pointId, movedPointId] } } });
    await prisma.loginAttempt.deleteMany({ where: { identifier: { in: usernames } } });
    await prisma.$disconnect();
  });

  test("danh sách: Ship/Đã hủy dưới cùng, số điện thoại là tel:, không thấy đơn quán khác, 360px", async ({
    page,
  }) => {
    await login(page, sellerA.username);
    await openOrders(page);

    const cards = page.getByTestId("order-card");
    await expect(cards).toHaveCount(4);
    const order = await cards.evaluateAll((els) => els.map((el) => el.getAttribute("data-order-id")));
    expect(order).toEqual([ids.cookingA, ids.newA, ids.shippedA, ids.cancelledA]);

    // Quán A không thấy đơn quán B.
    await expect(page.locator("body")).not.toContainText(codes.orderB);
    await expect(page.locator("body")).not.toContainText(`Suất quán B ${tag}`);
    await expect(page.locator(`[data-order-id="${ids.orderB}"]`)).toHaveCount(0);

    // Nhãn trạng thái, Mới và Đổi điểm giao.
    await expect(card(page, ids.newA).getByTestId("order-status")).toHaveText("Đơn mới");
    await expect(card(page, ids.newA).getByTestId("order-new-badge")).toBeVisible();
    await expect(card(page, ids.cookingA).getByTestId("order-delivery-changed")).toHaveText("Đổi điểm giao");
    await expect(card(page, ids.newA).getByTestId("order-delivery-changed")).toHaveCount(0);
    await expect(card(page, ids.shippedA).getByTestId("order-status")).toHaveText("Ship");
    await expect(card(page, ids.cancelledA).getByTestId("order-status")).toHaveText("Đã hủy");
    await expect(card(page, ids.shippedA).getByTestId("order-advance")).toHaveCount(0);
    await expect(card(page, ids.cancelledA).getByTestId("order-advance")).toHaveCount(0);

    // Mở đơn: món, người đặt, số điện thoại dạng tel:.
    const newCard = card(page, ids.newA);
    await newCard.locator("summary").click();
    await expect(newCard.getByTestId("order-items")).toContainText(`Cơm gà ${tag}`);
    await expect(newCard.getByTestId("order-items")).toContainText("Lan");
    const tel = newCard.getByTestId("order-phone");
    await expect(tel).toBeVisible();
    await expect(tel).toHaveAttribute("href", "tel:0912345678");

    // 360px: không cuộn ngang, mục bấm ≥44px.
    expect(page.viewportSize()?.width).toBe(360);
    await expectNoHorizontalScroll(page);
    const targets = [
      newCard.getByTestId("order-advance"),
      card(page, ids.cookingA).getByTestId("order-advance"),
      tel,
      newCard.locator("summary"),
      page.getByRole("link", { name: "Bữa trưa" }),
      page.getByRole("link", { name: "Bữa tối" }),
    ];
    for (const el of targets) {
      const box = await el.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });

  test("quán B chỉ thấy đơn của mình", async ({ page }) => {
    await login(page, sellerB.username);
    await openOrders(page);
    const cards = page.getByTestId("order-card");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toHaveAttribute("data-order-id", ids.orderB);
    await expect(page.locator("body")).not.toContainText(codes.newA);
  });

  test("số đếm chưa xem trên tab giảm sau khi mở đơn và sau khi bấm nút", async ({ page }) => {
    // Bài trước đã mở đơn N (đánh dấu đã xem); đặt lại cho bài này.
    await prisma!.notification.updateMany({
      where: { shopId: sellerA.shopId },
      data: { isRead: false, readAt: null },
    });
    await login(page, sellerA.username);
    const count = page.getByTestId("unseen-orders-count");
    await expect(count).toHaveAttribute("data-count", "2");
    await expect(count).toContainText("2");

    await openOrders(page);
    await expect(count).toHaveAttribute("data-count", "2");

    await card(page, ids.newA).locator("summary").click();
    await expect(count).toHaveAttribute("data-count", "1");
    await expect(card(page, ids.newA).getByTestId("order-new-badge")).toHaveCount(0);

    // Bấm nút lớn cũng tính là đã xem.
    await card(page, ids.cookingA).getByTestId("order-advance").click();
    await expect(count).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId("unseen-orders-count")).toHaveCount(0);
    const unread = await prisma!.notification.count({
      where: { shopId: sellerA.shopId, isRead: false },
    });
    expect(unread).toBe(0);
    // Thông báo của quán B không bị đụng tới.
    const unreadB = await prisma!.notification.count({
      where: { shopId: sellerB.shopId, isRead: false },
    });
    expect(unreadB).toBe(1);
  });

  test("bấm nút lớn lần lượt: trạng thái và nhãn nút đúng bảng; Ship thì hết nút và xuống cuối", async ({
    page,
  }) => {
    await login(page, sellerA.username);
    await openOrders(page);
    const c = card(page, ids.newA);
    const status = c.getByTestId("order-status");
    const button = c.getByTestId("order-advance");

    await expect(status).toHaveText("Đơn mới");
    await expect(button).toHaveText("Nhận làm");

    await button.click();
    await expect(status).toHaveText("Đang làm");
    await expect(button).toHaveText("Làm xong");

    await button.click();
    await expect(status).toHaveText("Chuẩn bị ship");
    await expect(button).toHaveText("Giao ship");

    await button.click();
    await expect(status).toHaveText("Ship");
    await expect(button).toHaveCount(0);

    const row = await prisma!.order.findUnique({ where: { id: ids.newA }, select: { status: true } });
    expect(row?.status).toBe(OrderStatus.SHIPPED);

    // Đơn K (đã sang Chuẩn bị ship ở bài trước) vẫn đang xử lý: nằm trên mọi đơn Ship/Đã hủy.
    const order = await page
      .getByTestId("order-card")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-order-id")));
    expect(order[0]).toBe(ids.cookingA);
    expect(order.slice(1).sort()).toEqual([ids.newA, ids.shippedA, ids.cancelledA].sort());
    await expectNoHorizontalScroll(page);
  });

  test("trạng thái lệch (đổi ở nơi khác) thì báo lỗi tiếng Việt và hiện trạng thái mới", async ({ page }) => {
    await login(page, sellerA.username);
    await openOrders(page);
    const c = card(page, ids.cookingA);
    await expect(c.getByTestId("order-advance")).toHaveText("Giao ship");
    await prisma!.order.update({ where: { id: ids.cookingA }, data: { status: OrderStatus.SHIPPED } });
    await c.getByTestId("order-advance").click();
    await expect(c.getByRole("alert")).toContainText("Đơn đã được đổi trạng thái ở nơi khác");
    await expect(c.getByTestId("order-status")).toHaveText("Ship");
    await expect(c.getByTestId("order-advance")).toHaveCount(0);
  });
});
