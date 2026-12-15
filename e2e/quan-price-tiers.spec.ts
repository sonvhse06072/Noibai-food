import { randomBytes } from "node:crypto";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";

const PASSWORD = "mat-khau-thu-nghiem-1";

/* ---------- Không cần database ---------- */

test.describe("chặn route mức giá khi chưa đăng nhập", () => {
  test("/quan/mon/gia chuyển về /dang-nhap", async ({ page }) => {
    await page.goto("/quan/mon/gia");
    await expect(page).toHaveURL(/\/dang-nhap$/);
  });
});

/* ---------- Cần database (bỏ qua nếu không có DATABASE_URL) ---------- */

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;

const tag = randomBytes(4).toString("hex");
let shopId = "";
let accountId = "";
const username = `e2e-qg-${tag}`;

async function login(page: Page) {
  await page.goto("/dang-nhap");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu").fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page).toHaveURL(/\/quan\/mon$/);
}

async function expectTouchSize(el: Locator) {
  const box = await el.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
}

async function expectNoHorizontalScroll(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(sw).toBeLessThanOrEqual(cw);
}

function priceInputs(page: Page): Locator {
  return page.getByRole("list", { name: "Danh sách mức giá" }).getByRole("textbox");
}

async function activePrices(): Promise<number[]> {
  const tiers = await prisma!.shopPriceTier.findMany({
    where: { shopId, deletedAt: null },
    orderBy: { priceVnd: "asc" },
  });
  return tiers.map((t) => t.priceVnd);
}

test.describe("mức giá suất của quán (cần database)", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    if (!prisma) return;
    const shop = await prisma.shop.create({
      // Mức giá chỉ dành cho quán bán suất.
      data: { slug: `e2e-qg-${tag}`, name: `Quán giá ${tag}`, saleMode: "COMBO" },
    });
    shopId = shop.id;
    accountId = (
      await prisma.account.create({
        data: {
          username,
          displayName: "Người bán giá",
          passwordHash: await hashPassword(PASSWORD, 4),
          role: Role.SELLER,
          shopId,
        },
      })
    ).id;
  });

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.account.deleteMany({ where: { id: accountId } });
    await prisma.shop.deleteMany({ where: { id: shopId } });
    await prisma.loginAttempt.deleteMany({ where: { identifier: username } });
    await prisma.$disconnect();
  });

  test("thêm 35.000/40.000/45.000/50.000, sửa và xóa một mức; 360px, nút ≥44px", async ({
    page,
  }) => {
    await login(page);
    await page.getByRole("link", { name: "Mức giá" }).click();
    await expect(page).toHaveURL(/\/quan\/mon\/gia$/);
    await expect(page.getByRole("heading", { name: "Mức giá suất" })).toBeVisible();
    expect(page.viewportSize()?.width).toBe(360);
    await expectNoHorizontalScroll(page);

    const addButton = page.getByRole("button", { name: "Thêm mức" });
    const saveButton = page.getByRole("button", { name: "Lưu mức giá" });
    for (const link of await page
      .getByRole("navigation", { name: "Mục trong tab Món" })
      .getByRole("link")
      .all()) {
      await expectTouchSize(link);
    }
    await expectTouchSize(addButton);
    await expectTouchSize(saveButton);

    // Lưu khi chưa nhập mức nào: báo lỗi, không ghi gì.
    await saveButton.click();
    await expect(page.locator("form").getByRole("alert")).toHaveText("Vui lòng nhập ít nhất 1 mức giá.");
    await expect.poll(activePrices).toEqual([]);

    // Quán mới có sẵn 1 dòng trống; thêm thành 4 dòng.
    await expect(priceInputs(page)).toHaveCount(1);
    for (let i = 0; i < 3; i++) await addButton.click();
    await expect(priceInputs(page)).toHaveCount(4);
    const prices = ["35000", "40000", "45000", "50000"];
    for (const [i, p] of prices.entries()) await page.getByLabel(`Mức ${i + 1}`, { exact: true }).fill(p);
    await expectTouchSize(page.getByRole("button", { name: "Xóa mức 1" }));
    await expectTouchSize(page.getByLabel("Mức 1", { exact: true }));
    await expectNoHorizontalScroll(page);

    // Giá sai: lỗi theo dòng, không ghi gì.
    await page.getByLabel("Mức 4", { exact: true }).fill("50500");
    await saveButton.click();
    await expect(page.locator("form").getByRole("alert")).toHaveText("Giá phải là bội số của 1.000 đ.");
    await expect(page.getByLabel("Mức 4", { exact: true })).toHaveAttribute("aria-invalid", "true");
    await expect.poll(activePrices).toEqual([]);

    await page.getByLabel("Mức 4", { exact: true }).fill("50000");
    await saveButton.click();
    await expect(page.locator("form").getByRole("status")).toHaveText("Đã lưu mức giá.");
    await expect.poll(activePrices).toEqual([35000, 40000, 45000, 50000]);

    await page.reload();
    await expect(priceInputs(page)).toHaveCount(4);
    for (const [i, p] of prices.entries()) await expect(page.getByLabel(`Mức ${i + 1}`, { exact: true })).toHaveValue(p);

    // Sửa 40.000 → 42.000.
    await page.getByLabel("Mức 2", { exact: true }).fill("42000");
    await saveButton.click();
    await expect(page.locator("form").getByRole("status")).toHaveText("Đã lưu mức giá.");
    await expect.poll(activePrices).toEqual([35000, 42000, 45000, 50000]);

    // Xóa mức 50.000.
    await page.getByRole("button", { name: "Xóa mức 4" }).click();
    await expect(priceInputs(page)).toHaveCount(3);
    await saveButton.click();
    await expect(page.locator("form").getByRole("status")).toHaveText("Đã lưu mức giá.");
    await expect.poll(activePrices).toEqual([35000, 42000, 45000]);

    await page.reload();
    await expect(priceInputs(page)).toHaveCount(3);
    await expect(page.getByLabel("Mức 1", { exact: true })).toHaveValue("35000");
    await expect(page.getByLabel("Mức 2", { exact: true })).toHaveValue("42000");
    await expect(page.getByLabel("Mức 3", { exact: true })).toHaveValue("45000");

    // Xóa mềm: bản ghi cũ vẫn còn với deletedAt.
    const deleted = await prisma!.shopPriceTier.findMany({
      where: { shopId, deletedAt: { not: null } },
      orderBy: { priceVnd: "asc" },
    });
    expect(deleted.map((t) => t.priceVnd)).toEqual([40000, 50000]);
  });

  test("tối đa 6 mức: nút thêm bị khóa", async ({ page }) => {
    await login(page);
    await page.goto("/quan/mon/gia");
    await expect(priceInputs(page)).toHaveCount(3);
    const addButton = page.getByRole("button", { name: "Thêm mức" });
    for (let i = 0; i < 3; i++) await addButton.click();
    await expect(priceInputs(page)).toHaveCount(6);
    await expect(page.getByRole("button", { name: "Đã đủ 6 mức" })).toBeDisabled();
  });
});
