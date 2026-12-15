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

const createdCategoryNames: string[] = [];

function unique(prefix: string): string {
  return `${prefix}-${randomBytes(4).toString("hex")}`;
}

/** A category name no other run uses: "Đặc sản" + 6 random letters. */
function newCategoryName(): string {
  const tag = Array.from(randomBytes(6), (b) => String.fromCharCode(97 + (b % 26))).join("");
  const name = `Đặc sản ${tag}`;
  createdCategoryNames.push(name);
  return name;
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
    if (createdCategoryNames.length > 0) {
      await prisma.dishCategory.deleteMany({ where: { name: { in: createdCategoryNames } } });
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

  test("admin tạo quán (ảnh trống, gõ loại món mới), sửa, tạm khóa và mở khóa trên màn 360px", async ({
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

    // 1. Tạo quán mới: để trống ảnh, gõ một loại món mới.
    await addButton.click();
    await expect(page).toHaveURL(/\/admin\/quan\/them$/);
    await page.waitForLoadState("networkidle");
    await assertNoHorizontalOverflow(page);

    // Không còn lựa chọn chủ đề màu.
    await expect(page.locator("[data-theme-swatch]")).toHaveCount(0);
    await expect(page.getByText("Chủ đề giao diện")).toHaveCount(0);
    await expect(page.locator('input[name="theme"]')).toHaveCount(0);

    const slug = unique("e2e-quan-moi");
    createdShopSlugs.push(slug);
    const initialName = `Cơm Tấm ${slug}`;
    const category = newCategoryName();

    await page.getByLabel(/Tên quán/).fill(initialName);
    await page.getByLabel(/Đường dẫn/).fill(slug);
    await page.getByLabel(/Mô tả ngắn/).fill("Cơm tấm sườn bì chả nóng hổi");
    await page.getByLabel(/Ảnh quán/).fill("");
    const categoryInput = page.getByRole("combobox", { name: "Loại món" });
    expect((await categoryInput.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await categoryInput.fill(category);
    await expect(
      page.getByRole("option", { name: `Thêm loại mới “${category}”` }),
    ).toBeVisible();
    await categoryInput.press("Enter");
    await expect(page.locator(`[data-category-chip="${category}"]`)).toBeVisible();
    await expect(categoryInput).toHaveValue("");
    await page.getByLabel(/Số điện thoại/).fill("0912345678");
    await page.getByLabel(/Địa chỉ/).fill("Khu dịch vụ Nội Bài");
    await assertNoHorizontalOverflow(page);

    const createSubmit = page.getByRole("button", { name: "Tạo quán" });
    expect((await createSubmit.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await createSubmit.click();

    await expect(page).toHaveURL(/\/admin\/quan$/);
    const card = page.locator(`li[data-shop-slug="${slug}"]`);
    await expect(card).toBeVisible();
    await expect(card).toContainText(initialName);
    await expect(card).toContainText("Đang hoạt động");
    await expect(card).toContainText(category);
    await expect(card).not.toContainText("Chủ đề");
    await assertNoHorizontalOverflow(page);

    const createdInDb = await prisma!.shop.findUnique({
      where: { slug },
      include: { dishCategories: { include: { category: true } } },
    });
    expect(createdInDb).not.toBeNull();
    expect(createdInDb?.imageUrl).toBeNull();
    expect(createdInDb?.dishCategories.map((link) => link.category.name)).toEqual([category]);

    // 2. Sửa quán: đổi tên, loại món vẫn được chọn sẵn.
    const editLink = card.getByRole("link", { name: "Sửa" });
    expect((await editLink.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await editLink.click();

    await expect(page).toHaveURL(new RegExp(`/admin/quan/${createdInDb!.id}/sua$`));
    await page.waitForLoadState("networkidle");
    await assertNoHorizontalOverflow(page);
    await expect(page.locator("[data-theme-swatch]")).toHaveCount(0);
    await expect(page.locator(`[data-category-chip="${category}"]`)).toBeVisible();

    const updatedName = `Bún Phở ${slug}`;
    await page.getByLabel(/Tên quán/).fill(updatedName);

    const saveButton = page.getByRole("button", { name: "Lưu thay đổi" });
    expect((await saveButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await saveButton.click();

    await expect(page).toHaveURL(/\/admin\/quan$/);
    await expect(card).toContainText(updatedName);
    await expect(card).toContainText(category);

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

  test("admin chọn và sửa kiểu bán", async ({ page }) => {
    const admin = await createAccount(Role.ADMIN);
    await login(page, admin.username);
    await expect(page).toHaveURL(/\/admin\/quan$/);

    const slug = unique("e2e-kieu-ban");
    createdShopSlugs.push(slug);
    await page.goto("/admin/quan/them");
    await page.waitForLoadState("networkidle");
    await page.getByLabel(/Tên quán/).fill(`Quán ${slug}`);
    await page.getByLabel(/Đường dẫn/).fill(slug);
    const select = page.getByLabel("Kiểu bán");
    expect((await select.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await expect(select).toHaveValue("ITEM");
    await page.getByRole("button", { name: "Tạo quán" }).click();
    await expect(page).toHaveURL(/\/admin\/quan$/);
    const created = await prisma!.shop.findUnique({ where: { slug } });
    expect(created?.saleMode).toBe("ITEM");

    await page.goto(`/admin/quan/${created!.id}/sua`);
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Kiểu bán").selectOption("COMBO");
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page).toHaveURL(/\/admin\/quan$/);
    expect((await prisma!.shop.findUnique({ where: { slug } }))?.saleMode).toBe("COMBO");
  });

  test("đổi sang Món lẻ: cảnh báo số món chưa có đơn giá (giá cũ không tính), vẫn lưu được", async ({
    page,
  }) => {
    const slug = unique("e2e-don-gia");
    createdShopSlugs.push(slug);
    const shop = await prisma!.shop.create({
      data: {
        slug,
        name: `Quán ${slug}`,
        saleMode: "COMBO",
        dishes: {
          create: [
            { name: "Có đơn giá", unitPriceVnd: 30000 },
            { name: "Chỉ có giá cũ", priceVnd: 30000 },
            { name: "Chưa có giá" },
            { name: "Đã ẩn", isHidden: true },
          ],
        },
      },
    });
    const admin = await createAccount(Role.ADMIN);
    await login(page, admin.username);
    await expect(page).toHaveURL(/\/admin\/quan$/);

    await page.goto(`/admin/quan/${shop.id}/sua`);
    await page.waitForLoadState("networkidle");
    const select = page.getByLabel("Kiểu bán");
    const warning = page.getByTestId("sale-mode-unit-price-warning");
    await expect(select).toHaveValue("COMBO");
    await expect(warning).toHaveCount(0);
    await select.selectOption("ITEM");
    await expect(warning).toBeVisible();
    await expect(warning).toContainText("2 món chưa có đơn giá");
    await select.selectOption("COMBO");
    await expect(warning).toHaveCount(0);
    await select.selectOption("ITEM");
    // Chỉ cảnh báo, vẫn lưu được.
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page).toHaveURL(/\/admin\/quan$/);
    expect((await prisma!.shop.findUniqueOrThrow({ where: { id: shop.id } })).saleMode).toBe("ITEM");
    // Quán đã là Món lẻ: mở lại vẫn thấy cảnh báo.
    await page.goto(`/admin/quan/${shop.id}/sua`);
    await expect(page.getByTestId("sale-mode-unit-price-warning")).toContainText("2 món");
  });

  test("tài khoản quán không vào được trang sửa quán, kiểu bán không đổi", async ({ page }) => {
    const slug = unique("e2e-kieu-ban-chan");
    createdShopSlugs.push(slug);
    const shop = await prisma!.shop.create({
      data: { slug, name: `Quán ${slug}`, saleMode: "COMBO" },
    });
    const seller = await createAccount(Role.SELLER);
    await login(page, seller.username);
    await expect(page).toHaveURL(/\/quan\/mon$/);
    await page.goto(`/admin/quan/${shop.id}/sua`);
    await expect(page).toHaveURL(/\/quan\/mon$/);
    await expect(page.getByLabel("Kiểu bán")).toHaveCount(0);
    expect((await prisma!.shop.findUniqueOrThrow({ where: { id: shop.id } })).saleMode).toBe("COMBO");
  });

  test("loại món mới được lưu, quán khác gõ vài chữ đầu (có/không dấu) thấy gợi ý, không tạo trùng", async ({
    page,
  }) => {
    const admin = await createAccount(Role.ADMIN);
    await login(page, admin.username);
    await expect(page).toHaveURL(/\/admin\/quan$/);

    const category = newCategoryName(); // "Đặc sản <tag>"
    const tag = category.split(" ").pop()!;

    // Quán thứ nhất: gõ loại mới rồi bấm lưu ngay (chưa nhấn Enter) — vẫn được lưu.
    const firstSlug = unique("e2e-loai-mot");
    createdShopSlugs.push(firstSlug);
    await page.goto("/admin/quan/them");
    await page.waitForLoadState("networkidle");
    await page.getByLabel(/Tên quán/).fill(`Quán ${firstSlug}`);
    await page.getByLabel(/Đường dẫn/).fill(firstSlug);
    await page.getByRole("combobox", { name: "Loại món" }).fill(category);
    await page.getByRole("button", { name: "Tạo quán" }).click();
    await expect(page).toHaveURL(/\/admin\/quan$/);
    await expect(page.locator(`li[data-shop-slug="${firstSlug}"]`)).toContainText(category);
    expect(await prisma!.dishCategory.count({ where: { name: category } })).toBe(1);

    // Quán thứ hai: gõ vài chữ đầu không dấu, rồi có dấu, đều thấy gợi ý.
    const secondSlug = unique("e2e-loai-hai");
    createdShopSlugs.push(secondSlug);
    await page.goto("/admin/quan/them");
    await page.waitForLoadState("networkidle");
    await page.getByLabel(/Tên quán/).fill(`Quán ${secondSlug}`);
    await page.getByLabel(/Đường dẫn/).fill(secondSlug);
    const input = page.getByRole("combobox", { name: "Loại món" });
    const suggestion = page
      .getByRole("listbox", { name: "Gợi ý loại món" })
      .getByRole("option", { name: category, exact: true });

    await input.fill(`dac san ${tag.slice(0, 3)}`);
    await expect(suggestion).toBeVisible();
    await input.fill(`ĐẶC SẢN ${tag.slice(0, 3).toUpperCase()}`);
    await expect(suggestion).toBeVisible();
    await input.fill(`Đặc sản ${tag.slice(0, 3)}`);
    await expect(suggestion).toBeVisible();
    expect((await suggestion.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await assertNoHorizontalOverflow(page);
    await suggestion.click();
    await expect(page.locator(`[data-category-chip="${category}"]`)).toBeVisible();

    // Gõ lại cùng tên nhưng khác dấu/hoa thường: không thêm lần nữa, không có "Thêm loại mới".
    await input.fill(`dac san ${tag.toUpperCase()}`);
    await expect(page.getByRole("option", { name: /Thêm loại mới/ })).toHaveCount(0);
    await input.press("Enter");
    await expect(page.locator("[data-category-chip]")).toHaveCount(1);

    await page.getByRole("button", { name: "Tạo quán" }).click();
    await expect(page).toHaveURL(/\/admin\/quan$/);
    await expect(page.locator(`li[data-shop-slug="${secondSlug}"]`)).toContainText(category);

    // Cả hai quán dùng chung một bản ghi loại món.
    const rows = await prisma!.dishCategory.findMany({
      where: { name: { contains: tag, mode: "insensitive" } },
      include: { shops: { include: { shop: { select: { slug: true } } } } },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].shops.map((link) => link.shop.slug).sort()).toEqual(
      [firstSlug, secondSlug].sort(),
    );
  });
});
