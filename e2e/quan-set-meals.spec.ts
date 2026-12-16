import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { MealType, PrismaClient, Role } from "@prisma/client";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import sharp from "sharp";
import { hashPassword } from "../src/lib/auth/password";
import { getUploadDir, UPLOAD_NAME_PATTERN } from "../src/lib/upload";
import { findOrCreatePriceTier } from "../src/lib/shared-price-tier";

const PASSWORD = "mat-khau-thu-nghiem-1";

/* ---------- Không cần database ---------- */

test.describe("chặn route suất mẫu khi chưa đăng nhập", () => {
  test("các route /quan/mon/suat/* chuyển về /dang-nhap", async ({ page }) => {
    for (const p of ["/quan/mon/suat", "/quan/mon/suat/them", "/quan/mon/suat/khong-ton-tai/sua"]) {
      await page.goto(p);
      await expect(page, p).toHaveURL(/\/dang-nhap$/);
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
let dishA1 = "";
let dishA2 = "";
let dishB = "";
let setMealB = "";
let orderedSetMealA = "";
let orderId = "";
let shopMealId = "";
let deliveryPointId = "";
const uploadedFiles = new Set<string>();

function recordUploadedImage(imageUrl: string | null) {
  if (!imageUrl || !imageUrl.startsWith("/uploads/")) return;
  const name = imageUrl.slice("/uploads/".length);
  if (UPLOAD_NAME_PATTERN.test(name)) uploadedFiles.add(name);
}

/** Mức giá suất của quán A; 41.000 chỉ là mức của quán B. */
const TIERS_A = [30000, 45000, 52000];
const TIER_B_ONLY = 41000;
const PRICE_ERROR = "Giá suất phải là một trong các mức giá của quán.";

async function createSeller(label: string): Promise<Seller> {
  if (!prisma) throw new Error("no database");
  const username = `e2e-qs-${label}-${tag}`;
  const shop = await prisma.shop.create({
    // Suất mẫu chỉ dành cho quán bán suất.
    data: { slug: `e2e-qs-${label}-${tag}`, name: `Quán ${label} ${tag}`, saleMode: "COMBO" },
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

function card(page: Page, setMealId: string): Locator {
  return page.locator(`li[data-set-meal-id="${setMealId}"]`);
}

async function expectNoHorizontalScroll(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(sw).toBeLessThanOrEqual(cw);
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

/** Thứ tự id suất trên màn Suất của quán. */
async function sellerSetMealOrder(page: Page): Promise<string[]> {
  return page
    .getByRole("list", { name: "Danh sách suất mẫu" })
    .locator(":scope > li[data-set-meal-id]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-set-meal-id") ?? ""));
}

/** Mở trang quán phía khách trong phiên riêng (không đăng nhập). */
async function openCustomerShop(browser: Browser, shopId: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(`/quan/${shopId}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  return page;
}

async function expectTouchSize(el: Locator) {
  const box = await el.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
}

test.describe("suất mẫu của quán (cần database)", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    if (!prisma) return;
    sellerA = await createSeller("a");
    sellerB = await createSeller("b");
    const sharedId = async (priceVnd: number) => (await findOrCreatePriceTier(prisma, priceVnd)).id;
    await prisma.shopPriceTier.createMany({
      data: [
        ...(await Promise.all(
          TIERS_A.map(async (priceVnd, sortOrder) => ({
            shopId: sellerA.shopId,
            priceVnd,
            sortOrder,
            priceTierId: await sharedId(priceVnd),
          })),
        )),
        { shopId: sellerB.shopId, priceVnd: TIER_B_ONLY, sortOrder: 0, priceTierId: await sharedId(TIER_B_ONLY) },
        { shopId: sellerB.shopId, priceVnd: 70000, sortOrder: 1, priceTierId: await sharedId(70000) },
      ],
    });
    dishA1 = (
      await prisma.dish.create({
        data: { shopId: sellerA.shopId, name: `Cơm gà ${tag}`, priceVnd: 35000 },
      })
    ).id;
    dishA2 = (
      await prisma.dish.create({
        data: { shopId: sellerA.shopId, name: `Canh chua ${tag}`, priceVnd: 15000 },
      })
    ).id;
    dishB = (
      await prisma.dish.create({
        data: { shopId: sellerB.shopId, name: `Món riêng B ${tag}`, priceVnd: 55000 },
      })
    ).id;
    setMealB = (
      await prisma.setMeal.create({
        data: {
          shopId: sellerB.shopId,
          name: `Suất riêng B ${tag}`,
          priceVnd: 70000,
          items: { create: [{ dishId: dishB }] },
        },
      })
    ).id;
    orderedSetMealA = (
      await prisma.setMeal.create({
        data: {
          shopId: sellerA.shopId,
          name: `Suất đã có đơn ${tag}`,
          priceVnd: 45000,
          items: { create: [{ dishId: dishA1 }] },
        },
      })
    ).id;

    // Đơn cũ có suất: phải giữ nguyên sau khi ẩn suất.
    deliveryPointId = (
      await prisma.deliveryPoint.create({ data: { name: `Điểm e2e-qs ${tag}` } })
    ).id;
    const now = new Date();
    shopMealId = (
      await prisma.shopMeal.create({
        data: {
          shopId: sellerA.shopId,
          serviceDate: new Date(Date.UTC(2026, 0, 2)),
          mealType: MealType.LUNCH,
          openAt: now,
          closeAt: now,
        },
      })
    ).id;
    orderId = (
      await prisma.order.create({
        data: {
          code: `E2EQS${tag}`,
          shopId: sellerA.shopId,
          shopMealId,
          deliveryPointId,
          phoneNormalized: "0912345678",
          totalVnd: 45000,
          items: {
            create: {
              setMealId: orderedSetMealA,
              ordererName: "Khách cũ",
              itemName: `Suất đã có đơn ${tag}`,
              unitPriceVnd: 45000,
              quantity: 1,
            },
          },
        },
      })
    ).id;
  });

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.order.deleteMany({ where: { id: orderId } });
    await prisma.shopMeal.deleteMany({ where: { id: shopMealId } });
    await prisma.deliveryPoint.deleteMany({ where: { id: deliveryPointId } });
    for (const s of [sellerA, sellerB]) {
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

  test("tạo suất từ 2 món, chọn mức giá, có ảnh; sửa giá lưu đúng sau tải lại; 360px, nút ≥44px", async ({
    page,
  }) => {
    await login(page, sellerA.username);
    await page.getByRole("link", { name: "Suất mẫu" }).click();
    await expect(page).toHaveURL(/\/quan\/mon\/suat$/);
    await expect(page.getByRole("navigation", { name: "Điều hướng quán" }).getByRole("link", { name: "Món" }))
      .toHaveAttribute("aria-current", "page");

    await page.getByRole("link", { name: "Tạo suất" }).click();
    await expect(page).toHaveURL(/\/quan\/mon\/suat\/them$/);
    expect(page.viewportSize()?.width).toBe(360);
    await expectNoHorizontalScroll(page);
    // Chỉ món của quán mình được đưa ra để chọn.
    await expect(page.getByText(`Món riêng B ${tag}`)).toHaveCount(0);

    const name = `Suất trưa ${tag}`;
    await page.getByLabel("Tên suất").fill(name);
    await page.getByLabel(`Cơm gà ${tag}`).check();
    await page.getByLabel(`Canh chua ${tag}`).check();
    await expectTouchSize(page.locator("label", { hasText: `Cơm gà ${tag}` }));
    // Giá chỉ chọn được từ các mức giá còn hiệu lực của quán mình.
    const priceSelect = page.getByLabel("Giá suất");
    await expect(priceSelect.locator("option:not([value=''])")).toHaveText(
      TIERS_A.map((p) => new RegExp(`^${p.toLocaleString("vi-VN").replace(".", "\\.")}\\s*đ$`)),
    );
    await priceSelect.selectOption("45000");
    await expectTouchSize(priceSelect);
    const png = await sharp({
      create: { width: 300, height: 200, channels: 3, background: { r: 40, g: 160, b: 90 } },
    })
      .png()
      .toBuffer();
    await page.getByLabel("Ảnh suất").setInputFiles({ name: "suat.png", mimeType: "image/png", buffer: png });
    await expectTouchSize(page.getByRole("button", { name: "Tạo suất" }));
    await page.getByRole("button", { name: "Tạo suất" }).click();
    await expect(page).toHaveURL(/\/quan\/mon\/suat$/);

    const created = await prisma!.setMeal.findFirstOrThrow({
      where: { shopId: sellerA.shopId, name },
      include: { items: true },
    });
    expect(created.priceVnd).toBe(45000);
    expect(created.imageUrl).toMatch(/^\/uploads\/[a-f0-9]{32}\.png$/);
    recordUploadedImage(created.imageUrl);
    expect(created.items.map((i) => i.dishId).sort()).toEqual([dishA1, dishA2].sort());

    const c = card(page, created.id);
    await expect(c.getByRole("heading", { name })).toBeVisible();
    await expect(c.getByText(/45\.000\s*đ/)).toBeVisible();
    const img = c.getByRole("img", { name });
    await expect(img).toHaveAttribute("src", created.imageUrl!);
    await expect
      .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
    await expect(c.getByText(`Cơm gà ${tag}`)).toBeVisible();
    await expect(c.getByText(`Canh chua ${tag}`)).toBeVisible();
    await expect(c).toHaveAttribute("data-orderable", "true");
    await expectNoHorizontalScroll(page);
    for (const el of [
      c.getByRole("link", { name: "Sửa" }),
      c.getByRole("button", { name: "Ẩn với khách" }),
      page.getByRole("link", { name: "Tạo suất" }),
      page.getByRole("link", { name: "Món lẻ" }),
      page.getByRole("link", { name: "Suất mẫu" }),
    ]) {
      await expectTouchSize(el);
    }
    // Card hàng ngang: ảnh 64px bên trái, nút Sửa / Ẩn với khách cùng một hàng.
    const imgBox = await img.boundingBox();
    expect(Math.round(imgBox?.width ?? 0)).toBe(64);
    const [editBox, hideBox] = await Promise.all([
      c.getByRole("link", { name: "Sửa" }).boundingBox(),
      c.getByRole("button", { name: "Ẩn với khách" }).boundingBox(),
    ]);
    expect(Math.abs(editBox!.y - hideBox!.y)).toBeLessThanOrEqual(1);
    expect(editBox!.x).toBeLessThan(hideBox!.x);
    expect((await c.boundingBox())?.height ?? 999).toBeLessThanOrEqual(220);

    // Sửa giá suất.
    await c.getByRole("link", { name: "Sửa" }).click();
    await expect(page).toHaveURL(new RegExp(`/quan/mon/suat/${created.id}/sua$`));
    await expectNoHorizontalScroll(page);
    await expect(page.getByLabel(`Cơm gà ${tag}`)).toBeChecked();
    await expect(page.getByLabel(`Canh chua ${tag}`)).toBeChecked();
    await expect(page.getByLabel("Giá suất")).toHaveValue("45000");
    await expect(page.getByRole("img", { name: "Ảnh hiện tại" })).toHaveAttribute("src", created.imageUrl!);
    await page.getByLabel("Giá suất").selectOption("52000");
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page).toHaveURL(/\/quan\/mon\/suat$/);

    await page.reload();
    await expect(card(page, created.id).getByText(/52\.000\s*đ/)).toBeVisible();
    const edited = await prisma!.setMeal.findUniqueOrThrow({
      where: { id: created.id },
      include: { items: true },
    });
    expect(edited.priceVnd).toBe(52000);
    expect(edited.imageUrl).toBe(created.imageUrl);
    expect(edited.items).toHaveLength(2);
    await card(page, created.id).getByRole("link", { name: "Sửa" }).click();
    await expect(page.getByLabel("Giá suất")).toHaveValue("52000");
  });

  test("giá ngoài mức giá của quán bị từ chối, kể cả gọi thẳng server action", async ({ page }) => {
    await login(page, sellerA.username);
    await page.goto("/quan/mon/suat/them");
    await page.route("**/quan/mon/suat/them", async (route) => {
      const req = route.request();
      if (req.method() !== "POST" || !req.headers()["next-action"]) return route.continue();
      const body = req.postDataBuffer()?.toString("utf8") ?? "";
      expect(body).toContain("45000");
      return route.continue({ postData: body.split("45000").join(String(TIER_B_ONLY)) });
    });
    const name = `Suất giá lạ ${tag}`;
    await page.getByLabel("Tên suất").fill(name);
    await page.getByLabel(`Cơm gà ${tag}`).check();
    await page.getByLabel("Giá suất").selectOption("45000");
    await page.getByRole("button", { name: "Tạo suất" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(PRICE_ERROR);
    await page.unroute("**/quan/mon/suat/them");
    expect(await prisma!.setMeal.count({ where: { name } })).toBe(0);
  });

  test("món trong suất hết thì suất hiện 'Không đặt được'", async ({ page }) => {
    const sm = await prisma!.setMeal.create({
      data: {
        shopId: sellerA.shopId,
        name: `Suất hết món ${tag}`,
        priceVnd: 40000,
        items: { create: [{ dishId: dishA1 }, { dishId: dishA2 }] },
      },
    });
    await prisma!.dish.update({ where: { id: dishA2 }, data: { isAvailable: false } });
    try {
      await login(page, sellerA.username);
      await page.goto("/quan/mon/suat");
      await expect(card(page, sm.id)).toHaveAttribute("data-orderable", "false");
      await expect(card(page, sm.id).getByText(/Không đặt được/)).toBeVisible();
    } finally {
      await prisma!.dish.update({ where: { id: dishA2 }, data: { isAvailable: true } });
    }
  });

  test("ẩn với khách: suất xuống cuối danh sách, có nhãn và nút Hiện lại; khách không thấy; hiện lại về chỗ cũ; đơn cũ không đổi; 360px, axe", async ({
    page,
    browser,
  }) => {
    // Suất đứng sau suất đã có đơn để kiểm tra thứ tự.
    const later = await prisma!.setMeal.create({
      data: {
        shopId: sellerA.shopId,
        name: `Suất sau ${tag}`,
        priceVnd: 30000,
        items: { create: [{ dishId: dishA1 }] },
      },
    });
    const orderBefore = await prisma!.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true },
    });

    const khach = await openCustomerShop(browser, sellerA.shopId);
    await expect(card(khach, orderedSetMealA)).toHaveAttribute("data-orderable", "true");

    await login(page, sellerA.username);
    await page.goto("/quan/mon/suat");
    const orderBeforeHide = await sellerSetMealOrder(page);
    expect(orderBeforeHide.indexOf(orderedSetMealA)).toBeLessThan(orderBeforeHide.indexOf(later.id));

    const c = card(page, orderedSetMealA);
    await expect(c.getByRole("button", { name: "Hiện lại" })).toHaveCount(0);
    await c.getByRole("button", { name: "Ẩn với khách" }).click();

    await expect(c.getByText("Đã ẩn – khách không thấy")).toBeVisible();
    await expect(c).toHaveAttribute("data-hidden", "true");
    await expect(c.getByRole("button", { name: "Hiện lại" })).toBeVisible();
    await expect(c.getByRole("button", { name: "Ẩn với khách" })).toHaveCount(0);
    const orderHidden = await sellerSetMealOrder(page);
    expect(orderHidden.at(-1)).toBe(orderedSetMealA);
    expect(orderHidden.filter((id) => id !== orderedSetMealA)).toEqual(
      orderBeforeHide.filter((id) => id !== orderedSetMealA),
    );

    const hidden = await prisma!.setMeal.findUniqueOrThrow({
      where: { id: orderedSetMealA },
      include: { items: true },
    });
    expect(hidden.isHidden).toBe(true);
    expect(hidden.items).toHaveLength(1);
    const orderAfter = await prisma!.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true },
    });
    expect(orderAfter).toEqual(orderBefore);
    expect(orderAfter.items[0].setMealId).toBe(orderedSetMealA);

    // 360px không cuộn ngang, nút ≥44px, thẻ mờ hơn, axe không lỗi.
    expect(page.viewportSize()?.width).toBe(360);
    await expectNoHorizontalScroll(page);
    await expectTouchSize(c.getByRole("link", { name: "Sửa" }));
    await expectTouchSize(c.getByRole("button", { name: "Hiện lại" }));
    const bg = (l: Locator) => l.evaluate((n) => getComputedStyle(n).backgroundColor);
    expect(await bg(c)).not.toBe(await bg(card(page, later.id)));
    expect(await axeViolations(page)).toEqual([]);

    // Khách không còn thấy suất.
    await khach.reload();
    await expect(khach.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(card(khach, orderedSetMealA)).toHaveCount(0);
    await expect(card(khach, later.id)).toBeVisible();

    // Suất đã ẩn vẫn mở trang sửa được.
    await c.getByRole("link", { name: "Sửa" }).click();
    await expect(page).toHaveURL(new RegExp(`/quan/mon/suat/${orderedSetMealA}/sua$`));
    await expect(page.getByLabel("Tên suất")).toBeVisible();
    await page.goto("/quan/mon/suat");

    // Hiện lại: về vị trí cũ, khách thấy lại và đặt được.
    await card(page, orderedSetMealA).getByRole("button", { name: "Hiện lại" }).click();
    await expect(card(page, orderedSetMealA).getByRole("button", { name: "Ẩn với khách" })).toBeVisible();
    await expect(card(page, orderedSetMealA).getByText("Đã ẩn – khách không thấy")).toHaveCount(0);
    expect(await sellerSetMealOrder(page)).toEqual(orderBeforeHide);
    expect((await prisma!.setMeal.findUniqueOrThrow({ where: { id: orderedSetMealA } })).isHidden).toBe(false);
    await khach.reload();
    await expect(card(khach, orderedSetMealA)).toHaveAttribute("data-orderable", "true");
    await expect(card(khach, orderedSetMealA).getByRole("button", { name: "Thêm vào giỏ" })).toBeVisible();
    await khach.context().close();
  });

  test("quán A không xem/sửa/ẩn suất quán B, không đưa món B vào suất, kể cả gọi thẳng server action", async ({
    page,
  }) => {
    const before = await prisma!.setMeal.findUniqueOrThrow({
      where: { id: setMealB },
      include: { items: true },
    });
    const own = await prisma!.setMeal.create({
      data: {
        shopId: sellerA.shopId,
        name: `Suất mồi ${tag}`,
        priceVnd: 30000,
        items: { create: [{ dishId: dishA1 }] },
      },
    });
    await login(page, sellerA.username);

    // Không thấy trong danh sách, trang sửa trả 404.
    await page.goto("/quan/mon/suat");
    await expect(card(page, setMealB)).toHaveCount(0);
    await expect(page.getByText(before.name)).toHaveCount(0);
    await page.goto(`/quan/mon/suat/${setMealB}/sua`);
    await expect(page.getByRole("heading", { name: "Không tìm thấy suất" })).toBeVisible();

    // Gọi thẳng server action ẩn: đổi id suất của A thành id suất của B.
    await page.goto("/quan/mon/suat");
    await page.route("**/quan/mon/suat", async (route) => {
      const req = route.request();
      if (req.method() !== "POST" || !req.headers()["next-action"]) return route.continue();
      const body = req.postDataBuffer()?.toString("utf8") ?? "";
      expect(body).toContain(own.id);
      return route.continue({ postData: body.split(own.id).join(setMealB) });
    });
    await card(page, own.id).getByRole("button", { name: "Ẩn với khách" }).click();
    await expect(page).toHaveURL(/\/quan\/mon\/suat\?loi=khong-tim-thay$/);
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("Không tìm thấy suất.");
    await page.unroute("**/quan/mon/suat");

    // Gọi thẳng server action hiện lại: đổi id suất đã ẩn của A thành id suất đã ẩn của B.
    const hiddenB = await prisma!.setMeal.create({
      data: {
        shopId: sellerB.shopId,
        name: `Suất ẩn B ${tag}`,
        priceVnd: TIER_B_ONLY,
        isHidden: true,
        items: {
          create: [
            {
              dish: { create: { shopId: sellerB.shopId, name: `Món ẩn B ${tag}`, priceVnd: 10000 } },
            },
          ],
        },
      },
    });
    const hiddenOwn = await prisma!.setMeal.create({
      data: {
        shopId: sellerA.shopId,
        name: `Suất ẩn mồi ${tag}`,
        priceVnd: 30000,
        isHidden: true,
        items: { create: [{ dishId: dishA1 }] },
      },
    });
    await page.goto("/quan/mon/suat");
    await page.route("**/quan/mon/suat", async (route) => {
      const req = route.request();
      if (req.method() !== "POST" || !req.headers()["next-action"]) return route.continue();
      const body = req.postDataBuffer()?.toString("utf8") ?? "";
      expect(body).toContain(hiddenOwn.id);
      return route.continue({ postData: body.split(hiddenOwn.id).join(hiddenB.id) });
    });
    await card(page, hiddenOwn.id).getByRole("button", { name: "Hiện lại" }).click();
    await expect(page).toHaveURL(/\/quan\/mon\/suat\?loi=khong-tim-thay$/);
    await page.unroute("**/quan/mon/suat");
    expect((await prisma!.setMeal.findUniqueOrThrow({ where: { id: hiddenB.id } })).isHidden).toBe(true);
    expect((await prisma!.setMeal.findUniqueOrThrow({ where: { id: hiddenOwn.id } })).isHidden).toBe(true);
    await expect(card(page, hiddenB.id)).toHaveCount(0);

    // Gọi thẳng server action sửa: đổi id suất (bind) của A thành của B.
    await page.goto(`/quan/mon/suat/${own.id}/sua`);
    await page.route(`**/quan/mon/suat/${own.id}/sua`, async (route) => {
      const req = route.request();
      if (req.method() !== "POST" || !req.headers()["next-action"]) return route.continue();
      const body = req.postDataBuffer()?.toString("utf8") ?? "";
      return route.continue({ postData: body.split(own.id).join(setMealB) });
    });
    await page.getByLabel("Giá suất").selectOption("45000");
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("Không tìm thấy suất.");
    await page.unroute(`**/quan/mon/suat/${own.id}/sua`);

    // Gọi thẳng server action tạo: đổi id món A thành id món B.
    await page.goto("/quan/mon/suat/them");
    await page.route("**/quan/mon/suat/them", async (route) => {
      const req = route.request();
      if (req.method() !== "POST" || !req.headers()["next-action"]) return route.continue();
      const body = req.postDataBuffer()?.toString("utf8") ?? "";
      expect(body).toContain(dishA1);
      return route.continue({ postData: body.split(dishA1).join(dishB) });
    });
    await page.getByLabel("Tên suất").fill(`Suất lậu ${tag}`);
    await page.getByLabel(`Cơm gà ${tag}`).check();
    await page.getByLabel("Giá suất").selectOption("45000");
    await page.getByRole("button", { name: "Tạo suất" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      "Có món không thuộc quán hoặc đã bị ẩn.",
    );
    await page.unroute("**/quan/mon/suat/them");

    const after = await prisma!.setMeal.findUniqueOrThrow({
      where: { id: setMealB },
      include: { items: true },
    });
    expect(after).toEqual(before);
    expect(await prisma!.setMeal.count({ where: { name: `Suất lậu ${tag}` } })).toBe(0);
    expect(await prisma!.setMealItem.count({ where: { dishId: dishB, setMealId: { not: setMealB } } })).toBe(0);
    const ownAfter = await prisma!.setMeal.findUniqueOrThrow({ where: { id: own.id } });
    expect(ownAfter.isHidden).toBe(false);
    expect(ownAfter.priceVnd).toBe(30000);
  });
});
