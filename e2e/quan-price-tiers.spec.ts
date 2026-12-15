import { randomBytes } from "node:crypto";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";
import { findOrCreatePriceTier } from "../src/lib/shared-price-tier";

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

/** Mức chung dành riêng cho spec này (không spec nào khác dùng hay ẩn các giá này). */
const PRICES = [451000, 452000, 453000, 454000, 455000, 456000, 457000];
const sharedIds: Record<number, string> = {};

const label = (vnd: number) => `${vnd.toLocaleString("vi-VN")} đ`;

function tierBox(page: Page, vnd: number): Locator {
  return page.getByRole("list", { name: "Danh sách mức giá" }).getByLabel(label(vnd), { exact: true });
}

async function activeTicks(): Promise<{ priceVnd: number; priceTierId: string }[]> {
  return prisma!.shopPriceTier.findMany({
    where: { shopId, deletedAt: null },
    orderBy: { priceVnd: "asc" },
    select: { priceVnd: true, priceTierId: true },
  });
}

async function activePrices(): Promise<number[]> {
  return (await activeTicks()).map((t) => t.priceVnd);
}

test.describe("mức giá suất của quán: tick mức chung (cần database)", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    if (!prisma) return;
    for (const [i, p] of PRICES.entries()) {
      sharedIds[p] = (await findOrCreatePriceTier(prisma, p, 900 + i)).id;
    }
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

  test("tick, bỏ tick, tick lại mức chung; không ô nhập giá; 360px, ô tick ≥44px", async ({
    page,
  }) => {
    await login(page);
    await page.getByRole("link", { name: "Mức giá" }).click();
    await expect(page).toHaveURL(/\/quan\/mon\/gia$/);
    await expect(page.getByRole("heading", { name: "Mức giá suất" })).toBeVisible();
    expect(page.viewportSize()?.width).toBe(360);
    await expectNoHorizontalScroll(page);

    // Quán không nhập giá: không có ô chữ nào trong form, chỉ có ô tick.
    const form = page.locator("form");
    await expect(form.getByRole("textbox")).toHaveCount(0);
    for (const p of PRICES) await expect(tierBox(page, p)).not.toBeChecked();

    const saveButton = page.getByRole("button", { name: "Lưu mức giá" });
    await expectTouchSize(saveButton);
    await expectTouchSize(tierBox(page, PRICES[0]).locator("xpath=ancestor::label[1]"));
    for (const link of await page
      .getByRole("navigation", { name: "Mục trong tab Món" })
      .getByRole("link")
      .all()) {
      await expectTouchSize(link);
    }

    // Lưu khi chưa tick mức nào: báo lỗi, không ghi gì.
    await saveButton.click();
    await expect(form.getByRole("alert")).toHaveText("Vui lòng chọn ít nhất 1 mức giá.");
    await expect.poll(activePrices).toEqual([]);

    await tierBox(page, PRICES[0]).check();
    await tierBox(page, PRICES[2]).check();
    await saveButton.click();
    await expect(form.getByRole("status")).toHaveText("Đã lưu mức giá.");
    await expect.poll(activePrices).toEqual([PRICES[0], PRICES[2]]);
    for (const t of await activeTicks()) expect(t.priceTierId).toBe(sharedIds[t.priceVnd]);

    await page.reload();
    await expect(tierBox(page, PRICES[0])).toBeChecked();
    await expect(tierBox(page, PRICES[1])).not.toBeChecked();
    await expect(tierBox(page, PRICES[2])).toBeChecked();
    await expectNoHorizontalScroll(page);

    // Bỏ tick rồi tick lại: dòng mới vẫn trỏ cùng mức chung.
    await tierBox(page, PRICES[0]).uncheck();
    await saveButton.click();
    await expect(form.getByRole("status")).toHaveText("Đã lưu mức giá.");
    await expect.poll(activePrices).toEqual([PRICES[2]]);
    await tierBox(page, PRICES[0]).check();
    await saveButton.click();
    await expect(form.getByRole("status")).toHaveText("Đã lưu mức giá.");
    await expect.poll(activePrices).toEqual([PRICES[0], PRICES[2]]);
    const rows = await prisma!.shopPriceTier.findMany({ where: { shopId, priceVnd: PRICES[0] } });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.priceTierId === sharedIds[PRICES[0]])).toBe(true);
    expect(rows.filter((r) => r.deletedAt === null)).toHaveLength(1);
  });

  test("tối đa 6 mức: tick đủ 6 thì các mức còn lại bị khóa", async ({ page }) => {
    await login(page);
    await page.goto("/quan/mon/gia");
    await expect(tierBox(page, PRICES[0])).toBeChecked();
    // Quán đã tick 2 mức; tick thêm 4 mức nữa cho đủ 6.
    for (const p of [PRICES[1], PRICES[3], PRICES[4], PRICES[5]]) await tierBox(page, p).check();
    await expect(tierBox(page, PRICES[6])).toBeDisabled();
    await expect(page.getByText("Đã chọn 6/6 mức")).toBeVisible();
    await page.getByRole("button", { name: "Lưu mức giá" }).click();
    await expect(page.locator("form").getByRole("status")).toHaveText("Đã lưu mức giá.");
    await expect.poll(activePrices).toEqual(PRICES.slice(0, 6));
  });
});
