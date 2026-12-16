import { randomBytes } from "node:crypto";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";

const PASSWORD = "mat-khau-thu-nghiem-1";
const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
let accountId = "";
let shopId = "";
let username = "";
let dishId = "";

test.describe("layout /quan (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    if (!prisma) return;
    const id = randomBytes(4).toString("hex");
    username = `e2e-ql-${id}`;
    const shop = await prisma.shop.create({
      data: { slug: `e2e-ql-${id}`, name: `Quán ${id}` },
    });
    shopId = shop.id;
    const acc = await prisma.account.create({
      data: {
        username,
        displayName: `Tài khoản ${username}`,
        passwordHash: await hashPassword(PASSWORD, 4),
        role: Role.SELLER,
        shopId,
      },
    });
    accountId = acc.id;
    // Tên dài để kiểm tra card không đẩy trang cuộn ngang ở 360px.
    const dish = await prisma.dish.create({
      data: { shopId, name: `Cơm sườn nướng mật ong kèm trứng ốp la ${id}`, unitPriceVnd: 45000 },
    });
    dishId = dish.id;
  });

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.dish.deleteMany({ where: { id: dishId } });
    await prisma.account.deleteMany({ where: { id: accountId } });
    await prisma.shop.deleteMany({ where: { id: shopId } });
    await prisma.loginAttempt.deleteMany({ where: { identifier: username } });
    await prisma.$disconnect();
  });

  test("2 tab Món / Đơn, chuyển tab, 360px không cuộn ngang, mục bấm ≥44px", async ({ page }) => {
    await page.goto("/dang-nhap");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Tên đăng nhập").fill(username);
    await page.getByLabel("Mật khẩu").fill(PASSWORD);
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    await expect(page).toHaveURL(/\/quan\/mon$/);
    expect(page.viewportSize()?.width).toBe(360);

    const nav = page.getByRole("navigation", { name: "Điều hướng quán" });
    const monTab = nav.getByRole("link", { name: "Món" });
    const donTab = nav.getByRole("link", { name: "Đơn" });
    await expect(monTab).toHaveAttribute("aria-current", "page");

    for (const el of [monTab, donTab, page.getByRole("button", { name: "Đăng xuất" })]) {
      const box = await el.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    // Card món hàng ngang: 3 nút cùng một hàng, mỗi nút ≥44px cao.
    const dishCard = page.locator(`li[data-dish-id="${dishId}"]`);
    const buttons = [
      dishCard.getByRole("button", { name: "Báo hết" }),
      dishCard.getByRole("link", { name: "Sửa" }),
      dishCard.getByRole("button", { name: "Ẩn với khách" }),
    ];
    const boxes = await Promise.all(buttons.map((el) => el.boundingBox()));
    for (const box of boxes) {
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(Math.abs(box!.y - boxes[0]!.y)).toBeLessThanOrEqual(1);
      expect(box!.x + box!.width).toBeLessThanOrEqual(360);
    }
    expect((await dishCard.boundingBox())?.height ?? 999).toBeLessThanOrEqual(200);

    await donTab.click();
    await expect(page).toHaveURL(/\/quan\/don$/);
    await expect(donTab).toHaveAttribute("aria-current", "page");
    await monTab.click();
    await expect(page).toHaveURL(/\/quan\/mon$/);

    for (const path of ["/quan/mon", "/quan/don"]) {
      await page.goto(path);
      const { sw, cw } = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth,
      }));
      expect(sw, path).toBeLessThanOrEqual(cw);
    }

    await page.goto("/quan");
    await expect(page).toHaveURL(/\/quan\/mon$/);
  });

  test("chưa đăng nhập bị chặn ở /quan/mon và /quan/don", async ({ page }) => {
    for (const path of ["/quan/mon", "/quan/don"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/dang-nhap$/);
    }
  });
});
