import { defineConfig, devices } from "@playwright/test";

const SERIAL_SPECS = /quan-meal-toggle\.spec\.ts$/;

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000";

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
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
      testIgnore: SERIAL_SPECS,
      use: {
        ...devices["Pixel 5"],
        viewport: { width: 360, height: 740 },
      },
    },
    {
      // Specs that rewrite the shared meal windows (MealWindow); run after the
      // rest so they never race e2e/admin-windows.spec.ts.
      name: "mobile-chromium-meal-windows",
      testMatch: SERIAL_SPECS,
      dependencies: ["mobile-chromium"],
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
