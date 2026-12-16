import { randomBytes } from "node:crypto";
import path from "node:path";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "../src/lib/auth/password";

// Nút "Thêm vào màn hình chính" ở / và /quan (WO #220). Trang / liệt kê quán nên cần database.
const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = hasDb ? new PrismaClient() : null;
const PASSWORD = "mat-khau-thu-nghiem-1";
const tag = randomBytes(4).toString("hex");
const username = `e2e-ia-${tag}`;
let shopId = "";
let accountId = "";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const ADD = "Thêm vào màn hình chính";

/** Phát `beforeinstallprompt` giả (lặp tới khi trang đã hydrate và nút hiện). */
async function fireBeforeInstallPrompt(page: Page) {
  await expect(async () => {
    await page.evaluate(() => {
      const event = new Event("beforeinstallprompt", { cancelable: true }) as Event & {
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: string }>;
      };
      event.prompt = async () => {
        (window as unknown as { __prompted: number }).__prompted =
          ((window as unknown as { __prompted?: number }).__prompted ?? 0) + 1;
      };
      event.userChoice = Promise.resolve({ outcome: "dismissed" });
      window.dispatchEvent(event);
    });
    await expect(page.getByRole("button", { name: ADD })).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
}

/** Đợi component đã chạy kiểm tra "đã cài" (để khẳng định nút không hiện là đúng, không phải chưa hydrate). */
async function waitStandaloneChecked(page: Page) {
  await page.waitForFunction(() => (window as unknown as { __standaloneChecked?: boolean }).__standaloneChecked === true);
}

async function prompted(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __prompted?: number }).__prompted ?? 0);
}

async function expectNoHorizontalScroll(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(sw).toBeLessThanOrEqual(cw);
}

async function axeViolations(page: Page): Promise<Array<{ id: string; targets: string[] }>> {
  await page.addScriptTag({ path: path.join(process.cwd(), "node_modules/axe-core/axe.min.js") });
  return page.evaluate(async () => {
    const w = window as unknown as {
      axe: { run: (ctx: Document) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown[] }> }> }> };
    };
    const res = await w.axe.run(document);
    return res.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target.map(String).join(" ")) }));
  });
}

async function expectAddButtonOk(page: Page) {
  expect(page.viewportSize()?.width).toBe(360);
  for (const name of [ADD, "Để sau"]) {
    const box = await page.getByRole("button", { name }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  }
  await expectNoHorizontalScroll(page);
  expect(await axeViolations(page)).toEqual([]);
}

test.describe("nút Thêm vào màn hình chính (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    if (!prisma) return;
    const shop = await prisma.shop.create({ data: { slug: `e2e-ia-${tag}`, name: `Quán cài app ${tag}` } });
    shopId = shop.id;
    accountId = (
      await prisma.account.create({
        data: {
          username,
          displayName: `Tài khoản ${username}`,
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

  test.beforeEach(async ({ page }) => {
    // Đánh dấu khi component đã kiểm tra chế độ standalone (đọc matchMedia display-mode).
    await page.addInitScript(() => {
      const orig = window.matchMedia.bind(window);
      window.matchMedia = (query: string) => {
        if (query.includes("display-mode")) {
          (window as unknown as { __standaloneChecked: boolean }).__standaloneChecked = true;
        }
        return orig(query);
      };
    });
  });

  test("/: không có sự kiện thì không hiện; có beforeinstallprompt thì hiện, bấm gọi prompt()", async ({ page }) => {
    await page.goto("/");
    await waitStandaloneChecked(page);
    await expect(page.getByRole("heading", { level: 1, name: "Chọn quán" })).toBeVisible();
    await expect(page.getByRole("button", { name: ADD })).toHaveCount(0);

    await fireBeforeInstallPrompt(page);
    await expectAddButtonOk(page);
    await page.getByRole("button", { name: ADD }).click();
    await expect.poll(() => prompted(page)).toBe(1);
    await expect(page.getByRole("button", { name: ADD })).toHaveCount(0);
  });

  test("/: 'Để sau' ẩn gợi ý và không hiện lại khi tải lại trang", async ({ page }) => {
    await page.goto("/");
    await fireBeforeInstallPrompt(page);
    await page.getByRole("button", { name: "Để sau" }).click();
    await expect(page.getByTestId("install-app")).toHaveCount(0);
    expect(await prompted(page)).toBe(0);

    await page.reload();
    await waitStandaloneChecked(page);
    await page.evaluate(() => window.dispatchEvent(new Event("beforeinstallprompt", { cancelable: true })));
    await expect(page.getByTestId("install-app")).toHaveCount(0);
    // Khu quán dùng cùng lựa chọn (cùng trình duyệt).
    const at = await page.evaluate(() => localStorage.getItem("install-prompt:dismissed-at"));
    expect(Number(at)).toBeGreaterThan(0);
  });

  test("/quan: có beforeinstallprompt thì hiện trên layout quán, bấm gọi prompt()", async ({ page }) => {
    await page.goto("/dang-nhap");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Tên đăng nhập").fill(username);
    await page.getByLabel("Mật khẩu").fill(PASSWORD);
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    await expect(page).toHaveURL(/\/quan\/mon$/);

    await fireBeforeInstallPrompt(page);
    await expectAddButtonOk(page);
    await page.getByRole("button", { name: ADD }).click();
    await expect.poll(() => prompted(page)).toBe(1);

    // Cũng có ở tab Đơn (layout chung của quán).
    await page.goto("/quan/don");
    await fireBeforeInstallPrompt(page);
  });

  test.describe("iPhone Safari", () => {
    test.use({ userAgent: IPHONE_SAFARI });

    test("bấm nút mở hộp hướng dẫn Chia sẻ → Thêm vào MH chính", async ({ page }) => {
      await page.goto("/");
      const add = page.getByRole("button", { name: ADD });
      await expect(add).toBeVisible();
      await expectAddButtonOk(page);
      await add.click();
      const dialog = page.getByRole("dialog", { name: ADD });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("Bấm nút Chia sẻ ở thanh dưới, chọn 'Thêm vào MH chính'");
      expect(await axeViolations(page)).toEqual([]);
      await dialog.getByRole("button", { name: "Đã hiểu" }).click();
      await expect(dialog).toBeHidden();
    });

    test("đã chạy dạng app (navigator.standalone) thì không hiện nút", async ({ page }) => {
      await page.addInitScript(() => {
        Object.defineProperty(window.navigator, "standalone", {
          configurable: true,
          get: () => {
            (window as unknown as { __standaloneChecked: boolean }).__standaloneChecked = true;
            return true;
          },
        });
      });
      await page.goto("/");
      await waitStandaloneChecked(page);
      await expect(page.getByRole("heading", { level: 1, name: "Chọn quán" })).toBeVisible();
      await expect(page.getByRole("button", { name: ADD })).toHaveCount(0);
    });
  });

  test("chế độ standalone (display-mode) thì không hiện nút dù có beforeinstallprompt", async ({ page }) => {
    await page.addInitScript(() => {
      const orig = window.matchMedia.bind(window);
      window.matchMedia = (query: string) => {
        const result = orig(query);
        if (query.includes("display-mode: standalone")) {
          return { matches: true, media: query } as MediaQueryList;
        }
        return result;
      };
    });
    await page.goto("/");
    await waitStandaloneChecked(page);
    const notPrevented = await page.evaluate(() =>
      window.dispatchEvent(new Event("beforeinstallprompt", { cancelable: true })),
    );
    expect(notPrevented).toBe(true);
    await expect(page.getByTestId("install-app")).toHaveCount(0);
  });
});
