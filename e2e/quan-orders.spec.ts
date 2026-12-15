import { randomBytes, randomInt } from "node:crypto";
import { MealType, OrderStatus, PrismaClient, Role } from "@prisma/client";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { getMealWindows } from "../src/lib/admin/meal-windows";
import { hashPassword } from "../src/lib/auth/password";
import { placeOrder } from "../src/lib/order/place";
import { getVnDate, parseTimeToMinutes } from "../src/lib/time";
import { findOrCreatePriceTier } from "../src/lib/shared-price-tier";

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
let sellerC: Seller;
let retailOrderId = "";
let pointId = "";
let movedPointId = "";
let mergePhone = "";
let mergeOrderId = "";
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
    data: { slug: `e2e-qo-${label}-${tag}`, name: `Quán đơn ${label} ${tag}`, saleMode: "COMBO" },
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
  const today = getVnDate();
  const shopMeal = await db.shopMeal.create({
    data: {
      shopId: shop.id,
      serviceDate: new Date(`${today}T00:00:00.000Z`),
      mealType: MealType.LUNCH,
      openAt: new Date(`${today}T00:00:00+07:00`),
      closeAt: new Date(`${today}T23:59:59+07:00`),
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
    note?: string;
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
          {
            ordererName: opts.ordererName,
            itemName: opts.itemName,
            unitPriceVnd: 45000,
            quantity: 1,
            note: opts.note ?? null,
          },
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
      note: `Không hành, thêm ớt ${tag}`,
    });
    // Quán C: đơn ví dụ có suất và món lẻ (3 bún chả 45k + 2 trà đá 5k + 1 quẩy 5k).
    sellerC = await createSeller("c");
    retailOrderId = (
      await db.order.create({
        data: {
          code: code("L"),
          shopId: sellerC.shopId,
          shopMealId: sellerC.shopMealId,
          deliveryPointId: pointId,
          phoneNormalized: phone(),
          status: OrderStatus.NEW,
          totalVnd: 3 * 45000 + 2 * 5000 + 5000,
          items: {
            create: [
              { ordererName: "Hà", itemName: `Bún chả ${tag}`, unitPriceVnd: 45000, quantity: 3, createdAt: new Date(Date.now() - 3000) },
              { ordererName: "Hà", itemName: `Trà đá ${tag}`, unitPriceVnd: 5000, quantity: 2, kind: "RETAIL", note: "Ít đá", createdAt: new Date(Date.now() - 2000) },
              { ordererName: "Hà", itemName: `Quẩy ${tag}`, unitPriceVnd: 5000, quantity: 1, kind: "RETAIL", createdAt: new Date(Date.now() - 1000) },
            ],
          },
        },
      })
    ).id;
    ids.orderB = await createOrder(sellerB, {
      code: codes.orderB, status: OrderStatus.NEW, minutesAgo: 5,
      itemName: `Suất quán B ${tag}`, ordererName: "Khách B", unseen: true,
    });
  });

  test.afterAll(async () => {
    if (!prisma) return;
    const shopIds = [sellerA?.shopId, sellerB?.shopId, sellerC?.shopId].filter(Boolean) as string[];
    const usernames = [sellerA?.username, sellerB?.username, sellerC?.username].filter(Boolean) as string[];
    await prisma.notification.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.order.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.dish.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.shopMeal.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.account.deleteMany({ where: { shopId: { in: shopIds } } });
    await prisma.shop.deleteMany({ where: { id: { in: shopIds } } });
    await prisma.deliveryPoint.deleteMany({ where: { id: { in: [pointId, movedPointId] } } });
    await prisma.loginAttempt.deleteMany({ where: { identifier: { in: usernames } } });
    if (mergePhone) {
      await prisma.knownPhone.deleteMany({ where: { phoneNormalized: mergePhone } });
    }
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
    // Đơn một người đặt: tên hiện một lần ở đầu đơn, không lặp theo dòng.
    await expect(newCard.getByTestId("order-orderer")).toHaveText("Người đặt: Lan");
    await expect(newCard.getByTestId("order-item-orderer")).toHaveCount(0);
    // Ghi chú của suất hiện ngay dưới suất; đơn không ghi chú thì không có dòng ghi chú.
    await expect(newCard.getByTestId("order-item-note")).toBeVisible();
    await expect(newCard.getByTestId("order-item-note")).toHaveText(`Ghi chú: Không hành, thêm ớt ${tag}`);
    await expect(card(page, ids.cookingA).getByTestId("order-item-note")).toHaveCount(0);
    // Không hiện giá món lẻ / giá từng suất: chỉ có tổng đơn.
    await expect(newCard.getByTestId("order-items")).not.toContainText(/\d\s*đ/);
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

  test("đơn có món lẻ: quán thấy đủ 3 dòng, món lẻ '2 × Trà đá — 5.000 đ' kèm tổng dòng và ghi chú, 360px", async ({
    page,
  }) => {
    await login(page, sellerC.username);
    await openOrders(page);
    const c = card(page, retailOrderId);
    // 3 suất + 3 món lẻ: tóm tắt tách đơn vị, không gộp hết thành "suất".
    await expect(c.locator("summary")).toContainText("3 suất, 3 món");
    await c.locator("summary").click();
    const rows = c.getByTestId("order-item");
    await expect(rows).toHaveCount(3);
    // Dòng suất giữ cách hiện cũ, không có giá.
    await expect(rows.nth(0)).toContainText(`3 × Bún chả ${tag}`);
    await expect(rows.nth(0)).not.toContainText(/\d\s*đ/);
    await expect(rows.nth(1).getByTestId("order-item-retail")).toContainText(`2 × Trà đá ${tag} — 5.000 đ`);
    await expect(rows.nth(1).getByTestId("order-item-total")).toHaveText("10.000 đ");
    await expect(rows.nth(1).getByTestId("order-item-note")).toHaveText("Ghi chú: Ít đá");
    await expect(rows.nth(2).getByTestId("order-item-retail")).toContainText(`1 × Quẩy ${tag} — 5.000 đ`);
    await expect(rows.nth(2).getByTestId("order-item-total")).toHaveText("5.000 đ");
    await expect(c.getByTestId("order-items")).not.toContainText("đ/món");
    await expect(c.getByTestId("order-items")).not.toContainText("đ/suất");
    await expect(c).toContainText("Tổng: 150.000 đ");
    // 3 bún chả + 2 trà đá + 1 quẩy cùng tên "Hà": tên hiện đúng một lần ở đầu đơn.
    await expect(c.getByTestId("order-orderer")).toHaveText("Người đặt: Hà");
    await expect(c.getByTestId("order-item-orderer")).toHaveCount(0);
    await expect(c.getByTestId("order-items")).not.toContainText("Hà");
    // 360px: giá từng dòng và tổng cao đúng một dòng.
    for (let i = 1; i < 3; i++) await expectSingleLine(rows.nth(i).getByTestId("order-item-total"));
    await expectSingleLine(c.getByTestId("order-card-total"));
    // Tổng dòng nằm bên phải tên món.
    const nameBox = await rows.nth(1).getByTestId("order-item-retail").boundingBox();
    const totalBox = await rows.nth(1).getByTestId("order-item-total").boundingBox();
    expect((totalBox?.x ?? 0)).toBeGreaterThan((nameBox?.x ?? 0) + (nameBox?.width ?? 0) - 1);
    await expectNoHorizontalScroll(page);
    for (const el of [c.locator("summary"), c.getByTestId("order-advance"), c.getByTestId("order-phone")]) {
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

  test("mở đơn đã xem rồi khách đặt gộp cùng số: sau refresh hiện lại nhãn Mới và số đếm tab tăng", async ({
    page,
  }) => {
    mergePhone = phone();
    const dish = await prisma!.dish.create({
      data: { shopId: sellerA.shopId, name: `Bún chả gộp ${tag}`, priceVnd: 40000 },
    });
    const tier = await prisma!.shopPriceTier.create({
      data: {
        shopId: sellerA.shopId,
        priceVnd: 40000,
        priceTierId: (await findOrCreatePriceTier(prisma!, 40000)).id,
      },
    });
    mergeOrderId = await createOrder(sellerA, {
      code: code("M"),
      status: OrderStatus.NEW,
      minutesAgo: 4,
      itemName: `Cơm sườn đầu ${tag}`,
      ordererName: "Tùng",
      unseen: true,
      phone: mergePhone,
    });
    const refreshTriggerId = await createOrder(sellerA, {
      code: code("R"),
      status: OrderStatus.NEW,
      minutesAgo: 2,
      itemName: `Món làm mới ${tag}`,
      ordererName: "Hải",
      unseen: false,
    });

    await login(page, sellerA.username);
    await openOrders(page);

    const mergeCard = card(page, mergeOrderId);
    const count = page.getByTestId("unseen-orders-count");
    await expect(count).toHaveAttribute("data-count", "1");
    await expect(mergeCard.getByTestId("order-new-badge")).toBeVisible();

    // Quán mở đơn -> đánh dấu đã xem.
    await mergeCard.locator("summary").click();
    await expect(mergeCard.locator("details")).toHaveAttribute("open", "");
    await expect(mergeCard.getByTestId("order-new-badge")).toHaveCount(0);
    await expect(count).toHaveCount(0);

    // Khách đặt thêm cùng số điện thoại -> gộp vào đơn cũ và tạo thông báo mới chưa xem.
    const windows = await getMealWindows({ db: prisma! });
    const midMin = Math.floor(
      (parseTimeToMinutes(windows.lunch.start) + parseTimeToMinutes(windows.lunch.end)) / 2,
    );
    const hh = String(Math.floor(midMin / 60)).padStart(2, "0");
    const mm = String(midMin % 60).padStart(2, "0");
    const lunchNow = new Date(`${getVnDate()}T${hh}:${mm}:00+07:00`);

    const placed = await placeOrder(
      {
        shopId: sellerA.shopId,
        customerName: "Minh đặt thêm",
        phone: mergePhone,
        deliveryPointId: pointId,
        lines: [{ dishIds: [dish.id], priceTierId: tier.id, quantity: 1 }],
      },
      { db: prisma!, now: () => lunchNow },
    );
    expect(placed.ok).toBe(true);
    if (placed.ok) {
      expect(placed.merged).toBe(true);
      expect(placed.orderId).toBe(mergeOrderId);
    }

    // Kích hoạt router.refresh() không tải lại trang (thẻ mergeCard vẫn giữ nguyên state mount).
    await card(page, refreshTriggerId).getByTestId("order-advance").click();
    await expect(card(page, refreshTriggerId).getByTestId("order-status")).toHaveText("Đang làm");

    await expect(mergeCard.locator("details")).toHaveAttribute("open", "");
    await expect(mergeCard.getByTestId("order-new-badge")).toBeVisible();
    await expect(mergeCard.getByTestId("order-items")).toContainText(`Bún chả gộp ${tag}`);
    await expect(count).toHaveAttribute("data-count", "1");
  });

  test("lỗi mạng khi mở đơn hoặc bấm nút lớn: hiện cảnh báo tiếng Việt và hoàn lại nhãn Mới", async ({
    page,
  }) => {
    await login(page, sellerA.username);
    await openOrders(page);

    const mergeCard = card(page, mergeOrderId);
    await expect(mergeCard.getByTestId("order-new-badge")).toBeVisible();

    let aborted = 0;
    await page.route("**/quan/don**", async (route) => {
      if (route.request().method() === "POST" && route.request().headers()["next-action"]) {
        aborted++;
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    try {
      await mergeCard.locator("summary").click();
      await expect.poll(() => aborted).toBe(1);
      await expect(mergeCard.getByRole("alert")).toHaveText(
        "Chưa đổi được trạng thái. Vui lòng thử lại.",
      );
      await expect(mergeCard.getByTestId("order-new-badge")).toBeVisible();

      await mergeCard.getByTestId("order-advance").click();
      await expect.poll(() => aborted).toBe(2);
      await expect(mergeCard.getByRole("alert")).toHaveText(
        "Chưa đổi được trạng thái. Vui lòng thử lại.",
      );
      await expect(mergeCard.getByTestId("order-new-badge")).toBeVisible();
      await expect(mergeCard.getByTestId("order-status")).toHaveText("Đơn mới");
    } finally {
      await page.unroute("**/quan/don**");
    }
  });
});
