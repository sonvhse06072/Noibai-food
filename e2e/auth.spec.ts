import { randomBytes } from "node:crypto";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";
import { loginAttemptWhereForUser } from "../src/lib/auth/ratelimit";

const PASSWORD = "mat-khau-thu-nghiem-1";

/* ---------- Không cần database ---------- */

test.describe("chặn route khi chưa đăng nhập", () => {
  for (const path of ["/admin", "/quan"]) {
    test(`${path} chuyển về /dang-nhap`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/dang-nhap$/);
      await expect(page.getByRole("heading", { name: "Đăng nhập" })).toBeVisible();
    });
  }

  test("không có route tự đăng ký", async ({ page, request }) => {
    for (const path of ["/dang-ky", "/dang-ky/", "/register", "/signup"]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
    }
    for (const path of ["/api/dang-ky", "/api/register", "/api/signup"]) {
      const res = await request.post(path, { data: {} });
      expect(res.status(), path).toBe(404);
    }
    await page.goto("/dang-nhap");
    await expect(page.getByRole("link")).toHaveCount(0);
  });

  test("360px: nút cao ≥44px, không kéo ngang, chữ tiếng Việt", async ({ page }) => {
    await page.goto("/dang-nhap");
    expect(page.viewportSize()?.width).toBe(360);

    await expect(page.getByLabel("Tên đăng nhập")).toBeVisible();
    await expect(page.getByLabel("Mật khẩu")).toBeVisible();
    const button = page.getByRole("button", { name: "Đăng nhập" });
    await expect(button).toBeVisible();

    for (const el of [button, page.getByLabel("Tên đăng nhập"), page.getByLabel("Mật khẩu")]) {
      const box = await el.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });
});

/* ---------- Cần database (bỏ qua nếu không có DATABASE_URL) ---------- */

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const createdAccounts: string[] = [];
const createdUsernames: string[] = [];
const createdShops: string[] = [];

function unique(prefix: string): string {
  return `${prefix}-${randomBytes(4).toString("hex")}`;
}

async function createAccount(opts: {
  role: Role;
  locked?: boolean;
  shopLocked?: boolean;
  withShop?: boolean;
}): Promise<{ id: string; username: string; shopId: string | null }> {
  if (!prisma) throw new Error("no database");
  let shopId: string | null = null;
  if (opts.role === Role.SELLER) {
    const slug = unique("e2e-quan");
    const shop = await prisma.shop.create({
      data: { slug, name: `Quán ${slug}`, isLocked: opts.shopLocked ?? false },
    });
    createdShops.push(shop.id);
    shopId = shop.id;
  }
  const username = unique(opts.role === Role.ADMIN ? "e2e-admin" : "e2e-quan");
  const account = await prisma.account.create({
    data: {
      username,
      displayName: `Tài khoản ${username}`,
      passwordHash: await hashPassword(PASSWORD, 4),
      role: opts.role,
      isLocked: opts.locked ?? false,
      shopId,
    },
  });
  createdAccounts.push(account.id);
  createdUsernames.push(username);
  return { id: account.id, username, shopId };
}

async function login(page: Page, username: string, password = PASSWORD) {
  await page.goto("/dang-nhap");
  // Chờ trang tải xong (hydrate) trước khi điền form để không mất dữ liệu nhập.
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu").fill(password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
}

test.describe("đăng nhập (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.account.deleteMany({ where: { id: { in: createdAccounts } } });
    await prisma.shop.deleteMany({ where: { id: { in: createdShops } } });
    for (const username of createdUsernames) {
      await prisma.loginAttempt.deleteMany({ where: loginAttemptWhereForUser(username) });
    }
    await prisma.$disconnect();
  });

  test("quán đăng nhập vào /quan, đăng xuất rồi bị chặn lại", async ({ page }) => {
    const seller = await createAccount({ role: Role.SELLER });
    await login(page, seller.username);
    await expect(page).toHaveURL(/\/quan\/mon$/);
    await expect(page.getByRole("heading", { name: /Xin chào/ })).toBeVisible();

    const logout = page.getByRole("button", { name: "Đăng xuất" });
    const box = await logout.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    ).toBe(false);

    await logout.click();
    await expect(page).toHaveURL(/\/dang-nhap$/);
    await page.goto("/quan");
    await expect(page).toHaveURL(/\/dang-nhap$/);
  });

  test("quán không vào được /admin", async ({ page }) => {
    const seller = await createAccount({ role: Role.SELLER });
    await login(page, seller.username);
    await expect(page).toHaveURL(/\/quan\/mon$/);
    await page.goto("/admin");
    await expect(page).not.toHaveURL(/\/admin/);
    await expect(page).toHaveURL(/\/quan\/mon$/);
  });

  test("quản trị đăng nhập vào /admin, không vào được /quan", async ({ page }) => {
    const admin = await createAccount({ role: Role.ADMIN });
    await login(page, admin.username);
    await expect(page).toHaveURL(/\/admin\/quan$/);
    await page.goto("/quan");
    await expect(page).toHaveURL(/\/admin\/quan$/);
  });

  test("sai mật khẩu báo lỗi chung", async ({ page }) => {
    const seller = await createAccount({ role: Role.SELLER });
    await login(page, seller.username, "sai-mat-khau");
    await expect(page.locator("form [role=alert]")).toContainText("không đúng");
    await expect(page).toHaveURL(/\/dang-nhap$/);
  });

  test("tài khoản bị khóa không đăng nhập được", async ({ page }) => {
    const seller = await createAccount({ role: Role.SELLER, locked: true });
    await login(page, seller.username);
    await expect(page.locator("form [role=alert]")).toContainText("bị khóa");
    await expect(page).toHaveURL(/\/dang-nhap$/);
    await page.goto("/quan");
    await expect(page).toHaveURL(/\/dang-nhap$/);
  });

  test("đang đăng nhập mà bị khóa thì lần tải trang kế tiếp bị đăng xuất", async ({ page }) => {
    const seller = await createAccount({ role: Role.SELLER });
    await login(page, seller.username);
    await expect(page).toHaveURL(/\/quan\/mon$/);

    await prisma!.account.update({ where: { id: seller.id }, data: { isLocked: true } });

    await page.reload();
    await expect(page).toHaveURL(/\/dang-nhap$/);
    await page.goto("/quan");
    await expect(page).toHaveURL(/\/dang-nhap$/);
    expect(await prisma!.session.count({ where: { accountId: seller.id } })).toBe(0);
  });

  test("quán bị khóa thì tài khoản quán không đăng nhập được, mở khóa thì vào lại", async ({ page }) => {
    const seller = await createAccount({ role: Role.SELLER, shopLocked: true });
    await login(page, seller.username);
    await expect(page.locator("form [role=alert]")).toContainText(
      "Quán đang tạm khóa. Liên hệ quản trị.",
    );
    await expect(page).toHaveURL(/\/dang-nhap$/);

    await prisma!.shop.update({ where: { id: seller.shopId! }, data: { isLocked: false } });
    await login(page, seller.username);
    await expect(page).toHaveURL(/\/quan\/mon$/);
    const account = await prisma!.account.findUniqueOrThrow({ where: { id: seller.id } });
    expect(account.isLocked).toBe(false);
  });

  test("đang đăng nhập mà quán bị khóa thì lần tải trang kế tiếp bị đăng xuất", async ({ page }) => {
    const seller = await createAccount({ role: Role.SELLER });
    await login(page, seller.username);
    await expect(page).toHaveURL(/\/quan\/mon$/);

    await prisma!.shop.update({ where: { id: seller.shopId! }, data: { isLocked: true } });

    await page.reload();
    await expect(page).toHaveURL(/\/dang-nhap$/);
    expect(await prisma!.session.count({ where: { accountId: seller.id } })).toBe(0);
    const account = await prisma!.account.findUniqueOrThrow({ where: { id: seller.id } });
    expect(account.isLocked).toBe(false);
  });

  test("sai mật khẩu 5 lần thì báo chặn tạm", async ({ page }) => {
    const seller = await createAccount({ role: Role.SELLER });
    for (let i = 0; i < 5; i++) {
      await login(page, seller.username, `sai-${i}`);
      await expect(page.locator("form [role=alert]")).toBeVisible();
    }
    await expect(page.locator("form [role=alert]")).toContainText("tạm thời bị chặn");

    // Đúng mật khẩu cũng không vào được trong lúc bị chặn.
    await login(page, seller.username);
    await expect(page.locator("form [role=alert]")).toContainText("tạm thời bị chặn");
    await expect(page).toHaveURL(/\/dang-nhap$/);
  });
});
