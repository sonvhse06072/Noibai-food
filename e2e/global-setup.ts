import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { PrismaClient, Role } from "@prisma/client";
import type { FullConfig } from "@playwright/test";

/**
 * DB-backed E2E tests run only when DATABASE_URL is set. Make sure that
 * database has the schema first (a fresh CI Postgres has no tables), so the
 * tests never fail with Prisma P2021. `migrate deploy` is idempotent.
 *
 * Then warm up the dev server: `next dev` compiles each route on its first
 * request, one at a time. With 12 workers starting together, the first wave of
 * tests (admin + seller pages) queued behind each other's cold compiles and
 * waits of 5 s (URL after login) or the 30 s test budget ran out at random.
 * Requesting every app route once here, before any test starts, removes that
 * race. The webServer is already up when global setup runs.
 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  const prismaBin = path.resolve(
    __dirname,
    "..",
    "node_modules",
    ".bin",
    process.platform === "win32" ? "prisma.cmd" : "prisma",
  );
  execFileSync(prismaBin, ["migrate", "deploy"], {
    cwd: path.resolve(__dirname, ".."),
    stdio: "inherit",
    env: process.env,
  });

  // Every e2e request shares one client key ("direct"), so failed logins from
  // earlier runs would add up on the per-address login limit (20 / 15 min).
  const prisma = new PrismaClient();
  try {
    await prisma.loginAttempt.deleteMany({ where: { identifier: { startsWith: "ip:" } } });
  } finally {
    await prisma.$disconnect();
  }

  const baseURL = config.projects[0]?.use.baseURL;
  if (baseURL) await warmUpRoutes(baseURL);
}

const WARM_UP_TIMEOUT_MS = 120_000;

/** Same scheme as src/lib/auth/session.ts: only the SHA-256 of the token is stored. */
function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

async function warmUpRoutes(baseURL: string): Promise<void> {
  const prisma = new PrismaClient();
  const tag = randomBytes(4).toString("hex");
  const cookieName = process.env.SESSION_COOKIE_NAME || "noibai_session";
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  const started = Date.now();
  let shopId: string | null = null;
  const accountIds: string[] = [];
  try {
    // Quán COMBO để mở được cả Suất mẫu / Mức giá.
    shopId = (
      await prisma.shop.create({
        data: { slug: `e2e-warmup-${tag}`, name: `Warm-up ${tag}`, saleMode: "COMBO" },
      })
    ).id;
    const cookies: Record<"ADMIN" | "SELLER", string> = { ADMIN: "", SELLER: "" };
    for (const role of [Role.ADMIN, Role.SELLER] as const) {
      const token = randomBytes(32).toString("base64url");
      const account = await prisma.account.create({
        data: {
          username: `e2e-warmup-${role.toLowerCase()}-${tag}`,
          displayName: "Warm-up",
          // Không đăng nhập bằng mật khẩu: phiên được tạo thẳng bên dưới.
          passwordHash: "warm-up-no-login",
          role,
          shopId: role === Role.SELLER ? shopId : null,
          sessions: { create: { tokenHash: hashToken(token), expiresAt } },
        },
      });
      accountIds.push(account.id);
      cookies[role] = `${cookieName}=${token}`;
    }

    const routes: [string, string][] = [
      ["", "/dang-nhap"],
      ["", "/"],
      ["", `/quan/${shopId}`],
      ["", `/quan/${shopId}/dat-don`],
      ["", "/tra-cuu"],
      [cookies.ADMIN, "/admin"],
      [cookies.ADMIN, "/admin/quan"],
      [cookies.ADMIN, "/admin/quan/them"],
      [cookies.ADMIN, `/admin/quan/${shopId}/sua`],
      [cookies.ADMIN, "/admin/diem-giao"],
      [cookies.ADMIN, "/admin/diem-giao/them"],
      [cookies.ADMIN, "/admin/diem-giao/warm-up/sua"],
      [cookies.ADMIN, "/admin/tai-khoan"],
      [cookies.ADMIN, "/admin/tai-khoan/them"],
      [cookies.ADMIN, "/admin/tai-khoan/warm-up/dat-lai-mat-khau"],
      [cookies.ADMIN, "/admin/khung-gio"],
      [cookies.SELLER, "/quan"],
      [cookies.SELLER, "/quan/mon"],
      [cookies.SELLER, "/quan/mon/them"],
      [cookies.SELLER, "/quan/mon/warm-up/sua"],
      [cookies.SELLER, "/quan/mon/suat"],
      [cookies.SELLER, "/quan/mon/suat/them"],
      [cookies.SELLER, "/quan/mon/suat/warm-up/sua"],
      [cookies.SELLER, "/quan/mon/gia"],
      [cookies.SELLER, "/quan/don"],
      [cookies.SELLER, "/quan/qr"],
      // Route handler và trang lỗi: nếu không làm nóng, chúng biên dịch giữa lượt chạy
      // (1–2 s mỗi cái) và chặn mọi request khác trong lúc đó.
      [cookies.SELLER, "/api/quan/events"],
      ["", `/uploads/${"0".repeat(32)}.png`],
      ["", `/khong-ton-tai-${tag}`],
      ["", "/manifest.webmanifest"],
      ["", "/robots.txt"],
    ];
    // Lần lượt từng route: dev server biên dịch tuần tự, gửi song song cũng không nhanh hơn.
    for (const [cookie, route] of routes) {
      try {
        const res = await fetch(new URL(route, baseURL), {
          headers: cookie ? { cookie } : {},
          redirect: "manual",
          signal: AbortSignal.timeout(WARM_UP_TIMEOUT_MS),
        });
        // /api/quan/events là luồng SSE không bao giờ kết thúc: có header là đủ.
        if (res.headers.get("content-type")?.startsWith("text/event-stream")) await res.body?.cancel();
        else await res.arrayBuffer();
      } catch (err) {
        // Chỉ là làm nóng: lỗi ở đây không chặn test, test sẽ tự báo nếu route hỏng.
        console.warn(`[e2e warm-up] ${route}: ${(err as Error).message}`);
      }
    }
    console.log(`[e2e warm-up] ${routes.length} routes in ${Date.now() - started} ms`);
  } catch (err) {
    console.warn(`[e2e warm-up] skipped: ${(err as Error).message}`);
  } finally {
    if (accountIds.length > 0) {
      await prisma.account.deleteMany({ where: { id: { in: accountIds } } });
    }
    if (shopId) await prisma.shop.deleteMany({ where: { id: shopId } });
    await prisma.$disconnect();
  }
}
