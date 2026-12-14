import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test } from "@playwright/test";
import jsQR from "jsqr";
import sharp from "sharp";
import { hashPassword } from "../src/lib/auth/password";
import { getAppBaseUrl } from "../src/lib/quan/qr";

const PASSWORD = "mat-khau-thu-nghiem-1";
const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
let accountId = "";
let shopId = "";
let username = "";

// Giải mã ảnh QR chỉ trong test (jsqr là devDependency).
async function decodePng(png: Buffer): Promise<string | null> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data ?? null;
}

test.describe("QR quán (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    if (!prisma) return;
    const id = randomBytes(4).toString("hex");
    username = `e2e-qr-${id}`;
    const shop = await prisma.shop.create({
      data: { slug: `e2e-qr-${id}`, name: `Quán QR ${id}` },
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
  });

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.account.deleteMany({ where: { id: accountId } });
    await prisma.shop.deleteMany({ where: { id: shopId } });
    await prisma.loginAttempt.deleteMany({ where: { identifier: username } });
    await prisma.$disconnect();
  });

  test("mở tab QR quán, mã QR ra đúng URL, tải PNG, nút in, 360px", async ({ page }) => {
    // The dev server inherits this process's env, so both read the same APP_BASE_URL.
    const base = getAppBaseUrl();
    const expectedUrl = `${base.url}/quan/${shopId}`;

    await page.goto("/dang-nhap");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Tên đăng nhập").fill(username);
    await page.getByLabel("Mật khẩu").fill(PASSWORD);
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    await expect(page).toHaveURL(/\/quan\/mon$/);
    expect(page.viewportSize()?.width).toBe(360);

    const nav = page.getByRole("navigation", { name: "Điều hướng quán" });
    const qrTab = nav.getByRole("link", { name: "QR quán" });
    await qrTab.click();
    await expect(page).toHaveURL(/\/quan\/qr$/, { timeout: 20_000 });
    await expect(qrTab).toHaveAttribute("aria-current", "page");

    // Địa chỉ chỉ mở được trên máy chủ (localhost, 127.0.0.1...) thì có cảnh báo.
    await expect(page.getByTestId("quan-qr-local-warning")).toHaveCount(base.isLocal ? 1 : 0);

    // Mã QR hiển thị và giải mã ra đúng URL trang đặt hàng của quán.
    const img = page.getByTestId("quan-qr-image");
    await expect(img).toBeVisible();
    await expect(page.getByTestId("quan-qr-url")).toHaveText(expectedUrl);
    const src = (await img.getAttribute("src")) ?? "";
    expect(src.startsWith("data:image/png;base64,")).toBe(true);
    const shown = Buffer.from(src.slice("data:image/png;base64,".length), "base64");
    expect(await decodePng(shown)).toBe(expectedUrl);
    // Ảnh đang hiển thị trên trang (chụp màn hình) cũng quét được.
    expect(await decodePng(await img.screenshot())).toBe(expectedUrl);

    // Nút tải PNG cho ra file PNG.
    const downloadLink = page.getByRole("link", { name: "Tải PNG" });
    const [download] = await Promise.all([page.waitForEvent("download"), downloadLink.click()]);
    expect(download.suggestedFilename()).toMatch(/\.png$/);
    const file = await readFile((await download.path()) as string);
    expect(file.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    expect(await decodePng(file)).toBe(expectedUrl);

    // Nút in có mặt và gọi hộp thoại in của trình duyệt.
    const printButton = page.getByRole("button", { name: "In" , exact: true });
    await expect(printButton).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as { __printed: number }).__printed = 0;
      window.print = () => {
        (window as unknown as { __printed: number }).__printed += 1;
      };
    });
    await printButton.click();
    expect(await page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);

    // 360px: nút ≥44px, không cuộn ngang.
    for (const el of [downloadLink, printButton, qrTab, nav.getByRole("link", { name: "Món" }), nav.getByRole("link", { name: "Đơn" })]) {
      const box = await el.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    const { sw, cw } = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }));
    expect(sw).toBeLessThanOrEqual(cw);
  });

  test("chưa đăng nhập bị chặn ở /quan/qr", async ({ page }) => {
    await page.goto("/quan/qr");
    await expect(page).toHaveURL(/\/dang-nhap$/);
  });
});
