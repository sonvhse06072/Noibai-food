import { randomBytes, randomInt } from "node:crypto";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";

const PASSWORD = "mat-khau-admin-gia-1";

test.describe("chặn route mức giá chung khi chưa đăng nhập", () => {
  test("/admin/muc-gia chuyển về /dang-nhap", async ({ page }) => {
    await page.goto("/admin/muc-gia");
    await expect(page).toHaveURL(/\/dang-nhap$/);
  });
});

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;

const tag = randomBytes(4).toString("hex");
const adminName = `e2e-admin-gia-${tag}`;
const sellerName = `e2e-seller-gia-${tag}`;
// Giá dành riêng cho spec này (400.000–448.000 đ); không spec nào khác dùng.
const P1 = 400_000 + randomInt(0, 24) * 2_000;
const P2 = P1 + 1_000;
const ids = { admin: "", seller: "", shop: "" };

const label = (vnd: number) => `${vnd.toLocaleString("vi-VN")} đ`;
const priceText = (vnd: number) =>
  new RegExp(`^${vnd.toLocaleString("vi-VN").replace(/\./g, "\\.")}\\s*đ$`);

async function login(page: Page, username: string, home: RegExp) {
  await page.goto("/dang-nhap");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu").fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page).toHaveURL(home, { timeout: 30_000 });
}

async function expectTouchSize(el: Locator) {
  const box = await el.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
}

/** Ẩn (qua DB) mọi mức chung đang hiện với các giá dành riêng, để chạy lại spec không bị trùng. */
async function hideReservedPrices() {
  const now = new Date();
  const stale = await prisma!.priceTier.findMany({
    where: { priceVnd: { in: [P1, P2] }, deletedAt: null },
    select: { id: true },
  });
  const staleIds = stale.map((t) => t.id);
  await prisma!.shopPriceTier.updateMany({
    where: { priceTierId: { in: staleIds }, deletedAt: null },
    data: { deletedAt: now },
  });
  await prisma!.priceTier.updateMany({ where: { id: { in: staleIds } }, data: { deletedAt: now } });
}

test.describe("quản trị mức giá chung (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    if (!prisma) return;
    await hideReservedPrices();
    const passwordHash = await hashPassword(PASSWORD, 4);
    ids.admin = (
      await prisma.account.create({
        data: { username: adminName, displayName: "Admin mức giá", passwordHash, role: Role.ADMIN },
      })
    ).id;
    ids.shop = (
      await prisma.shop.create({
        data: { slug: `e2e-gia-${tag}`, name: `Quán mức giá ${tag}`, saleMode: "COMBO" },
      })
    ).id;
    await prisma.dish.create({ data: { shopId: ids.shop, name: `Cơm trắng ${tag}`, priceVnd: 5000 } });
    ids.seller = (
      await prisma.account.create({
        data: {
          username: sellerName,
          displayName: "Người bán mức giá",
          passwordHash,
          role: Role.SELLER,
          shopId: ids.shop,
        },
      })
    ).id;
  });

  test.afterAll(async () => {
    if (!prisma) return;
    await hideReservedPrices();
    await prisma.account.deleteMany({ where: { id: { in: [ids.admin, ids.seller] } } });
    await prisma.shop.deleteMany({ where: { id: ids.shop } });
    await prisma.loginAttempt.deleteMany({ where: { identifier: { in: [adminName, sellerName] } } });
    await prisma.$disconnect();
  });

  test("thêm, sửa, ẩn mức chung; ẩn rồi thì quán và khách không còn mức đó (360px)", async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);
    await login(page, adminName, /\/admin\/quan$/);
    await page
      .getByRole("navigation", { name: "Điều hướng quản trị" })
      .getByRole("link", { name: "Mức giá", exact: true })
      .click();
    // Lần mở đầu tiên dev server còn phải biên dịch trang: chờ lâu hơn mặc định 5s.
    await expect(page).toHaveURL(/\/admin\/muc-gia$/, { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Mức giá", exact: true })).toBeVisible({
      timeout: 30_000,
    });
    expect(page.viewportSize()?.width).toBe(360);

    const addForm = page.getByRole("form", { name: "Thêm mức giá" });
    const addButton = addForm.getByRole("button", { name: "Thêm mức giá" });
    await expectTouchSize(addButton);

    // Giá sai: lỗi tiếng Việt, không ghi gì.
    await addForm.getByLabel("Giá mức mới").fill("35500");
    await addButton.click();
    await expect(addForm.getByRole("alert")).toHaveText("Giá phải là bội số của 1.000 đ.");

    for (const p of [P1, P2]) {
      await addForm.getByLabel("Giá mức mới").fill(String(p));
      await addButton.click();
      // Lần chạy trước có thể đã ẩn cùng giá: khi đó mức được hiện lại.
      await expect(addForm.getByRole("status")).toHaveText(/^Đã (thêm mức giá|hiện lại mức giá đã ẩn)\.$/);
      await expect(page.getByRole("heading", { name: label(p), exact: true })).toBeVisible();
    }
    // Trùng mức đang có.
    await addForm.getByLabel("Giá mức mới").fill(String(P1));
    await addButton.click();
    await expect(addForm.getByRole("alert")).toHaveText("Mức giá này đã có trong danh sách.");
    await expectNoHorizontalScroll(page);

    // Sửa mức: không có ô giá, chỉ đổi thứ tự (đưa P2 lên trước P1).
    const editP2 = page.getByRole("form", { name: `Sửa mức ${label(P2)}` });
    await expect(editP2.getByRole("textbox")).toHaveCount(1);
    await expect(page.getByLabel(`Giá mức ${label(P2)}`, { exact: true })).toHaveCount(0);
    const tierP2 = await prisma!.priceTier.findFirstOrThrow({ where: { priceVnd: P2, deletedAt: null } });
    await page.getByLabel(`Thứ tự mức ${label(P2)}`, { exact: true }).fill("0");
    await page.getByRole("button", { name: `Lưu mức ${label(P2)}` }).click();
    // Chờ giao diện: thông báo "Đã lưu thứ tự." rồi danh sách đã đổi thứ tự (P2 trước P1).
    // Nếu bấm "Ẩn mức" khi phản hồi chưa về, trang render lại và hộp xác nhận bị gỡ.
    await expect(editP2.getByRole("status")).toHaveText("Đã lưu thứ tự.");
    await expect(page.getByLabel(`Thứ tự mức ${label(P2)}`, { exact: true })).toHaveValue("0");
    // Danh sách sắp theo thứ tự rồi theo giá. P1 < P2 nên P2 chỉ đứng trước P1 khi thứ tự
    // của P1 > 0 (DB trống thì P1 được thứ tự 0, hai mức hòa và P1 vẫn đứng trước).
    const p1SortOrder = (await prisma!.priceTier.findFirstOrThrow({ where: { priceVnd: P1, deletedAt: null } }))
      .sortOrder;
    await expect
      .poll(async () => {
        const heads = (await page.getByRole("heading", { level: 2 }).allTextContents()).map((h) => h.replace(/\s+/g, " "));
        return heads.indexOf(label(P2)) < heads.indexOf(label(P1));
      })
      .toBe(p1SortOrder > 0);
    await expect
      .poll(async () => (await prisma!.priceTier.findUniqueOrThrow({ where: { id: tierP2.id } })).sortOrder)
      .toBe(0);
    expect((await prisma!.priceTier.findUniqueOrThrow({ where: { id: tierP2.id } })).priceVnd).toBe(P2);

    // Ẩn P2 rồi thêm lại P2: hiện lại chính mức cũ (cùng id).
    await page.getByRole("button", { name: `Ẩn mức ${label(P2)}` }).click();
    await page.getByRole("button", { name: `Xác nhận ẩn mức ${label(P2)}` }).click();
    await expect(page.getByRole("heading", { name: label(P2), exact: true })).toHaveCount(0);
    await addForm.getByLabel("Giá mức mới").fill(String(P2));
    await addButton.click();
    await expect(addForm.getByRole("status")).toHaveText("Đã hiện lại mức giá đã ẩn.");
    await expect(page.getByRole("heading", { name: label(P2), exact: true })).toBeVisible();
    const revived = await prisma!.priceTier.findFirstOrThrow({ where: { priceVnd: P2, deletedAt: null } });
    expect(revived.id).toBe(tierP2.id);
    const tierP1 = await prisma!.priceTier.findFirstOrThrow({ where: { priceVnd: P1, deletedAt: null } });

    // Người bán tick hai mức chung.
    const sellerCtx = await browser.newContext({ viewport: { width: 360, height: 740 } });
    const seller = await sellerCtx.newPage();
    try {
      await login(seller, sellerName, /\/quan\/mon$/);
      await seller.goto("/quan/mon/gia");
      const box = (vnd: number) =>
        seller.getByRole("list", { name: "Danh sách mức giá" }).getByLabel(label(vnd), { exact: true });
      await box(P1).check();
      await box(P2).check();
      await seller.getByRole("button", { name: "Lưu mức giá" }).click();
      await expect(seller.locator("form").getByRole("status")).toHaveText("Đã lưu mức giá.");

      // Khách thấy cả hai mức.
      const customer = await sellerCtx.newPage();
      await customer.goto(`/quan/${ids.shop}`);
      const tiers = customer.getByRole("group", { name: "Mức giá suất" }).getByRole("button");
      await expect(tiers).toHaveCount(2);
      await expect(tiers.nth(0)).toHaveText(priceText(P1));
      await expect(tiers.nth(1)).toHaveText(priceText(P2));
      await page.reload();
      await expect(
        page.locator(`[data-price-tier-id="${tierP1.id}"]`).getByText("1 quán đang dùng"),
      ).toBeVisible();

      // Quản trị ẩn P1 (có bước xác nhận).
      await page.getByRole("button", { name: `Ẩn mức ${label(P1)}` }).click();
      await expect(page.getByText(/1 quán đang dùng sẽ bị bỏ mức này/)).toBeVisible();
      const confirm = page.getByRole("button", { name: `Xác nhận ẩn mức ${label(P1)}` });
      await expectTouchSize(confirm);
      await confirm.click();
      await expect(page.getByRole("heading", { name: label(P1), exact: true })).toHaveCount(0);
      await expect
        .poll(async () => (await prisma!.priceTier.findUniqueOrThrow({ where: { id: tierP1.id } })).deletedAt)
        .not.toBeNull();

      // Khách không còn mức P1.
      await customer.reload();
      await expect(tiers).toHaveCount(1);
      await expect(tiers.nth(0)).toHaveText(priceText(P2));

      // Quán không còn ô tick P1; mức còn lại vẫn tick.
      await seller.reload();
      await expect(box(P1)).toHaveCount(0);
      await expect(box(P2)).toBeChecked();
      const ticks = await prisma!.shopPriceTier.findMany({
        where: { shopId: ids.shop, deletedAt: null },
        select: { priceVnd: true },
      });
      expect(ticks.map((t) => t.priceVnd)).toEqual([P2]);
    } finally {
      await sellerCtx.close();
    }
  });
});
