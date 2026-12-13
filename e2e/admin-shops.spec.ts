import { randomBytes } from "node:crypto";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";

const PASSWORD = "mat-khau-thu-nghiem-1";

/* ---------- Không cần database ---------- */

test.describe("chặn route quản lý quán khi chưa đăng nhập", () => {
  test("các route /admin/quan/* chuyển về /dang-nhap", async ({ page }) => {
    for (const path of ["/admin", "/admin/quan", "/admin/quan/them", "/admin/quan/khong-ton-tai/sua"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/dang-nhap$/);
      await expect(page.getByRole("heading", { name: "Đăng nhập" })).toBeVisible();
    }
  });
});

/* ---------- Cần database (bỏ qua nếu không có DATABASE_URL) ---------- */

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const createdAccounts: string[] = [];
const createdUsernames: string[] = [];
const createdShopIds: string[] = [];
const createdShopSlugs: string[] = [];

function unique(prefix: string): string {
  return `${prefix}-${randomBytes(4).toString("hex")}`;
}

async function createAccount(role: Role): Promise<{ id: string; username: string }> {
  if (!prisma) throw new Error("no database");
  let shopId: string | null = null;
  if (role === Role.SELLER) {
    const slug = unique("e2e-seller-shop");
    const shop = await prisma.shop.create({ data: { slug, name: `Quán ${slug}` } });
    createdShopIds.push(shop.id);
    shopId = shop.id;
  }
  const username = unique(role === Role.ADMIN ? "e2e-admin-shop" : "e2e-seller-acc");
  const account = await prisma.account.create({
    data: {
      username,
      displayName: `Tài khoản ${username}`,
      passwordHash: await hashPassword(PASSWORD, 4),
      role,
      isLocked: false,
      shopId,
    },
  });
  createdAccounts.push(account.id);
  createdUsernames.push(username);
  return { id: account.id, username };
}

async function login(page: Page, username: string) {
  await page.goto("/dang-nhap");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu").fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
}

async function assertNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
}

test.describe("admin quản lý quán (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.account.deleteMany({ where: { id: { in: createdAccounts } } });
    if (createdShopSlugs.length > 0) {
      await prisma.shop.deleteMany({ where: { slug: { in: createdShopSlugs } } });
    }
    if (createdShopIds.length > 0) {
      await prisma.shop.deleteMany({ where: { id: { in: createdShopIds } } });
    }
    await prisma.loginAttempt.deleteMany({ where: { identifier: { in: createdUsernames } } });
    await prisma.$disconnect();
  });

  test("chỉ ADMIN truy cập /admin/quan và /admin/quan/them", async ({ page }) => {
    const seller = await createAccount(Role.SELLER);
    await login(page, seller.username);
    await expect(page).toHaveURL(/\/quan\/mon$/);

    await page.goto("/admin/quan");
    await expect(page).toHaveURL(/\/quan\/mon$/);

    await page.goto("/admin/quan/them");
    await expect(page).toHaveURL(/\/quan\/mon$/);
  });

  test("admin tạo quán (ảnh trống, chọn chủ đề), sửa, tạm khóa và mở khóa trên màn 360px", async ({
    page,
  }) => {
    const admin = await createAccount(Role.ADMIN);
    await login(page, admin.username);
    await expect(page).toHaveURL(/\/admin\/quan$/);
    expect(page.viewportSize()?.width).toBe(360);

    // Kiểm tra menu điều hướng mobile-first có đủ 4 liên kết và nút >= 44px.
    const nav = page.getByRole("navigation", { name: "Điều hướng quản trị" });
    for (const label of ["Quán", "Tài khoản quán", "Điểm giao", "Khung giờ"]) {
      const link = nav.getByRole("link", { name: label, exact: true });
      await expect(link).toBeVisible();
      const box = await link.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    const addButton = page.getByRole("link", { name: "Thêm quán mới" });
    await expect(addButton).toBeVisible();
    expect((await addButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await assertNoHorizontalOverflow(page);

    // 1. Tạo quán mới (để trống trường ảnh quán, chọn chủ đề Xanh lá).
    await addButton.click();
    await expect(page).toHaveURL(/\/admin\/quan\/them$/);
    await page.waitForLoadState("networkidle");
    await assertNoHorizontalOverflow(page);

    // Kiểm tra mỗi chủ đề đều có màu swatch hiển thị (không bị trong suốt).
    const themeIds = ["default", "emerald", "crimson", "ocean", "slate"];
    await expect(page.locator("[data-theme-swatch]")).toHaveCount(themeIds.length);
    for (const themeId of themeIds) {
      const swatch = page.locator(`[data-theme-swatch="${themeId}"]`);
      await expect(swatch).toBeVisible();
      const bgColor = await swatch.evaluate(
        (el) => window.getComputedStyle(el).backgroundColor,
      );
      expect(bgColor, `theme swatch ${themeId}`).not.toBe("rgba(0, 0, 0, 0)");
      expect(bgColor, `theme swatch ${themeId}`).not.toBe("transparent");
      expect(bgColor, `theme swatch ${themeId}`).toMatch(/^rgba?\(/);
    }

    const slug = unique("e2e-quan-moi");
    createdShopSlugs.push(slug);
    const initialName = `Cơm Tấm ${slug}`;

    await page.getByLabel(/Tên quán/).fill(initialName);
    await page.getByLabel(/Đường dẫn/).fill(slug);
    await page.getByLabel(/Mô tả ngắn/).fill("Cơm tấm sườn bì chả nóng hổi");
    await page.getByLabel(/Ảnh quán/).fill("");
    await page.getByLabel(/Xanh lá/).check();
    await page.getByLabel(/Số điện thoại/).fill("0912345678");
    await page.getByLabel(/Địa chỉ/).fill("Khu dịch vụ Nội Bài");

    const createSubmit = page.getByRole("button", { name: "Tạo quán" });
    expect((await createSubmit.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await createSubmit.click();

    await expect(page).toHaveURL(/\/admin\/quan$/);
    const card = page.locator(`li[data-shop-slug="${slug}"]`);
    await expect(card).toBeVisible();
    await expect(card).toContainText(initialName);
    await expect(card).toContainText("Đang hoạt động");
    await expect(card).toContainText("Chủ đề: Xanh lá");
    await assertNoHorizontalOverflow(page);

    const createdInDb = await prisma!.shop.findUnique({ where: { slug } });
    expect(createdInDb).not.toBeNull();
    expect(createdInDb?.imageUrl).toBeNull();
    expect(createdInDb?.theme).toBe("emerald");

    // 2. Sửa quán (đổi tên + chủ đề sang Đỏ ấm, vẫn để trống ảnh).
    const editLink = card.getByRole("link", { name: "Sửa" });
    expect((await editLink.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await editLink.click();

    await expect(page).toHaveURL(new RegExp(`/admin/quan/${createdInDb!.id}/sua$`));
    await page.waitForLoadState("networkidle");
    await assertNoHorizontalOverflow(page);

    const updatedName = `Bún Phở ${slug}`;
    await page.getByLabel(/Tên quán/).fill(updatedName);
    await page.getByLabel(/Đỏ ấm/).check();

    const saveButton = page.getByRole("button", { name: "Lưu thay đổi" });
    expect((await saveButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await saveButton.click();

    await expect(page).toHaveURL(/\/admin\/quan$/);
    await expect(card).toContainText(updatedName);
    await expect(card).toContainText("Chủ đề: Đỏ ấm");

    // 3. Tạm khóa và mở khóa quán.
    const lockButton = card.getByRole("button", { name: "Tạm khóa" });
    expect((await lockButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await lockButton.click();

    await expect(card).toContainText("Đang tạm khóa");
    const lockedInDb = await prisma!.shop.findUnique({ where: { slug } });
    expect(lockedInDb?.isLocked).toBe(true);

    const unlockButton = card.getByRole("button", { name: "Mở khóa" });
    expect((await unlockButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await unlockButton.click();

    await expect(card).toContainText("Đang hoạt động");
    const unlockedInDb = await prisma!.shop.findUnique({ where: { slug } });
    expect(unlockedInDb?.isLocked).toBe(false);

    // 4. Tạm khóa quán đã bị xóa hiển thị thông báo lỗi tiếng Việt.
    await prisma!.shop.delete({ where: { id: createdInDb!.id } });
    await card.getByRole("button", { name: "Tạm khóa" }).click();
    await expect(page).toHaveURL(/\/admin\/quan\?loi=/);
    const alert = page.getByRole("alert").filter({ hasText: "Không tìm thấy quán." });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Không tìm thấy quán.");
  });
});
