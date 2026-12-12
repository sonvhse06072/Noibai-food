import { expect, test } from "@playwright/test";

test.describe("trang chủ mobile 360px", () => {
  test("hiển thị nội dung giữ chỗ và không kéo ngang", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.ok()).toBe(true);

    expect(page.viewportSize()?.width).toBe(360);

    await expect(
      page.getByRole("heading", { name: "Nội Bài Food" })
    ).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > window.innerWidth;
    });

    expect(hasHorizontalOverflow).toBe(false);
  });
});
