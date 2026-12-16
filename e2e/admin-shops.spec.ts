import { randomBytes } from "node:crypto";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";
import { findOrCreatePriceTier } from "../src/lib/shared-price-tier";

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

  test("360px: thanh nav admin một hàng cuộn ngang, tab đang chọn trong màn hình", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const admin = await createAccount(Role.ADMIN);
    await login(page, admin.username);
    await expect(page).toHaveURL(/\/admin\/quan$/);
    await page.goto("/admin/muc-gia");
    const tabs = page.getByTestId("admin-nav-tabs");
    const box = await tabs.boundingBox();
    expect(box!.height).toBeLessThanOrEqual(60);
    const active = page.getByRole("link", { name: "Mức giá" });
    await expect(active).toHaveAttribute("aria-current", "page");
    const a = await active.boundingBox();
    expect(a!.height).toBeGreaterThanOrEqual(44);
    expect(a!.x).toBeGreaterThanOrEqual(0);
    expect(a!.x + a!.width).toBeLessThanOrEqual(360);
    await assertNoHorizontalOverflow(page);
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
    await expect(page).toHaveURL(/\/admin\/quan\?loi=khong-tim-thay$/);
    const alert = page.getByRole("alert").filter({ hasText: "Không tìm thấy quán." });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Không tìm thấy quán.");
  });

  test("admin khóa quán thì tài khoản quán đang đăng nhập bị đưa về đăng nhập; mở khóa thì đăng nhập lại được", async ({
    page,
    browser,
  }) => {
    const admin = await createAccount(Role.ADMIN);
    const seller = await createAccount(Role.SELLER);
    const shop = await prisma!.account.findUniqueOrThrow({
      where: { id: seller.id },
      select: { shop: { select: { id: true, slug: true } } },
    });
    const slug = shop.shop!.slug;

    const sellerContext = await browser.newContext({ viewport: { width: 360, height: 740 } });
    try {
      const sellerPage = await sellerContext.newPage();
      await login(sellerPage, seller.username);
      await expect(sellerPage).toHaveURL(/\/quan\/mon$/);

      // Quản trị khóa quán qua giao diện.
      await login(page, admin.username);
      await expect(page).toHaveURL(/\/admin\/quan$/);
      const card = page.locator(`li[data-shop-slug="${slug}"]`);
      await card.getByRole("button", { name: "Tạm khóa" }).click();
      await expect(card).toContainText("Đang tạm khóa");

      // Tài khoản quán đang đăng nhập bị đưa về trang đăng nhập ở lần tải sau.
      await sellerPage.reload();
      await expect(sellerPage).toHaveURL(/\/dang-nhap$/);

      // Đăng nhập lại thấy thông báo quán bị khóa.
      await login(sellerPage, seller.username);
      await expect(sellerPage.locator("form [role=alert]")).toContainText(
        "Quán đang tạm khóa. Liên hệ quản trị.",
      );
      await expect(sellerPage).toHaveURL(/\/dang-nhap$/);

      // Mở khóa quán thì đăng nhập được.
      await card.getByRole("button", { name: "Mở khóa" }).click();
      await expect(card).toContainText("Đang hoạt động");
      await login(sellerPage, seller.username);
      await expect(sellerPage).toHaveURL(/\/quan\/mon$/);
    } finally {
      await sellerContext.close();
    }
  });

  test("?loi= chỉ nhận mã cố định: chữ tùy ý không hiện, mã hợp lệ hiện câu tiếng Việt", async ({
    page,
  }) => {
    const admin = await createAccount(Role.ADMIN);
    await login(page, admin.username);
    await expect(page).toHaveURL(/\/admin\/quan$/);

    const forged = "Quán bị khóa, liên hệ 0900000000 để mở";
    for (const bad of [forged, "toString", "__proto__"]) {
      const res = await page.goto(`/admin/quan?loi=${encodeURIComponent(bad)}`);
      expect(res?.status()).toBe(200);
      await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
    }
    await expect(page.getByText(forged)).toHaveCount(0);

    await page.goto("/admin/quan?loi=khong-tim-thay");
    await expect(
      page.getByRole("alert").filter({ hasText: "Không tìm thấy quán." }),
    ).toBeVisible();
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

  test("quán COMBO: admin tạo nhóm, cấu hình 35k = mặn ≤2, rau ≤1; xóa nhóm đưa món về Không tính", async ({
    page,
  }) => {
    const slug = unique("e2e-nhom-mon");
    createdShopSlugs.push(slug);
    const shop = await prisma!.shop.create({
      data: { slug, name: `Quán ${slug}`, saleMode: "COMBO" },
    });
    const tier35 = await findOrCreatePriceTier(prisma!, 35000);
    await prisma!.shopPriceTier.create({
      data: { shopId: shop.id, priceTierId: tier35.id, priceVnd: 35000, sortOrder: tier35.sortOrder },
    });
    const itemSlug = unique("e2e-nhom-mon-le");
    createdShopSlugs.push(itemSlug);
    const itemShop = await prisma!.shop.create({
      data: { slug: itemSlug, name: `Quán ${itemSlug}`, saleMode: "ITEM" },
    });

    const admin = await createAccount(Role.ADMIN);
    await login(page, admin.username);
    await expect(page).toHaveURL(/\/admin\/quan$/);

    // Quán món lẻ: không có phần nhóm món / giới hạn.
    await page.goto(`/admin/quan/${itemShop.id}/sua`);
    await expect(page.getByRole("heading", { name: "Sửa quán" })).toBeVisible();
    await expect(page.getByTestId("dish-groups-section")).toHaveCount(0);

    await page.goto(`/admin/quan/${shop.id}/sua`);
    await page.waitForLoadState("networkidle");
    const section = page.getByTestId("dish-groups-section");
    await expect(section).toBeVisible();
    await expect(section.getByText("Quán chưa chọn mức giá nào.")).toHaveCount(0);

    // Thứ tự heading liên tục (không nhảy cấp), và nút "Bỏ loại …" ≥ 44×44.
    const levels = await page.locator("main h1, main h2, main h3, main h4, main h5, main h6").evaluateAll(
      (els) => els.map((el) => Number(el.tagName.slice(1))),
    );
    for (let i = 1; i < levels.length; i++) expect(levels[i] - levels[i - 1]).toBeLessThanOrEqual(1);
    for (const btn of await page.getByRole("button", { name: /^Bỏ loại / }).all()) {
      const box = await btn.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    for (const name of ["Mặn", "Rau"]) {
      await page.getByLabel("Tên nhóm mới").fill(name);
      await page.getByRole("button", { name: "Thêm nhóm" }).click();
      await expect(page.getByRole("status").filter({ hasText: `Đã thêm nhóm "${name}".` })).toBeVisible();
    }
    // Trùng tên (không dấu) bị từ chối.
    await page.getByLabel("Tên nhóm mới").fill("man");
    await page.getByRole("button", { name: "Thêm nhóm" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Quán đã có nhóm tên này." })).toBeVisible();

    const groups = await prisma!.shopDishGroup.findMany({ where: { shopId: shop.id } });
    const man = groups.find((g) => g.name === "Mặn")!;
    const rau = groups.find((g) => g.name === "Rau")!;
    expect(groups).toHaveLength(2);

    const limitForm = page.getByRole("form", { name: "Giới hạn mức 35.000 đ" });
    await expect(limitForm.getByLabel("Mức 35.000 đ: Mặn tối đa")).toBeVisible();
    await limitForm.getByLabel("Mức 35.000 đ: Mặn tối đa").fill("2");
    await limitForm.getByLabel("Mức 35.000 đ: Rau tối đa").fill("1");
    await expect(limitForm.getByLabel("Mức 35.000 đ: Tổng tối đa")).toHaveValue("");
    expect(
      (await limitForm.getByLabel("Mức 35.000 đ: Mặn tối đa").boundingBox())?.height ?? 0,
    ).toBeGreaterThanOrEqual(44);
    await assertNoHorizontalOverflow(page);
    await limitForm.getByRole("button", { name: "Lưu giới hạn mức 35.000 đ" }).click();
    await expect(limitForm.getByRole("status")).toHaveText("Đã lưu giới hạn.");

    const saved = await prisma!.shopTierLimit.findUniqueOrThrow({
      where: { shopId_priceTierId: { shopId: shop.id, priceTierId: tier35.id } },
      include: { groups: true },
    });
    expect(saved.maxDishes).toBeNull();
    expect(Object.fromEntries(saved.groups.map((g) => [g.groupId, g.maxCount]))).toEqual({
      [man.id]: 2,
      [rau.id]: 1,
    });

    // Tải lại vẫn thấy giá trị đã lưu.
    await page.reload();
    await expect(page.getByLabel("Mức 35.000 đ: Mặn tối đa")).toHaveValue("2");
    await expect(page.getByLabel("Mức 35.000 đ: Rau tối đa")).toHaveValue("1");

    // Xóa nhóm (có hộp xác nhận): món của nhóm về "Không tính".
    const rauDish = await prisma!.dish.create({
      data: { shopId: shop.id, name: "Rau muống xào", groupId: rau.id },
    });
    const manDish = await prisma!.dish.create({
      data: { shopId: shop.id, name: "Thịt kho", groupId: man.id },
    });
    await page.reload();
    await page.getByRole("button", { name: "Xóa nhóm Rau" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Xác nhận xóa nhóm Rau" });
    await expect(confirm).toContainText('1 món của nhóm sẽ về "Không tính"');
    await confirm.getByRole("button", { name: "Không xóa" }).click();
    expect(await prisma!.shopDishGroup.count({ where: { id: rau.id } })).toBe(1);
    await page.getByRole("button", { name: "Xóa nhóm Rau" }).click();
    await page.getByRole("button", { name: "Xác nhận xóa nhóm Rau" }).click();
    await expect(page.getByRole("button", { name: "Xóa nhóm Rau" })).toHaveCount(0);
    await expect(page.getByLabel("Mức 35.000 đ: Rau tối đa")).toHaveCount(0);

    expect(await prisma!.shopDishGroup.count({ where: { id: rau.id } })).toBe(0);
    expect((await prisma!.dish.findUniqueOrThrow({ where: { id: rauDish.id } })).groupId).toBeNull();
    expect((await prisma!.dish.findUniqueOrThrow({ where: { id: manDish.id } })).groupId).toBe(man.id);
    expect(await prisma!.shopTierGroupLimit.count({ where: { limitId: saved.id } })).toBe(1);
    await expect(page.getByLabel("Mức 35.000 đ: Mặn tối đa")).toHaveValue("2");
  });
});
