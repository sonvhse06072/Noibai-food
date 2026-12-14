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
