import { randomBytes } from "node:crypto";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";

const PASSWORD = "mat-khau-admin-thu-1";

test.describe("chặn route khung giờ khi chưa đăng nhập", () => {
  test("/admin/khung-gio chuyển về /dang-nhap", async ({ page }) => {
    await page.goto("/admin/khung-gio");
    await expect(page).toHaveURL(/\/dang-nhap$/);
  });
});

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
let adminId: string | null = null;
let adminName = "";
let saved: { mealType: "LUNCH" | "DINNER"; startTime: string; endTime: string }[] = [];

async function assertNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
}

test.describe("admin khung giờ (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.afterAll(async () => {
    if (!prisma) return;
    // restore original windows
    await prisma.mealWindow.deleteMany();
    if (saved.length > 0) await prisma.mealWindow.createMany({ data: saved });
    if (adminId) {
      await prisma.account.deleteMany({ where: { id: adminId } });
      await prisma.loginAttempt.deleteMany({ where: { identifier: adminName } });
    }
    await prisma.$disconnect();
  });

  test("admin sửa khung trưa và tối, giá trị sai hiện lỗi tiếng Việt (360px)", async ({
    page,
  }) => {
    saved = (await prisma!.mealWindow.findMany()).map((r) => ({
      mealType: r.mealType,
      startTime: r.startTime,
      endTime: r.endTime,
    }));
    adminName = `e2e-admin-win-${randomBytes(4).toString("hex")}`;
    const admin = await prisma!.account.create({
      data: {
        username: adminName,
        displayName: "Admin khung giờ",
        passwordHash: await hashPassword(PASSWORD, 4),
        role: Role.ADMIN,
      },
    });
    adminId = admin.id;

    await page.goto("/dang-nhap");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Tên đăng nhập").fill(adminName);
    await page.getByLabel("Mật khẩu").fill(PASSWORD);
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    await expect(page).toHaveURL(/\/admin\/quan$/);
    expect(page.viewportSize()?.width).toBe(360);

    await page
      .getByRole("navigation", { name: "Điều hướng quản trị" })
      .getByRole("link", { name: "Khung giờ", exact: true })
      .click();
    await expect(page).toHaveURL(/\/admin\/khung-gio$/);
    await page.waitForLoadState("networkidle");
    await assertNoHorizontalOverflow(page);

    const submit = page.getByRole("button", { name: "Lưu khung giờ" });
    expect((await submit.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

    // Giá trị sai: bắt đầu >= kết thúc
    await page.getByLabel(/Giờ bắt đầu bữa trưa/).fill("14:00");
    await page.getByLabel(/Giờ kết thúc bữa trưa/).fill("10:00");
    await submit.click();
    const form = page.locator("form");
    await expect(
      form.getByText("Giờ bắt đầu phải nhỏ hơn giờ kết thúc.", { exact: true }),
    ).toBeVisible();
    await expect(form.getByRole("alert")).toContainText(
      "Vui lòng kiểm tra lại các khung giờ.",
    );
    await assertNoHorizontalOverflow(page);

    // Khung trưa và tối chồng nhau: báo lỗi, dữ liệu cũ không đổi
    const before = await prisma!.mealWindow.findMany({ orderBy: { mealType: "asc" } });
    await page.getByLabel(/Giờ bắt đầu bữa trưa/).fill("10:00");
    await page.getByLabel(/Giờ kết thúc bữa trưa/).fill("15:00");
    await page.getByLabel(/Giờ bắt đầu bữa tối/).fill("14:00");
    await page.getByLabel(/Giờ kết thúc bữa tối/).fill("20:00");
    await submit.click();
    await expect(
      form.getByText("Khung giờ bữa trưa và bữa tối không được chồng nhau.", {
        exact: true,
      }),
    ).toBeVisible();
    const after = await prisma!.mealWindow.findMany({ orderBy: { mealType: "asc" } });
    expect(after).toEqual(before);

    // Giá trị hợp lệ
    await page.getByLabel(/Giờ bắt đầu bữa trưa/).fill("10:30");
    await page.getByLabel(/Giờ kết thúc bữa trưa/).fill("13:15");
    await page.getByLabel(/Giờ bắt đầu bữa tối/).fill("16:45");
    await page.getByLabel(/Giờ kết thúc bữa tối/).fill("20:30");
    await submit.click();
    await expect(
      form.getByText("Đã lưu khung giờ.", { exact: true }),
    ).toBeVisible();

    const rows = await prisma!.mealWindow.findMany();
    const by = Object.fromEntries(rows.map((r) => [r.mealType, r]));
    expect([by.LUNCH.startTime, by.LUNCH.endTime]).toEqual(["10:30", "13:15"]);
    expect([by.DINNER.startTime, by.DINNER.endTime]).toEqual(["16:45", "20:30"]);

    await page.reload();
    await expect(page.getByLabel(/Giờ bắt đầu bữa trưa/)).toHaveValue("10:30");
  });
});
