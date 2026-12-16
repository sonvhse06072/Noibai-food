import { expect, test } from "@playwright/test";

// Trang chủ (danh sách quán) đọc database.
const hasDb = Boolean(process.env.DATABASE_URL);

test.describe("trang chủ mobile 360px", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test("hiển thị danh sách quán và không kéo ngang", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.ok()).toBe(true);

    expect(page.viewportSize()?.width).toBe(360);

    await expect(page.getByRole("link", { name: "Nội Bài Food" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Chọn quán" })).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > window.innerWidth;
    });

    expect(hasHorizontalOverflow).toBe(false);
  });
});

test.describe("trang 404 tiếng Việt", () => {
  test("URL không tồn tại hiện trang 404 có nút về trang chủ", async ({ page }) => {
    const response = await page.goto("/khong-ton-tai-xyz");
    expect(response?.status()).toBe(404);

    await expect(page.getByRole("heading", { name: "Không tìm thấy trang" })).toBeVisible();
    await expect(page).toHaveTitle("Không tìm thấy trang · Nội Bài Food");

    const home = page.getByRole("link", { name: "Về trang chủ" });
    await expect(home).toBeVisible();
    await expect(home).toHaveAttribute("href", "/");
  });
});

test.describe("tiêu đề trang", () => {
  test("trang không cần DB kết thúc bằng · Nội Bài Food", async ({ page }) => {
    await page.goto("/tra-cuu");
    await expect(page).toHaveTitle("Tra cứu đơn · Nội Bài Food");

    await page.goto("/dang-nhap");
    await expect(page).toHaveTitle("Đăng nhập · Nội Bài Food");
  });

  test("trang chủ có tiêu đề riêng", async ({ page }) => {
    test.skip(!hasDb, "DATABASE_URL chưa được đặt");
    await page.goto("/");
    await expect(page).toHaveTitle("Chọn quán · Nội Bài Food");
  });
});
