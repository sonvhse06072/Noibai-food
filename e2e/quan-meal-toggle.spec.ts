import { randomBytes } from "node:crypto";
import { MealType, PrismaClient, Role } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";
import { getVnDate, getVnDateTimeParts } from "../src/lib/time";

/**
 * Khung giờ là cấu hình chung (bảng MealWindow). Spec này đặt khung trực tiếp
 * vào DB (như admin/seed lưu) quanh giờ VN hiện tại, rồi khôi phục khi xong.
 * playwright.config.ts chạy spec này sau các spec khác để không giẫm lên
 * e2e/admin-windows.spec.ts.
 */

const PASSWORD = "mat-khau-thu-nghiem-1";
const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
let accountId = "";
let shopId = "";
let otherShopId = "";
let username = "";
let saved: { mealType: MealType; startTime: string; endTime: string }[] = [];
let snapshotted = false;

function hhmm(minutes: number): string {
  const m = Math.max(0, Math.min(23 * 60 + 59, minutes));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function nowMinutesVn(): number {
  const { hour, minute } = getVnDateTimeParts(new Date());
  return hour * 60 + minute;
}

async function setWindows(lunch: [string, string], dinner: [string, string]) {
  await prisma!.$transaction([
    prisma!.mealWindow.deleteMany(),
    prisma!.mealWindow.createMany({
      data: [
        { mealType: MealType.LUNCH, startTime: lunch[0], endTime: lunch[1] },
        { mealType: MealType.DINNER, startTime: dinner[0], endTime: dinner[1] },
      ],
    }),
  ]);
}

/** Bữa trưa bao giờ hiện tại; bữa tối nằm ở phía còn lại, không chồng. */
async function setWindowsAroundNow() {
  const m = nowMinutesVn();
  const start = Math.max(0, m - 30);
  const end = Math.min(23 * 60 + 59, m + 60);
  if (end < 23 * 60 + 59) await setWindows([hhmm(start), hhmm(end)], [hhmm(end), "23:59"]);
  else await setWindows([hhmm(start), hhmm(end)], ["00:00", hhmm(Math.max(1, start))]);
}

/** Cả hai khung đều không chứa giờ hiện tại. */
async function setWindowsAwayFromNow() {
  const m = nowMinutesVn();
  if (m >= 120) await setWindows(["00:00", "00:30"], ["00:30", "01:00"]);
  else await setWindows(["22:00", "22:30"], ["22:30", "23:00"]);
}

async function login(page: Page) {
  await page.goto("/dang-nhap");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu").fill(PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page).toHaveURL(/\/quan\/mon$/);
}

async function todayLunch(id: string) {
  return prisma!.shopMeal.findUnique({
    where: {
      shopId_serviceDate_mealType: {
        shopId: id,
        serviceDate: new Date(`${getVnDate()}T00:00:00.000Z`),
        mealType: MealType.LUNCH,
      },
    },
  });
}

async function expectTouchAndNoScroll(page: Page, name: string) {
  const box = await page.getByRole("button", { name, exact: true }).boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  const { sw, cw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(sw).toBeLessThanOrEqual(cw);
}

test.describe("nút Nhận đơn / Đóng đơn (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    if (!prisma) return;
    // Khoảng sát nửa đêm khung trưa không đủ dài để chạy hết test.
    test.skip(nowMinutesVn() >= 23 * 60 + 50, "quá sát nửa đêm giờ VN");
    saved = (await prisma.mealWindow.findMany()).map((r) => ({
      mealType: r.mealType,
      startTime: r.startTime,
      endTime: r.endTime,
    }));
    snapshotted = true;
    const id = randomBytes(4).toString("hex");
    username = `e2e-mt-${id}`;
    const shop = await prisma.shop.create({ data: { slug: `e2e-mt-${id}`, name: `Quán ${id}` } });
    shopId = shop.id;
    const other = await prisma.shop.create({
      data: { slug: `e2e-mt-b-${id}`, name: `Quán B ${id}` },
    });
    otherShopId = other.id;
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
    try {
      if (snapshotted) {
        if (saved.length > 0) {
          await prisma.$transaction([
            prisma.mealWindow.deleteMany(),
            prisma.mealWindow.createMany({ data: saved }),
          ]);
        } else {
          await prisma.mealWindow.deleteMany();
        }
      }
      const shopIds = [shopId, otherShopId].filter(Boolean);
      if (shopIds.length > 0) {
        await prisma.shopMeal.deleteMany({ where: { shopId: { in: shopIds } } });
      }
      if (accountId) {
        await prisma.account.deleteMany({ where: { id: accountId } });
      }
      if (shopIds.length > 0) {
        await prisma.shop.deleteMany({ where: { id: { in: shopIds } } });
      }
      if (username) {
        await prisma.loginAttempt.deleteMany({ where: { identifier: username } });
      }
    } finally {
      await prisma.$disconnect();
    }
  });

  test("ngoài khung giờ không thấy nút Nhận đơn", async ({ page }) => {
    await setWindowsAwayFromNow();
    await login(page);
    await expect(page.getByRole("button", { name: "Đăng xuất" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Nhận đơn|Đóng đơn/ })).toHaveCount(0);
    await page.goto("/quan/don");
    await expect(page.getByRole("button", { name: /Nhận đơn|Đóng đơn/ })).toHaveCount(0);
  });

  test("trong khung: mở → Đóng đơn → đóng ghi giờ → mở lại (360px, ≥44px)", async ({
    page,
  }) => {
    await setWindowsAroundNow();
    await login(page);
    expect(page.viewportSize()?.width).toBe(360);

    const openBtn = page.getByRole("button", { name: "Nhận đơn trưa", exact: true });
    await expect(openBtn).toBeVisible();
    await expectTouchAndNoScroll(page, "Nhận đơn trưa");

    const before = Date.now();
    await openBtn.click();
    const closeBtn = page.getByRole("button", { name: "Đóng đơn trưa", exact: true });
    await expect(closeBtn).toBeVisible();
    await expectTouchAndNoScroll(page, "Đóng đơn trưa");
    const opened = await todayLunch(shopId);
    expect(opened?.isOpen).toBe(true);
    expect(opened!.openAt.getTime()).toBeGreaterThanOrEqual(before - 5_000);
    expect(await todayLunch(otherShopId)).toBeNull();

    // Trạng thái giữ nguyên khi chuyển tab / tải lại.
    await page.goto("/quan/don");
    await expect(closeBtn).toBeVisible();

    const beforeClose = Date.now();
    await closeBtn.click();
    await expect(openBtn).toBeVisible();
    const closed = await todayLunch(shopId);
    expect(closed?.isOpen).toBe(false);
    expect(closed!.closeAt.getTime()).toBeGreaterThanOrEqual(beforeClose - 5_000);
    expect(closed!.closeAt.getTime()).toBeLessThanOrEqual(Date.now() + 5_000);

    await openBtn.click();
    await expect(closeBtn).toBeVisible();
    expect((await todayLunch(shopId))?.isOpen).toBe(true);
    expect(await todayLunch(otherShopId)).toBeNull();
  });
});
