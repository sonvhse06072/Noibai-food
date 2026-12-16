import { randomBytes } from "node:crypto";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";

const ADMIN_PASSWORD = "mat-khau-admin-thu-1";

/* ---------- Không cần database ---------- */

test.describe("chặn route tài khoản quán khi chưa đăng nhập", () => {
  test("các route /admin/tai-khoan/* chuyển về /dang-nhap", async ({ page }) => {
    for (const path of [
      "/admin/tai-khoan",
      "/admin/tai-khoan/them",
      "/admin/tai-khoan/khong-ton-tai/dat-lai-mat-khau",
    ]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/dang-nhap$/);
      await expect(
        page.getByRole("heading", { name: "Đăng nhập" }),
      ).toBeVisible();
    }
  });
});

/* ---------- Cần database (bỏ qua nếu không có DATABASE_URL) ---------- */

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const createdAccountIds: string[] = [];
const createdUsernames: string[] = [];
const createdShopIds: string[] = [];
const createdShopSlugs: string[] = [];

function unique(prefix: string): string {
  return `${prefix}-${randomBytes(4).toString("hex")}`;
}

async function createSeedAccount(
  role: Role,
): Promise<{ id: string; username: string }> {
  if (!prisma) throw new Error("no database");
  let shopId: string | null = null;
  if (role === Role.SELLER) {
    const slug = unique("e2e-acc-seller-shop");
    const shop = await prisma.shop.create({
      data: { slug, name: `Quán ${slug}` },
    });
    createdShopIds.push(shop.id);
    shopId = shop.id;
  }
  const username = unique(
    role === Role.ADMIN ? "e2e-admin-acc" : "e2e-seller-only",
  );
  const account = await prisma.account.create({
    data: {
      username,
      displayName: `Tài khoản ${username}`,
      passwordHash: await hashPassword(ADMIN_PASSWORD, 4),
      role,
      isLocked: false,
      shopId,
    },
  });
  createdAccountIds.push(account.id);
  createdUsernames.push(username);
  return { id: account.id, username };
}

async function login(page: Page, username: string, password: string) {
  await page.goto("/dang-nhap");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu").fill(password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
}

async function assertNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
}

test.describe("admin quản lý tài khoản quán (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.afterAll(async () => {
    if (!prisma) return;
    if (createdUsernames.length > 0) {
      await prisma.account.deleteMany({
        where: { username: { in: createdUsernames } },
      });
      await prisma.loginAttempt.deleteMany({
        where: { identifier: { in: createdUsernames } },
      });
    }
    if (createdAccountIds.length > 0) {
      await prisma.account.deleteMany({
        where: { id: { in: createdAccountIds } },
      });
    }
    if (createdShopSlugs.length > 0) {
      await prisma.shop.deleteMany({
        where: { slug: { in: createdShopSlugs } },
      });
    }
    if (createdShopIds.length > 0) {
      await prisma.shop.deleteMany({ where: { id: { in: createdShopIds } } });
    }
    await prisma.$disconnect();
  });

  test("chỉ ADMIN truy cập /admin/tai-khoan và /admin/tai-khoan/them", async ({
    page,
  }) => {
    const seller = await createSeedAccount(Role.SELLER);
    await login(page, seller.username, ADMIN_PASSWORD);
    await expect(page).toHaveURL(/\/quan\/mon$/);

    await page.goto("/admin/tai-khoan");
    await expect(page).toHaveURL(/\/quan\/mon$/);

    await page.goto("/admin/tai-khoan/them");
    await expect(page).toHaveURL(/\/quan\/mon$/);
  });

  test("?loi= chỉ nhận mã cố định: chữ tùy ý không hiện, mã hợp lệ hiện câu tiếng Việt", async ({
    page,
  }) => {
    const admin = await createSeedAccount(Role.ADMIN);
    await login(page, admin.username, ADMIN_PASSWORD);
    await expect(page).toHaveURL(/\/admin\/quan$/);

    const forged = "Mật khẩu mới của quán là 123456";
    for (const bad of [forged, "toString", "__proto__"]) {
      const res = await page.goto(
        `/admin/tai-khoan?loi=${encodeURIComponent(bad)}`,
      );
      expect(res?.status()).toBe(200);
      await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
    }
    await expect(page.getByText(forged)).toHaveCount(0);

    await page.goto("/admin/tai-khoan?loi=khong-tim-thay");
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Không tìm thấy tài khoản quán." }),
    ).toBeVisible();
  });

  test("admin tạo quán + tài khoản, quán đăng nhập /quan, đặt lại mật khẩu hủy phiên cũ, khóa/mở tài khoản trên 360px", async ({
    page,
    browser,
  }) => {
    const admin = await createSeedAccount(Role.ADMIN);
    test.slow();
    await login(page, admin.username, ADMIN_PASSWORD);
    await expect(page).toHaveURL(/\/admin\/quan$/);
    expect(page.viewportSize()?.width).toBe(360);

    // 1. Admin tạo quán mới.
    await page.getByRole("link", { name: "Thêm quán mới" }).click();
    await expect(page).toHaveURL(/\/admin\/quan\/them$/);
    await page.waitForLoadState("networkidle");

    const shopSlug = unique("e2e-quan-tk");
    createdShopSlugs.push(shopSlug);
    const shopName = `Phở Nội Bài ${shopSlug}`;

    await page.getByLabel(/Tên quán/).fill(shopName);
    await page.getByLabel(/Đường dẫn/).fill(shopSlug);
    await page.getByRole("button", { name: "Tạo quán" }).click();
    await expect(page).toHaveURL(/\/admin\/quan$/);

    const shopInDb = await prisma!.shop.findUnique({
      where: { slug: shopSlug },
    });
    expect(shopInDb).not.toBeNull();

    // 2. Admin sang trang Tài khoản quán và tạo tài khoản cho quán vừa tạo.
    await page
      .getByRole("navigation", { name: "Điều hướng quản trị" })
      .getByRole("link", { name: "Tài khoản quán", exact: true })
      .click();
    await expect(page).toHaveURL(/\/admin\/tai-khoan$/);
    await assertNoHorizontalOverflow(page);

    const createLink = page.getByRole("link", { name: "Tạo tài khoản mới" });
    await expect(createLink).toBeVisible();
    expect((await createLink.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(
      44,
    );
    await createLink.click();

    await expect(page).toHaveURL(/\/admin\/tai-khoan\/them$/);
    await page.waitForLoadState("networkidle");
    await assertNoHorizontalOverflow(page);

    const sellerUsername = unique("e2e-chu-quan");
    createdUsernames.push(sellerUsername);
    const sellerDisplayName = `Chủ quán ${shopSlug}`;
    const initialPassword = "MatKhauBanDau-01";
    const newPassword = "MatKhauSauReset-02";

    await page.getByLabel(/^Quán/).selectOption(shopInDb!.id);
    await page.getByLabel(/Tên hiển thị/).fill(sellerDisplayName);
    await page.getByLabel(/Tên đăng nhập/).fill(sellerUsername);
    await page.getByLabel(/^Mật khẩu/).fill(initialPassword);
    await page.getByLabel(/Nhập lại mật khẩu/).fill(initialPassword);

    const createSubmit = page.getByRole("button", { name: "Tạo tài khoản" });
    expect(
      (await createSubmit.boundingBox())?.height ?? 0,
    ).toBeGreaterThanOrEqual(44);
    await createSubmit.click();

    await expect(page).toHaveURL(/\/admin\/tai-khoan\?tb=created$/);
    await assertNoHorizontalOverflow(page);

    const card = page.locator(`li[data-account-username="${sellerUsername}"]`);
    await expect(card).toBeVisible();
    await expect(card).toContainText(sellerDisplayName);
    await expect(card).toContainText(shopName);
    await expect(card).toContainText("Đang hoạt động");

    // Kiểm tra mật khẩu trong DB đã được băm bcrypt, không lưu thô.
    const sellerInDb = await prisma!.account.findUnique({
      where: { username: sellerUsername },
    });
    expect(sellerInDb).not.toBeNull();
    expect(sellerInDb!.passwordHash).not.toBe(initialPassword);
    expect(sellerInDb!.passwordHash).toMatch(/^\$2[aby]\$/);

    // 3. Quán đăng nhập vào /quan trong phiên trình duyệt riêng.
    const sellerContext = await browser.newContext({
      viewport: { width: 360, height: 740 },
    });
    const sellerPage = await sellerContext.newPage();

    try {
      await login(sellerPage, sellerUsername, initialPassword);
      await expect(sellerPage).toHaveURL(/\/quan\/mon$/);
      await expect(
        sellerPage.getByRole("heading", {
          name: `Xin chào, ${sellerDisplayName}`,
        }),
      ).toBeVisible();

      // 4. Admin đặt lại mật khẩu -> phiên cũ bị hủy, mật khẩu cũ hỏng, mới dùng được.
      const resetLink = card.getByRole("link", { name: "Đặt lại mật khẩu" });
      expect(
        (await resetLink.boundingBox())?.height ?? 0,
      ).toBeGreaterThanOrEqual(44);
      await resetLink.click();

      await expect(page).toHaveURL(
        new RegExp(`/admin/tai-khoan/${sellerInDb!.id}/dat-lai-mat-khau$`),
      );
      await page.waitForLoadState("networkidle");
      await assertNoHorizontalOverflow(page);

      await page.getByLabel(/^Mật khẩu mới/).fill(newPassword);
      await page.getByLabel(/Nhập lại mật khẩu mới/).fill(newPassword);

      // Chờ giá trị đã nằm trong ô (sau hydrate) trước khi gửi form.
      await expect(page.getByLabel(/^Mật khẩu mới/)).toHaveValue(newPassword);
      await expect(page.getByLabel(/Nhập lại mật khẩu mới/)).toHaveValue(newPassword);
      const resetSubmit = page.getByRole("button", { name: "Lưu mật khẩu mới" });
      expect(
        (await resetSubmit.boundingBox())?.height ?? 0,
      ).toBeGreaterThanOrEqual(44);
      await resetSubmit.click();

      await expect(page).toHaveURL(/\/admin\/tai-khoan\?tb=reset$/);
      expect(
        await prisma!.session.count({ where: { accountId: sellerInDb!.id } }),
      ).toBe(0);

      // Phiên đang mở của quán bị đăng xuất ngay khi tải lại.
      await sellerPage.reload();
      await expect(sellerPage).toHaveURL(/\/dang-nhap$/);

      // Mật khẩu cũ không đăng nhập được.
      await login(sellerPage, sellerUsername, initialPassword);
      await expect(sellerPage.locator("form [role=alert]")).toContainText(
        "không đúng",
      );
      await expect(sellerPage).toHaveURL(/\/dang-nhap$/);

      // Mật khẩu mới đăng nhập thành công vào /quan.
      await login(sellerPage, sellerUsername, newPassword);
      await expect(sellerPage).toHaveURL(/\/quan\/mon$/);

      // 5. Admin khóa tài khoản -> hủy hiệu lực phiên và không đăng nhập được.
      const lockButton = card.getByRole("button", { name: "Khóa tài khoản" });
      expect(
        (await lockButton.boundingBox())?.height ?? 0,
      ).toBeGreaterThanOrEqual(44);
      await lockButton.click();

      await expect(page).toHaveURL(/\/admin\/tai-khoan\?tb=locked$/);
      await expect(card).toContainText("Đang bị khóa");
      expect(
        await prisma!.session.count({ where: { accountId: sellerInDb!.id } }),
      ).toBe(0);

      // Phiên đang mở của quán bị hủy.
      await sellerPage.reload();
      await expect(sellerPage).toHaveURL(/\/dang-nhap$/);

      // Đăng nhập lại với mật khẩu đúng vẫn bị chặn vì tài khoản bị khóa.
      await login(sellerPage, sellerUsername, newPassword);
      await expect(sellerPage.locator("form [role=alert]")).toContainText(
        "bị khóa",
      );
      await expect(sellerPage).toHaveURL(/\/dang-nhap$/);

      // 6. Admin mở khóa -> quán đăng nhập lại được.
      const unlockButton = card.getByRole("button", { name: "Mở khóa" });
      expect(
        (await unlockButton.boundingBox())?.height ?? 0,
      ).toBeGreaterThanOrEqual(44);
      await unlockButton.click();

      await expect(page).toHaveURL(/\/admin\/tai-khoan\?tb=unlocked$/);
      await expect(card).toContainText("Đang hoạt động");

      await login(sellerPage, sellerUsername, newPassword);
      await expect(sellerPage).toHaveURL(/\/quan\/mon$/);
    } finally {
      await sellerContext.close();
    }
  });
});
