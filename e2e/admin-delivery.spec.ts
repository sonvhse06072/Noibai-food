import { randomBytes } from "node:crypto";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";

const PASSWORD = "mat-khau-thu-nghiem-1";

/* ---------- Không cần database ---------- */

test.describe("chặn route điểm giao khi chưa đăng nhập", () => {
  test("các route /admin/diem-giao/* chuyển về /dang-nhap", async ({ page }) => {
    for (const path of [
      "/admin/diem-giao",
      "/admin/diem-giao/them",
      "/admin/diem-giao/khong-ton-tai/sua",
    ]) {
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
const createdPointNames: string[] = [];

function unique(prefix: string): string {
  return `${prefix}-${randomBytes(4).toString("hex")}`;
}

async function createAccount(role: Role): Promise<{ id: string; username: string }> {
  if (!prisma) throw new Error("no database");
  let shopId: string | null = null;
  if (role === Role.SELLER) {
    const slug = unique("e2e-dp-seller-shop");
    const shop = await prisma.shop.create({ data: { slug, name: `Quán ${slug}` } });
    createdShopIds.push(shop.id);
    shopId = shop.id;
  }
  const username = unique(role === Role.ADMIN ? "e2e-admin-dp" : "e2e-seller-dp");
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

async function getOrderedPointNames(page: Page): Promise<string[]> {
  return page
    .locator("li[data-delivery-point-name]")
    .evaluateAll((els) =>
      els
        .map((el) => el.getAttribute("data-delivery-point-name"))
        .filter((name): name is string => Boolean(name)),
    );
}

test.describe("admin quản lý điểm giao (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.afterAll(async () => {
    if (!prisma) return;
    if (createdPointNames.length > 0) {
      await prisma.deliveryPoint.deleteMany({
        where: { name: { in: createdPointNames } },
      });
    }
    await prisma.account.deleteMany({ where: { id: { in: createdAccounts } } });
    if (createdShopIds.length > 0) {
      await prisma.shop.deleteMany({ where: { id: { in: createdShopIds } } });
    }
    await prisma.loginAttempt.deleteMany({
      where: { identifier: { in: createdUsernames } },
    });
    await prisma.$disconnect();
  });

  test("chỉ ADMIN truy cập /admin/diem-giao và /admin/diem-giao/them", async ({
    page,
  }) => {
    const seller = await createAccount(Role.SELLER);
    await login(page, seller.username);
    await expect(page).toHaveURL(/\/quan\/mon$/);

    await page.goto("/admin/diem-giao");
    await expect(page).toHaveURL(/\/quan\/mon$/);

    await page.goto("/admin/diem-giao/them");
    await expect(page).toHaveURL(/\/quan\/mon$/);
  });

  test("admin thêm, sửa, ẩn/hiện và đổi thứ tự điểm giao trên màn 360px", async ({
    page,
  }) => {
    const admin = await createAccount(Role.ADMIN);
    await login(page, admin.username);
    await expect(page).toHaveURL(/\/admin\/quan$/);
    expect(page.viewportSize()?.width).toBe(360);

    await page
      .getByRole("navigation", { name: "Điều hướng quản trị" })
      .getByRole("link", { name: "Điểm giao", exact: true })
      .click();
    await expect(page).toHaveURL(/\/admin\/diem-giao$/);
    await page.waitForLoadState("networkidle");
    await assertNoHorizontalOverflow(page);

    const addButton = page.getByRole("link", { name: "Thêm điểm giao" });
    await expect(addButton).toBeVisible();
    expect((await addButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

    // 1. Thêm hai điểm giao mới của riêng test này.
    const point1Name = unique("E2E Điểm A");
    const point2Name = unique("E2E Điểm B");
    const point1UpdatedName = unique("E2E Điểm A Mới");
    createdPointNames.push(point1Name, point2Name, point1UpdatedName);

    await addButton.click();
    await expect(page).toHaveURL(/\/admin\/diem-giao\/them$/);
    await page.waitForLoadState("networkidle");
    await assertNoHorizontalOverflow(page);

    await page.getByLabel(/Tên điểm giao/).fill(point1Name);
    await page.getByLabel(/Mô tả/).fill("Cổng kiểm soát A");
    const createBtn = page.getByRole("button", { name: "Tạo điểm giao" });
    expect((await createBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await createBtn.click();

    await expect(page).toHaveURL(/\/admin\/diem-giao$/);
    const card1 = page.locator(`li[data-delivery-point-name="${point1Name}"]`);
    await expect(card1).toBeVisible();
    await expect(card1).toContainText("Đang hiển thị");

    await page.getByRole("link", { name: "Thêm điểm giao" }).click();
    await expect(page).toHaveURL(/\/admin\/diem-giao\/them$/);
    await page.getByLabel(/Tên điểm giao/).fill(point2Name);
    await page.getByLabel(/Mô tả/).fill("Sảnh đến B");
    await page.getByRole("button", { name: "Tạo điểm giao" }).click();

    await expect(page).toHaveURL(/\/admin\/diem-giao$/);
    const card2 = page.locator(`li[data-delivery-point-name="${point2Name}"]`);
    await expect(card2).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // 2. Sửa điểm giao đầu tiên.
    const editLink = card1.getByRole("link", { name: `Sửa ${point1Name}` });
    expect((await editLink.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await editLink.click();

    const point1InDb = await prisma!.deliveryPoint.findUnique({
      where: { name: point1Name },
    });
    expect(point1InDb).not.toBeNull();
    await expect(page).toHaveURL(
      new RegExp(`/admin/diem-giao/${point1InDb!.id}/sua$`),
    );
    await page.waitForLoadState("networkidle");
    await assertNoHorizontalOverflow(page);

    await page.getByLabel(/Tên điểm giao/).fill(point1UpdatedName);
    await page.getByLabel(/Mô tả/).fill("Đã cập nhật vị trí");
    const saveBtn = page.getByRole("button", { name: "Lưu thay đổi" });
    expect((await saveBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await saveBtn.click();

    await expect(page).toHaveURL(/\/admin\/diem-giao$/);
    const updatedCard1 = page.locator(
      `li[data-delivery-point-name="${point1UpdatedName}"]`,
    );
    await expect(updatedCard1).toBeVisible();
    await expect(updatedCard1).toContainText("Đã cập nhật vị trí");

    // 3. Đổi thứ tự: chỉ kiểm tra thứ tự tương đối giữa 2 điểm của test này.
    const orderBefore = await getOrderedPointNames(page);
    expect(orderBefore.indexOf(point1UpdatedName)).toBeLessThan(
      orderBefore.indexOf(point2Name),
    );

    await page.waitForLoadState("networkidle");
    const moveUpBtn = card2.getByRole("button", { name: `Đưa ${point2Name} lên` });
    await expect(moveUpBtn).toBeEnabled();
    expect((await moveUpBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await moveUpBtn.click();

    await expect
      .poll(async () => {
        const names = await getOrderedPointNames(page);
        return names.indexOf(point2Name) < names.indexOf(point1UpdatedName);
      })
      .toBe(true);

    // 4. Ẩn và hiện lại điểm giao.
    const hideBtn = updatedCard1.getByRole("button", {
      name: `Ẩn ${point1UpdatedName}`,
    });
    expect((await hideBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await hideBtn.click();

    await expect(updatedCard1).toContainText("Đang ẩn");
    const hiddenInDb = await prisma!.deliveryPoint.findUnique({
      where: { name: point1UpdatedName },
    });
    expect(hiddenInDb?.isHidden).toBe(true);

    const showBtn = updatedCard1.getByRole("button", {
      name: `Hiện lại ${point1UpdatedName}`,
    });
    expect((await showBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await showBtn.click();

    await expect(updatedCard1).toContainText("Đang hiển thị");
    const shownInDb = await prisma!.deliveryPoint.findUnique({
      where: { name: point1UpdatedName },
    });
    expect(shownInDb?.isHidden).toBe(false);

    // 5. Mã lỗi cố định trên URL: mã lạ không hiển thị cảnh báo, mã hợp lệ hiển thị đúng thông điệp.
    await page.goto("/admin/diem-giao?loi=thong-bao-gia-mao");
    await expect(
      page.getByRole("alert").filter({ hasText: "thong-bao-gia-mao" }),
    ).toHaveCount(0);
    const forged = "Điểm giao đã đóng, gọi 0900000000";
    await page.goto(`/admin/diem-giao?loi=${encodeURIComponent(forged)}`);
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
    await expect(page.getByText(forged)).toHaveCount(0);

    await page.goto("/admin/diem-giao?loi=da-thay-doi");
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Danh sách điểm giao vừa thay đổi, vui lòng thử lại." }),
    ).toBeVisible();
  });
});
