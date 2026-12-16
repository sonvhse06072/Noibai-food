import { createHash, randomBytes } from "node:crypto";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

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

test.describe("header bảo mật", () => {
  test("trang chủ có 4 header bảo mật và không có X-Powered-By", async ({ request }) => {
    test.skip(!hasDb, "DATABASE_URL chưa được đặt");
    const res = await request.get("/");
    expect(res.ok()).toBe(true);
    const h = res.headers();
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["content-security-policy"]).toBe(
      "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
    );
    expect(h["x-powered-by"]).toBeUndefined();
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

/* ---------- PWA, robots, Open Graph, ảnh lazy (R5, R6, R7, R18) ---------- */

const NOINDEX_PAGES = ["/admin", "/quan/mon", "/quan/don", "/quan/qr", "/dang-nhap"];

/** Nội dung thẻ `<meta name="robots">`, hoặc "" khi trang không có thẻ (trang khách được lập chỉ mục). */
async function robotsMeta(page: Page): Promise<string> {
  const meta = page.locator('meta[name="robots"]');
  if ((await meta.count()) === 0) return "";
  return (await meta.first().getAttribute("content")) ?? "";
}

test.describe("PWA và robots", () => {
  test("/manifest.webmanifest trả 200, có tên, start_url, standalone, icon 192/512", async ({
    page,
    request,
  }) => {
    const res = await request.get("/manifest.webmanifest");
    expect(res.status()).toBe(200);
    const manifest = await res.json();
    expect(manifest.name).toBe("Nội Bài Food");
    expect(manifest.start_url).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.theme_color).toBe("#b45309");
    const sizes = (manifest.icons as { src: string; sizes: string }[]).map((i) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    for (const icon of manifest.icons as { src: string; type: string }[]) {
      const iconRes = await request.get(icon.src);
      expect(iconRes.status(), icon.src).toBe(200);
      expect(iconRes.headers()["content-type"]).toContain(icon.type);
    }

    // Trang có link manifest, favicon và apple-touch-icon.
    await page.goto("/dang-nhap");
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", /manifest\.webmanifest/);
    await expect(page.locator('link[rel="icon"]').first()).toHaveAttribute("href", /icon/);
    const apple = page.locator('link[rel="apple-touch-icon"]').first();
    await expect(apple).toHaveAttribute("href", /apple-icon/);
    const appleRes = await request.get((await apple.getAttribute("href"))!);
    expect(appleRes.status()).toBe(200);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#b45309");
  });

  test("/robots.txt trả 200 và chặn khu quản trị, khu quán, đăng nhập", async ({ request }) => {
    const res = await request.get("/robots.txt");
    expect(res.status()).toBe(200);
    const lines = (await res.text()).split("\n").map((l) => l.trim());
    for (const path of NOINDEX_PAGES) {
      expect(lines, path).toContain(`Disallow: ${path}`);
    }
    // Trang khách vẫn được lập chỉ mục.
    expect(lines).toContain("Allow: /");
    expect(lines).not.toContain("Disallow: /quan");
  });

  test("/dang-nhap có noindex", async ({ page }) => {
    await page.goto("/dang-nhap");
    expect(await robotsMeta(page)).toContain("noindex");
  });
});

/* ---------- Cần database ---------- */

const prisma = hasDb ? new PrismaClient() : null;
const tag = randomBytes(4).toString("hex");
const cookieName = process.env.SESSION_COOKIE_NAME || "noibai_session";

/** Ảnh nhúng (không cần file upload) cho món. */
const DISH_IMAGE =
  "data:image/svg+xml;utf8," +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#f59e0b"/></svg>');
/** Ảnh quán: đường dẫn tương đối, Open Graph phải đổi thành URL đầy đủ. */
const SHOP_IMAGE = "/icons/icon-512.png";

const seo = {
  shopId: "",
  plainShopId: "",
  accountIds: [] as string[],
  tokens: { ADMIN: "", SELLER: "" } as Record<"ADMIN" | "SELLER", string>,
};

test.describe("Open Graph, noindex và ảnh lazy (cần database)", () => {
  test.skip(!hasDb, "DATABASE_URL chưa được đặt");

  test.beforeAll(async () => {
    const db = prisma!;
    seo.shopId = (
      await db.shop.create({
        data: {
          slug: `e2e-seo-${tag}`,
          name: `Quán SEO ${tag}`,
          description: `Cơm ngon gần sân bay ${tag}`,
          saleMode: "ITEM",
          imageUrl: SHOP_IMAGE,
        },
      })
    ).id;
    for (let i = 0; i < 3; i++) {
      await db.dish.create({
        data: {
          shopId: seo.shopId,
          name: `Món ${i} ${tag}`,
          unitPriceVnd: 30_000,
          imageUrl: DISH_IMAGE,
          sortOrder: i,
        },
      });
    }
    seo.plainShopId = (
      await db.shop.create({
        data: { slug: `e2e-seo-plain-${tag}`, name: `Quán trơn ${tag}`, saleMode: "ITEM" },
      })
    ).id;

    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    for (const role of [Role.ADMIN, Role.SELLER] as const) {
      const token = randomBytes(32).toString("base64url");
      const account = await db.account.create({
        data: {
          username: `e2e-seo-${role.toLowerCase()}-${tag}`,
          displayName: "SEO",
          passwordHash: "seo-no-login",
          role,
          shopId: role === Role.SELLER ? seo.shopId : null,
          sessions: {
            create: { tokenHash: createHash("sha256").update(token, "utf8").digest("hex"), expiresAt },
          },
        },
      });
      seo.accountIds.push(account.id);
      seo.tokens[role] = token;
    }
  });

  test.afterAll(async () => {
    if (!prisma) return;
    await prisma.account.deleteMany({ where: { id: { in: seo.accountIds } } });
    await prisma.shop.deleteMany({ where: { id: { in: [seo.shopId, seo.plainShopId].filter(Boolean) } } });
    await prisma.$disconnect();
  });

  test("trang quán có og:title, og:description, og:image là ảnh quán", async ({ page }) => {
    await page.goto(`/quan/${seo.shopId}`);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", `Quán SEO ${tag}`);
    await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
      "content",
      `Cơm ngon gần sân bay ${tag}`,
    );
    const ogImage = await page.locator('meta[property="og:image"]').getAttribute("content");
    expect(ogImage).toMatch(/^https?:\/\/[^/]+\/icons\/icon-512\.png$/);
    await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute("content", "Nội Bài Food");
    // Trang khách được lập chỉ mục.
    expect(await robotsMeta(page)).not.toContain("noindex");

    // Quán chưa có ảnh và chưa có mô tả: vẫn có og:title, mô tả mặc định, ảnh icon app.
    await page.goto(`/quan/${seo.plainShopId}`);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", `Quán trơn ${tag}`);
    await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
      "content",
      new RegExp(`Quán trơn ${tag}`),
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", /icon-512\.png$/);
  });

  test("trang chủ có Open Graph", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", "Nội Bài Food");
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", /icon-512\.png$/);
  });

  test("ảnh đầu trang tải ngay, ảnh còn lại lazy và có width/height", async ({ page }) => {
    await page.goto(`/quan/${seo.shopId}`);
    const header = page.locator("article header img");
    await expect(header).toHaveAttribute("loading", "eager");
    await expect(header).toHaveAttribute("width", "80");
    await expect(header).toHaveAttribute("height", "80");

    const dishImages = page.locator("li[data-retail-dish-id] img");
    await expect(dishImages).toHaveCount(3);
    for (const img of await dishImages.all()) {
      await expect(img).toHaveAttribute("loading", "lazy");
      await expect(img).toHaveAttribute("width", "64");
      await expect(img).toHaveAttribute("height", "64");
    }

    // Trang chủ: mọi ảnh quán có width/height; ảnh sau hai quán đầu là lazy.
    await page.goto("/");
    const shopImages = page.locator('ul[aria-label="Danh sách quán"] > li img');
    await expect(shopImages.first()).toBeVisible();
    const attrs = await shopImages.evaluateAll((imgs) =>
      imgs.map((img) => ({
        loading: img.getAttribute("loading"),
        width: img.getAttribute("width"),
        height: img.getAttribute("height"),
        index: [...img.closest("ul")!.children].indexOf(img.closest("li")!),
      })),
    );
    for (const a of attrs) {
      expect(a.width).toBe("80");
      expect(a.height).toBe("80");
      expect(a.loading).toBe(a.index < 2 ? "eager" : "lazy");
    }
  });

  test("khu quản trị và khu quán có noindex", async ({ page, context, baseURL }) => {
    const url = new URL(baseURL!);
    const pages: ["ADMIN" | "SELLER", string][] = [
      // /admin chuyển tiếp sang /admin/quan; dùng trang không chuyển hướng.
      ["ADMIN", "/admin/quan"],
      ["SELLER", "/quan/mon"],
      ["SELLER", "/quan/don"],
      ["SELLER", "/quan/qr"],
    ];
    for (const [role, path] of pages) {
      await context.clearCookies();
      await context.addCookies([
        { name: cookieName, value: seo.tokens[role], domain: url.hostname, path: "/" },
      ]);
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      expect(await robotsMeta(page), path).toContain("noindex");
    }
  });
});
