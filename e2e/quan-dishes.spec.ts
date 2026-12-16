import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { MealType, PrismaClient, Role, type SaleMode } from "@prisma/client";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import sharp from "sharp";
import { hashPassword } from "../src/lib/auth/password";
import { findOrCreatePriceTier } from "../src/lib/shared-price-tier";
import { getUploadDir, UPLOAD_NAME_PATTERN } from "../src/lib/upload";

const PASSWORD = "mat-khau-thu-nghiem-1";

/* ---------- Không cần database ---------- */

test.describe("chặn route món khi chưa đăng nhập", () => {
  test("các route /quan/mon/* chuyển về /dang-nhap", async ({ page }) => {
    for (const path of ["/quan/mon", "/quan/mon/them", "/quan/mon/khong-ton-tai/sua"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/dang-nhap$/);
    }
  });
});

/* ---------- Cần database (bỏ qua nếu không có DATABASE_URL) ---------- */

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;

interface Seller {
  shopId: string;
  accountId: string;
  username: string;
}

const tag = randomBytes(4).toString("hex");
let sellerA: Seller;
let sellerB: Seller;
let sellerCombo: Seller;
let dishB = "";
let orderedDishA = "";
let orderId = "";
let shopMealId = "";
let deliveryPointId = "";
const uploadedFiles = new Set<string>();

function recordUploadedImage(imageUrl: string | null) {
  if (!imageUrl || !imageUrl.startsWith("/uploads/")) return;
  const name = imageUrl.slice("/uploads/".length);
  if (UPLOAD_NAME_PATTERN.test(name)) uploadedFiles.add(name);
}

async function createSeller(label: string, saleMode: SaleMode = "ITEM"): Promise<Seller> {
  if (!prisma) throw new Error("no database");
  const username = `e2e-qd-${label}-${tag}`;
  const shop = await prisma.shop.create({
    data: { slug: `e2e-qd-${label}-${tag}`, name: `Quán ${label} ${tag}`, saleMode },
  });
  const account = await prisma.account.create({
    data: {
      username,
      displayName: `Người bán ${label}`,
      passwordHash: await hashPassword(PASSWORD, 4),
      role: Role.SELLER,
      shopId: shop.id,
    },
  });
  return { shopId: shop.id, accountId: account.id, username };
}

async function login(page: Page, username: string) {
  await page.goto("/dang-nhap");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu").fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page).toHaveURL(/\/quan\/mon$/);
}

function card(page: Page, dishId: string): Locator {
  return page.locator(`li[data-dish-id="${dishId}"]`);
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

/** Thứ tự id món trên màn Món của quán. */
async function sellerDishOrder(page: Page): Promise<string[]> {
  return page
    .getByRole("list", { name: "Danh sách món" })
    .locator(":scope > li[data-dish-id]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-dish-id") ?? ""));
}

/** Mở trang quán phía khách trong phiên riêng (không đăng nhập). */
async function openCustomerShop(browser: Browser, shopId: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(`/quan/${shopId}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  return page;
}

async function expectNoHorizontalScroll(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(sw).toBeLessThanOrEqual(cw);
}

test.describe("tab Món của quán (cần database)", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    if (!prisma) return;
    sellerA = await createSeller("a");
    sellerB = await createSeller("b");
    sellerCombo = await createSeller("c", "COMBO");
    dishB = (
      await prisma.dish.create({
        data: {
          shopId: sellerB.shopId,
          name: `Món riêng B ${tag}`,
          priceVnd: 55000,
          imageUrl: `/uploads/${"b".repeat(32)}.png`,
        },
      })
    ).id;
    orderedDishA = (
      await prisma.dish.create({
        data: { shopId: sellerA.shopId, name: `Món đã có đơn ${tag}`, priceVnd: 30000 },
      })
    ).id;

    // Đơn cũ dựng sẵn như dữ liệu seed: phải giữ nguyên sau khi ẩn món.
    deliveryPointId = (
      await prisma.deliveryPoint.create({ data: { name: `Điểm e2e-qd ${tag}` } })
    ).id;
    const now = new Date();
    shopMealId = (
      await prisma.shopMeal.create({
        data: {
          shopId: sellerA.shopId,
          serviceDate: new Date(Date.UTC(2026, 0, 1)),
          mealType: MealType.LUNCH,
          openAt: now,
          closeAt: now,
        },
      })
    ).id;
    orderId = (
      await prisma.order.create({
        data: {
          code: `E2EQD${tag}`,
          shopId: sellerA.shopId,
          shopMealId,
          deliveryPointId,
          phoneNormalized: "0912345678",
          totalVnd: 60000,
          items: {
            create: {
              dishId: orderedDishA,
              ordererName: "Khách cũ",
              itemName: `Món đã có đơn ${tag}`,
              unitPriceVnd: 30000,
              quantity: 2,
            },
          },
        },
      })
    ).id;
  });

  test.afterAll(async () => {
    if (!prisma) return;
    if (sellerA) {
      const dishesA = await prisma.dish.findMany({
        where: { shopId: sellerA.shopId, imageUrl: { not: null } },
        select: { imageUrl: true },
      });
      for (const d of dishesA) recordUploadedImage(d.imageUrl);
    }
    await prisma.order.deleteMany({ where: { id: orderId } });
    await prisma.shopMeal.deleteMany({ where: { id: shopMealId } });
    await prisma.deliveryPoint.deleteMany({ where: { id: deliveryPointId } });
    if (sellerCombo) await prisma.dish.deleteMany({ where: { shopId: sellerCombo.shopId } });
    for (const s of [sellerA, sellerB, sellerCombo]) {
      if (!s) continue;
      await prisma.account.deleteMany({ where: { id: s.accountId } });
      await prisma.shop.deleteMany({ where: { id: s.shopId } });
      await prisma.loginAttempt.deleteMany({ where: { identifier: s.username } });
    }
    const uploadDir = getUploadDir();
    for (const name of uploadedFiles) {
      await rm(path.join(uploadDir, name), { force: true });
    }
    await prisma.$disconnect();
  });

  test("quán ITEM: tạo món bắt buộc đơn giá → card hiện đơn giá, 360px, nút ≥44px", async ({
    page,
  }) => {
    await login(page, sellerA.username);
    await page.getByRole("link", { name: "Thêm món" }).click();
    await expect(page).toHaveURL(/\/quan\/mon\/them$/);
    await expectNoHorizontalScroll(page);
    // Form món có ô đơn giá (unitPrice), không còn ô giá cũ.
    await expect(page.getByLabel(/Đơn giá/)).toHaveCount(1);
    await expect(page.locator('input[name="price"]')).toHaveCount(0);

    // Quán ITEM: thiếu đơn giá hoặc đơn giá sai thì không lưu.
    const name = `Cơm gà ${tag}`;
    await page.getByLabel("Tên món").fill(name);
    await page.getByRole("button", { name: "Thêm món" }).click();
    await expect(page.getByText("Vui lòng nhập đơn giá món.")).toBeVisible();
    await expect(page).toHaveURL(/\/quan\/mon\/them$/);
    await page.getByLabel(/Đơn giá/).fill("1.500");
    await page.getByRole("button", { name: "Thêm món" }).click();
    await expect(
      page.getByText("Đơn giá từ 1.000 đ đến 1.000.000 đ và là bội số của 1.000 đ."),
    ).toBeVisible();
    expect(await prisma!.dish.count({ where: { shopId: sellerA.shopId, name } })).toBe(0);

    const png = await sharp({
      create: { width: 300, height: 200, channels: 3, background: { r: 220, g: 120, b: 40 } },
    })
      .png()
      .toBuffer();
    await page.getByLabel("Tên món").fill(name);
    await page.getByLabel(/Đơn giá/).fill("35.000");
    await page.getByLabel("Chú thích").fill("Kèm canh rau");
    await page.getByLabel("Ảnh món").setInputFiles({
      name: "com-ga.png",
      mimeType: "image/png",
      buffer: png,
    });
    await page.getByRole("button", { name: "Thêm món" }).click();
    await expect(page).toHaveURL(/\/quan\/mon$/);

    const created = await prisma!.dish.findFirstOrThrow({
      where: { shopId: sellerA.shopId, name },
    });
    expect(created.priceVnd).toBeNull();
    expect(created.unitPriceVnd).toBe(35000);
    expect(created.description).toBe("Kèm canh rau");
    expect(created.imageUrl).toMatch(/^\/uploads\/[a-f0-9]{32}\.png$/);
    recordUploadedImage(created.imageUrl);

    const c = card(page, created.id);
    await expect(c.getByRole("heading", { name })).toBeVisible();
    await expect(c.getByText("Kèm canh rau")).toBeVisible();
    await expect(c.getByTestId("dish-unit-price")).toHaveText(/^35[.,]000\s*đ$/);
    const img = c.getByRole("img", { name });
    await expect(img).toHaveAttribute("src", created.imageUrl!);
    await expect
      .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);

    expect(page.viewportSize()?.width).toBe(360);
    await expectNoHorizontalScroll(page);
    for (const el of [
      c.getByRole("button", { name: "Báo hết" }),
      c.getByRole("link", { name: "Sửa" }),
      c.getByRole("button", { name: "Ẩn với khách" }),
      page.getByRole("link", { name: "Thêm món" }),
    ]) {
      const box = await el.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    }
    // Card hàng ngang: ảnh 64px bên trái, 3 nút cùng một hàng, card thấp hơn nhiều so với ~400px.
    const imgBox = await img.boundingBox();
    expect(Math.round(imgBox?.width ?? 0)).toBe(64);
    expect(Math.round(imgBox?.height ?? 0)).toBe(64);
    const rowBoxes = await Promise.all(
      [
        c.getByRole("button", { name: "Báo hết" }),
        c.getByRole("link", { name: "Sửa" }),
        c.getByRole("button", { name: "Ẩn với khách" }),
      ].map((el) => el.boundingBox()),
    );
    for (const box of rowBoxes) {
      expect(box).not.toBeNull();
      expect(Math.abs(box!.y - rowBoxes[0]!.y)).toBeLessThanOrEqual(1);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    expect(rowBoxes[0]!.x).toBeLessThan(rowBoxes[1]!.x);
    expect(rowBoxes[1]!.x).toBeLessThan(rowBoxes[2]!.x);
    expect((await c.boundingBox())?.height ?? 999).toBeLessThanOrEqual(200);

    // Sửa món: ô đơn giá có sẵn giá hiện tại; đổi chú thích + đơn giá, giữ ảnh cũ.
    await c.getByRole("link", { name: "Sửa" }).click();
    await expect(page).toHaveURL(new RegExp(`/quan/mon/${created.id}/sua$`));
    await expect(page.getByLabel(/Đơn giá/)).toHaveValue("35000");
    await expect(page.locator('input[name="price"]')).toHaveCount(0);
    await page.getByLabel("Chú thích").fill("Kèm canh chua");
    await page.getByLabel(/Đơn giá/).fill("40000");
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page).toHaveURL(/\/quan\/mon$/);
    await expect(card(page, created.id).getByText("Kèm canh chua")).toBeVisible();
    const edited = await prisma!.dish.findUniqueOrThrow({ where: { id: created.id } });
    expect(edited.imageUrl).toBe(created.imageUrl);
    expect(edited.priceVnd).toBeNull();
    expect(edited.unitPriceVnd).toBe(40000);
  });

  test("Báo hết / Làm đầy đổi ngay không tải lại trang, tải lại vẫn giữ", async ({ page }) => {
    const dish = await prisma!.dish.create({
      data: { shopId: sellerA.shopId, name: `Bún chả ${tag}`, priceVnd: 45000 },
    });
    await login(page, sellerA.username);
    const c = card(page, dish.id);
    // Món cũ vẫn còn giá cũ (priceVnd) trong DB nhưng trang Món không đọc/hiện giá đó.
    await expect(c.getByRole("heading", { name: `Bún chả ${tag}` })).toBeVisible();
    await expect(c.getByText(/45\.000/)).toHaveCount(0);
    await expect(c.getByText("Chưa có đơn giá")).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as { __noReload: boolean }).__noReload = true;
    });

    await c.getByRole("button", { name: "Báo hết" }).click();
    await expect(c.getByRole("button", { name: "Làm đầy" })).toBeVisible();
    await expect(c.getByText("Hết món")).toBeVisible();
    await expect
      .poll(async () => (await prisma!.dish.findUniqueOrThrow({ where: { id: dish.id } })).isAvailable)
      .toBe(false);
    expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(
      true,
    );

    await page.reload();
    await expect(card(page, dish.id).getByRole("button", { name: "Làm đầy" })).toBeVisible();

    await card(page, dish.id).getByRole("button", { name: "Làm đầy" }).click();
    await expect(card(page, dish.id).getByRole("button", { name: "Báo hết" })).toBeVisible();
    await expect
      .poll(async () => (await prisma!.dish.findUniqueOrThrow({ where: { id: dish.id } })).isAvailable)
      .toBe(true);
    await page.reload();
    await expect(card(page, dish.id).getByRole("button", { name: "Báo hết" })).toBeVisible();
  });

  test("ẩn với khách: món xuống cuối danh sách, có nhãn và nút Hiện lại; khách không thấy; hiện lại về chỗ cũ; đơn cũ không đổi; 360px, axe", async ({
    page,
    browser,
  }) => {
    // Món đứng sau món đã có đơn, có đơn giá để khách thấy trong "Món lẻ".
    await prisma!.dish.update({ where: { id: orderedDishA }, data: { unitPriceVnd: 30000 } });
    const after = await prisma!.dish.create({
      data: { shopId: sellerA.shopId, name: `Món sau ${tag}`, unitPriceVnd: 20000 },
    });
    const orderBefore = await prisma!.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true },
    });
    const customerDish = (p: Page, id: string) => p.locator(`li[data-retail-dish-id="${id}"]`);

    // Trước khi ẩn: khách thấy và đặt được.
    const khach = await openCustomerShop(browser, sellerA.shopId);
    await expect(customerDish(khach, orderedDishA)).toHaveAttribute("data-orderable", "true");

    await login(page, sellerA.username);
    const orderBeforeHide = await sellerDishOrder(page);
    expect(orderBeforeHide.indexOf(orderedDishA)).toBeLessThan(orderBeforeHide.indexOf(after.id));
    expect(orderBeforeHide.at(-1)).not.toBe(orderedDishA);

    const c = card(page, orderedDishA);
    await expect(c.getByText("Đã ẩn – khách không thấy")).toHaveCount(0);
    await expect(c.getByRole("button", { name: "Hiện lại" })).toHaveCount(0);
    await c.getByRole("button", { name: "Ẩn với khách" }).click();

    // Món vẫn trên màn quán, xuống cuối, có nhãn và nút Hiện lại.
    await expect(c.getByText("Đã ẩn – khách không thấy")).toBeVisible();
    await expect(c).toHaveAttribute("data-hidden", "true");
    await expect(c.getByRole("button", { name: "Hiện lại" })).toBeVisible();
    await expect(c.getByRole("button", { name: "Ẩn với khách" })).toHaveCount(0);
    const orderHidden = await sellerDishOrder(page);
    expect(orderHidden.at(-1)).toBe(orderedDishA);
    expect(orderHidden.filter((id) => id !== orderedDishA)).toEqual(
      orderBeforeHide.filter((id) => id !== orderedDishA),
    );
    expect(await prisma!.dish.findUniqueOrThrow({ where: { id: orderedDishA } })).toMatchObject({
      isHidden: true,
    });
    const orderAfter = await prisma!.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true },
    });
    expect(orderAfter).toEqual(orderBefore);

    // 360px không cuộn ngang, nút ≥44px, thẻ mờ hơn, axe không lỗi.
    expect(page.viewportSize()?.width).toBe(360);
    await expectNoHorizontalScroll(page);
    for (const el of [
      c.getByRole("button", { name: /Báo hết|Làm đầy/ }),
      c.getByRole("link", { name: "Sửa" }),
      c.getByRole("button", { name: "Hiện lại" }),
    ]) {
      const box = await el.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    }
    const bg = (l: Locator) => l.evaluate((n) => getComputedStyle(n).backgroundColor);
    expect(await bg(c)).not.toBe(await bg(card(page, after.id)));
    expect(await axeViolations(page)).toEqual([]);

    // Khách không còn thấy món.
    await khach.reload();
    await expect(khach.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(customerDish(khach, orderedDishA)).toHaveCount(0);
    await expect(khach.getByText(`Món đã có đơn ${tag}`)).toHaveCount(0);
    await expect(customerDish(khach, after.id)).toBeVisible();

    // Món đã ẩn vẫn sửa được.
    await c.getByRole("link", { name: "Sửa" }).click();
    await expect(page).toHaveURL(new RegExp(`/quan/mon/${orderedDishA}/sua$`));
    await expect(page.getByRole("heading", { name: "Sửa món" })).toBeVisible();
    await page.getByLabel("Chú thích").fill("Sửa khi đang ẩn");
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page).toHaveURL(/\/quan\/mon$/);
    await expect(card(page, orderedDishA).getByText("Sửa khi đang ẩn")).toBeVisible();
    await expect(card(page, orderedDishA).getByText("Đã ẩn – khách không thấy")).toBeVisible();

    // Hiện lại: về vị trí cũ, khách thấy lại và đặt được.
    await card(page, orderedDishA).getByRole("button", { name: "Hiện lại" }).click();
    await expect(card(page, orderedDishA).getByRole("button", { name: "Ẩn với khách" })).toBeVisible();
    await expect(card(page, orderedDishA).getByText("Đã ẩn – khách không thấy")).toHaveCount(0);
    expect(await sellerDishOrder(page)).toEqual(orderBeforeHide);
    expect(await prisma!.dish.findUniqueOrThrow({ where: { id: orderedDishA } })).toMatchObject({
      isHidden: false,
    });
    await khach.reload();
    await expect(customerDish(khach, orderedDishA)).toHaveAttribute("data-orderable", "true");
    await expect(
      customerDish(khach, orderedDishA).getByRole("button", { name: "Thêm vào giỏ" }),
    ).toBeVisible();
    await khach.context().close();
  });

  test("quán A không xem/sửa/ẩn/đổi trạng thái món của quán B, kể cả gọi thẳng server action", async ({
    page,
  }) => {
    const before = await prisma!.dish.findUniqueOrThrow({ where: { id: dishB } });
    const own = await prisma!.dish.create({
      data: { shopId: sellerA.shopId, name: `Món mồi ${tag}`, priceVnd: 10000 },
    });
    await login(page, sellerA.username);

    // Không thấy trong grid, trang sửa trả 404.
    await expect(card(page, dishB)).toHaveCount(0);
    await expect(page.getByText(before.name)).toHaveCount(0);
    await page.goto(`/quan/mon/${dishB}/sua`);
    await expect(page.getByRole("heading", { name: "Không tìm thấy món" })).toBeVisible();
    await expect(page.locator(`img[src="${before.imageUrl}"]`)).toHaveCount(0);

    // Gọi thẳng server action: đổi id món của A thành id món của B trong request.
    await page.goto("/quan/mon");
    await page.route("**/quan/mon", async (route) => {
      const req = route.request();
      if (req.method() !== "POST" || !req.headers()["next-action"]) return route.continue();
      const body = req.postDataBuffer()?.toString("utf8") ?? "";
      expect(body).toContain(own.id);
      return route.continue({ postData: body.split(own.id).join(dishB) });
    });

    const c = card(page, own.id);
    await c.getByRole("button", { name: "Báo hết" }).click();
    await expect(c.getByRole("alert")).toHaveText("Không tìm thấy món.");
    await expect(c.getByRole("button", { name: "Báo hết" })).toBeVisible();

    await c.getByRole("button", { name: "Ẩn với khách" }).click();
    await expect(page).toHaveURL(/\/quan\/mon\?loi=khong-tim-thay$/);
    await expect(page.getByRole("alert").filter({ hasText: "Không tìm thấy món." })).toBeVisible();
    await page.unroute("**/quan/mon");

    // Hiện lại: đổi id món đã ẩn của A thành id món đã ẩn của B.
    const hiddenB = await prisma!.dish.create({
      data: { shopId: sellerB.shopId, name: `Món ẩn B ${tag}`, unitPriceVnd: 10000, isHidden: true },
    });
    const hiddenOwn = await prisma!.dish.create({
      data: { shopId: sellerA.shopId, name: `Món ẩn mồi ${tag}`, unitPriceVnd: 10000, isHidden: true },
    });
    await page.goto("/quan/mon");
    await page.route("**/quan/mon", async (route) => {
      const req = route.request();
      if (req.method() !== "POST" || !req.headers()["next-action"]) return route.continue();
      const body = req.postDataBuffer()?.toString("utf8") ?? "";
      expect(body).toContain(hiddenOwn.id);
      return route.continue({ postData: body.split(hiddenOwn.id).join(hiddenB.id) });
    });
    await card(page, hiddenOwn.id).getByRole("button", { name: "Hiện lại" }).click();
    await expect(page).toHaveURL(/\/quan\/mon\?loi=khong-tim-thay$/);
    await page.unroute("**/quan/mon");
    expect((await prisma!.dish.findUniqueOrThrow({ where: { id: hiddenB.id } })).isHidden).toBe(true);
    expect((await prisma!.dish.findUniqueOrThrow({ where: { id: hiddenOwn.id } })).isHidden).toBe(true);
    await expect(card(page, hiddenB.id)).toHaveCount(0);

    const after = await prisma!.dish.findUniqueOrThrow({ where: { id: dishB } });
    expect(after).toEqual(before);
    const ownAfter = await prisma!.dish.findUniqueOrThrow({ where: { id: own.id } });
    expect(ownAfter.isAvailable).toBe(true);
    expect(ownAfter.isHidden).toBe(false);
  });

  test("tham số loi=__proto__ hoặc toString trả 200 và không hiện khung lỗi", async ({ page }) => {
    await login(page, sellerA.username);
    const mainAlert = page.getByRole("main").getByRole("alert");
    for (const bad of ["__proto__", "toString"]) {
      const res = await page.goto(`/quan/mon?loi=${bad}`);
      expect(res?.status(), bad).toBe(200);
      await expect(page.getByRole("heading", { name: /^Món \(/ })).toBeVisible();
      await expect(mainAlert, bad).toHaveCount(0);
    }
    const okRes = await page.goto("/quan/mon?loi=khong-tim-thay");
    expect(okRes?.status()).toBe(200);
    await expect(mainAlert).toHaveText("Không tìm thấy món.");
  });

  test("quán ITEM không thấy tab Suất mẫu/Mức giá và gõ thẳng URL bị chuyển về trang Món", async ({
    page,
  }) => {
    await login(page, sellerA.username);
    await expect(page.getByRole("heading", { name: /^Món \(/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "Suất mẫu" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Mức giá" })).toHaveCount(0);
    for (const url of ["/quan/mon/suat", "/quan/mon/suat/them", "/quan/mon/suat/x/sua", "/quan/mon/gia"]) {
      await page.goto(url);
      await expect(page, url).toHaveURL(/\/quan\/mon$/);
      await expect(page.getByRole("heading", { name: /^Món \(/ })).toBeVisible();
    }
  });

  test("quán COMBO vẫn thấy tab Suất mẫu/Mức giá; đơn giá món để trống được", async ({ page }) => {
    await login(page, sellerCombo.username);
    const subnav = page.getByRole("navigation", { name: "Mục trong tab Món" });
    await expect(subnav.getByRole("link", { name: "Suất mẫu" })).toBeVisible();
    await expect(subnav.getByRole("link", { name: "Mức giá" })).toBeVisible();
    await subnav.getByRole("link", { name: "Suất mẫu" }).click();
    await expect(page).toHaveURL(/\/quan\/mon\/suat$/);
    await page.goto("/quan/mon/gia");
    await expect(page).toHaveURL(/\/quan\/mon\/gia$/);
    await expect(page.getByRole("heading", { name: "Mức giá suất" })).toBeVisible();

    await page.goto("/quan/mon/them");
    const name = `Canh ${tag}`;
    await page.getByLabel("Tên món").fill(name);
    await page.getByRole("button", { name: "Thêm món" }).click();
    await expect(page).toHaveURL(/\/quan\/mon$/);
    const created = await prisma!.dish.findFirstOrThrow({ where: { shopId: sellerCombo.shopId, name } });
    expect(created.unitPriceVnd).toBeNull();
    expect(created.priceVnd).toBeNull();
  });

  test("quán COMBO gắn nhóm cho món; không thấy giao diện giới hạn; quán ITEM không có ô nhóm", async ({
    page,
  }) => {
    const man = await prisma!.shopDishGroup.create({
      data: { shopId: sellerCombo.shopId, name: "Mặn", nameKey: "man", sortOrder: 0 },
    });
    const rau = await prisma!.shopDishGroup.create({
      data: { shopId: sellerCombo.shopId, name: "Rau", nameKey: "rau", sortOrder: 1 },
    });
    // Nhóm của quán khác không được hiện cho quán này.
    const foreign = await prisma!.shopDishGroup.create({
      data: { shopId: sellerB.shopId, name: `Nhóm B ${tag}`, nameKey: `nhom b ${tag}`, sortOrder: 0 },
    });
    const tier35 = await findOrCreatePriceTier(prisma!, 35000);
    await prisma!.shopTierLimit.create({
      data: {
        shopId: sellerCombo.shopId,
        priceTierId: tier35.id,
        maxDishes: 3,
        groups: { create: [{ groupId: man.id, maxCount: 2 }, { groupId: rau.id, maxCount: 1 }] },
      },
    });

    await login(page, sellerCombo.username);
    await page.goto("/quan/mon/them");
    const select = page.getByLabel("Nhóm món");
    await expect(select).toHaveValue("");
    await expect(select.locator("option")).toHaveText(["Không tính", "Mặn", "Rau"]);
    await expect(select.locator("option", { hasText: foreign.name })).toHaveCount(0);
    expect((await select.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    // Quán không thấy giới hạn.
    const limitText = /(Mặn|Rau|Tổng) tối đa|giới hạn/i;
    await expect(page.getByText(limitText)).toHaveCount(0);
    await expect(page.locator("input[name^='group:'], input[name='maxTotal']")).toHaveCount(0);

    const name = `Thịt kho ${tag}`;
    await page.getByLabel("Tên món").fill(name);
    await select.selectOption({ label: "Mặn" });
    await page.getByRole("button", { name: "Thêm món" }).click();
    await expect(page).toHaveURL(/\/quan\/mon$/);
    const created = await prisma!.dish.findFirstOrThrow({ where: { shopId: sellerCombo.shopId, name } });
    expect(created.groupId).toBe(man.id);

    await page.goto(`/quan/mon/${created.id}/sua`);
    await expect(page.getByLabel("Nhóm món")).toHaveValue(man.id);
    await expect(page.getByText(limitText)).toHaveCount(0);
    await page.getByLabel("Nhóm món").selectOption({ label: "Không tính" });
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page).toHaveURL(/\/quan\/mon$/);
    expect((await prisma!.dish.findUniqueOrThrow({ where: { id: created.id } })).groupId).toBeNull();

    // Trang cấu hình quán của quản trị: tài khoản quán bị chuyển về trang Món.
    await page.goto(`/admin/quan/${sellerCombo.shopId}/sua`);
    await expect(page).toHaveURL(/\/quan\/mon$/);
    await expect(page.getByTestId("dish-groups-section")).toHaveCount(0);

    // Quán bán món lẻ: không có ô nhóm.
    await page.context().clearCookies();
    await login(page, sellerA.username);
    await page.goto("/quan/mon/them");
    await expect(page.getByLabel("Tên món")).toBeVisible();
    await expect(page.getByLabel("Nhóm món")).toHaveCount(0);
  });
});
