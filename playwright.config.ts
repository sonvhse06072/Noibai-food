import { defineConfig, devices } from "@playwright/test";

// Specs that rewrite the shared meal windows (MealWindow) run after the rest,
// one project at a time, so they never race each other or e2e/admin-windows.spec.ts.
const MEAL_WINDOW_SPECS = /quan-meal-toggle\.spec\.ts$/;
const ORDER_SPECS = /khach-order\.spec\.ts$/;
// Live orders (SSE) also set the meal windows around "now"; run after the ordering spec.
const LIVE_SPECS = /quan-live\.spec\.ts$/;
// Customer amend/cancel shares the per-IP lookup limit (one key for all e2e requests);
// run it last so it never races e2e/khach-lookup.spec.ts for that budget.
const AMEND_SPECS = /khach-amend\.spec\.ts$/;

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000";

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  // Một server `next dev` dùng chung cho mọi worker: mặc định Playwright mở số worker bằng
  // nửa số lõi (12 trên máy 24 lõi), khi máy bận trang admin bị kẹt (đăng nhập, goto quá hạn).
  // Cố định 4; đặt PLAYWRIGHT_WORKERS để đổi.
  workers: Number(process.env.PLAYWRIGHT_WORKERS) || 4,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL,
    viewport: { width: 360, height: 740 },
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "mobile-chromium",
      testIgnore: [MEAL_WINDOW_SPECS, ORDER_SPECS, LIVE_SPECS, AMEND_SPECS],
      use: {
        ...devices["Pixel 5"],
        viewport: { width: 360, height: 740 },
      },
    },
    {
      // Specs that rewrite the shared meal windows (MealWindow); run after the
      // rest so they never race e2e/admin-windows.spec.ts.
      name: "mobile-chromium-meal-windows",
      testMatch: MEAL_WINDOW_SPECS,
      dependencies: ["mobile-chromium"],
      use: {
        ...devices["Pixel 5"],
        viewport: { width: 360, height: 740 },
      },
    },
    {
      // Customer ordering also sets the meal windows around "now".
      name: "mobile-chromium-order",
      testMatch: ORDER_SPECS,
      dependencies: ["mobile-chromium-meal-windows"],
      use: {
        ...devices["Pixel 5"],
        viewport: { width: 360, height: 740 },
      },
    },
    {
      name: "mobile-chromium-live",
      testMatch: LIVE_SPECS,
      dependencies: ["mobile-chromium-order"],
      use: {
        ...devices["Pixel 5"],
        viewport: { width: 360, height: 740 },
      },
    },
    {
      name: "mobile-chromium-amend",
      testMatch: AMEND_SPECS,
      dependencies: ["mobile-chromium-live"],
      use: {
        ...devices["Pixel 5"],
        viewport: { width: 360, height: 740 },
      },
    },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: "npm run dev -- --hostname 127.0.0.1 --port 3000",
        // Readiness probe on a page that does not need the database ("/" lists
        // shops and fails until migrations ran or when DATABASE_URL is unset).
        url: `${baseURL}/dang-nhap`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
