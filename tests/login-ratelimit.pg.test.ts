import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Đếm số lần so mật khẩu (thật hoặc với hash giả cho tên không tồn tại).
const compares = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/lib/auth/password", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/auth/password")>();
  return {
    ...orig,
    verifyPassword: async (...args: Parameters<typeof orig.verifyPassword>) => {
      compares.count++;
      return orig.verifyPassword(...args);
    },
    verifyAgainstDummy: async (...args: Parameters<typeof orig.verifyAgainstDummy>) => {
      compares.count++;
      return orig.verifyAgainstDummy(...args);
    },
  };
});

import { authenticate, type LoginResult } from "@/lib/auth/login";
import { hashPassword } from "@/lib/auth/password";
import { LOGIN_ATTEMPT_RETENTION_MS, loginKeys } from "@/lib/auth/ratelimit";
import { prisma } from "@/lib/db";

const hasDb = Boolean(process.env.DATABASE_URL);
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

describe.skipIf(!hasDb)("giới hạn đăng nhập trên Postgres thật", () => {
  const tag = randomBytes(4).toString("hex");
  const PASSWORD = "mat-khau-dung-pg";
  const admin = `rl-admin-${tag}`;
  const attackerIp = `203.0.113.${tag}`;
  const ownerIp = `198.51.100.${tag}`;
  let accountId = "";

  const isInvalid = (r: LoginResult) => !r.ok && r.reason === "invalid_credentials";
  const isLimited = (r: LoginResult) => !r.ok && r.reason === "rate_limited";

  async function cleanup() {
    await prisma.loginAttempt.deleteMany({ where: { identifier: { contains: tag } } });
  }

  beforeAll(async () => {
    execFileSync(path.join(repoRoot, "node_modules", ".bin", "prisma"), ["migrate", "deploy"], {
      cwd: repoRoot,
      stdio: "inherit",
      env: process.env,
      timeout: 120_000,
    });
    const account = await prisma.account.create({
      data: {
        username: admin,
        displayName: `Admin ${tag}`,
        passwordHash: await hashPassword(PASSWORD, 4),
        role: "ADMIN",
      },
    });
    accountId = account.id;
  });

  beforeEach(async () => {
    await cleanup();
    compares.count = 0;
  });

  afterAll(async () => {
    await cleanup();
    await prisma.loginAttempt.deleteMany({ where: { identifier: { startsWith: `old-${tag}` } } });
    if (accountId) await prisma.account.deleteMany({ where: { id: accountId } });
    await prisma.$disconnect();
  });

  it("20 request sai song song cho cùng tên chỉ được tối đa 5 lượt so mật khẩu", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => authenticate(admin, "sai", attackerIp)),
    );
    expect(compares.count).toBeLessThanOrEqual(5);
    expect(compares.count).toBeGreaterThan(0);
    expect(results.every((r) => isInvalid(r) || isLimited(r))).toBe(true);
    const pair = await prisma.loginAttempt.findUnique({
      where: { identifier: loginKeys(admin, attackerIp).pair },
    });
    expect(pair?.failedCount).toBeLessThanOrEqual(5);

    // Cả mật khẩu đúng từ IP đang dò cũng bị chặn, và không tốn lượt so.
    compares.count = 0;
    expect(await authenticate(admin, PASSWORD, attackerIp)).toMatchObject({
      reason: "rate_limited",
    });
    expect(compares.count).toBe(0);
  });

  it("IP khác vẫn đăng nhập đúng được admin khi admin đang bị một IP dò sai", async () => {
    await Promise.all(Array.from({ length: 30 }, () => authenticate(admin, "sai", attackerIp)));
    for (let i = 0; i < 10; i++) await authenticate(admin, "sai", attackerIp);
    expect(await authenticate(admin, PASSWORD, attackerIp)).toMatchObject({
      reason: "rate_limited",
    });

    const res = await authenticate(admin, PASSWORD, ownerIp);
    expect(res).toMatchObject({ ok: true, user: { username: admin, role: "ADMIN" } });
  });

  it("một IP thử sai nhiều tên thì bị chặn sau 20 lần", async () => {
    const results: LoginResult[] = [];
    for (let i = 0; i < 25; i++) {
      results.push(await authenticate(`ten-${tag}-${i}`, "sai", attackerIp));
    }
    expect(results.slice(0, 19).every(isInvalid)).toBe(true);
    expect(results.slice(19).every(isLimited)).toBe(true);
    expect(compares.count).toBe(20);
    const ip = await prisma.loginAttempt.findUnique({
      where: { identifier: loginKeys("x", attackerIp).ip },
    });
    expect(ip?.failedCount).toBe(20);
    // Kể cả tài khoản có thật với mật khẩu đúng.
    expect(await authenticate(admin, PASSWORD, attackerIp)).toMatchObject({
      reason: "rate_limited",
    });
  });

  it("song song: một IP dò nhiều tên không vượt quá 20 lượt so mật khẩu", async () => {
    await Promise.all(
      Array.from({ length: 40 }, (_, i) => authenticate(`ss-${tag}-${i}`, "sai", attackerIp)),
    );
    expect(compares.count).toBeLessThanOrEqual(20);
  });

  it("bản tin lỗi giống nhau cho tên có và không tồn tại", async () => {
    const known = await authenticate(admin, "sai", `192.0.2.${tag}`);
    const unknown = await authenticate(`khong-co-${tag}`, "sai", `192.0.2.${tag}`);
    expect(known).toEqual({ ok: false, reason: "invalid_credentials" });
    expect(unknown).toEqual(known);
  });

  it("bản ghi LoginAttempt cũ hơn 1 ngày bị dọn khi có người đăng nhập", async () => {
    const old = new Date(Date.now() - LOGIN_ATTEMPT_RETENTION_MS - 60_000);
    const recent = new Date(Date.now() - LOGIN_ATTEMPT_RETENTION_MS + 3_600_000);
    await prisma.loginAttempt.createMany({
      data: [
        { identifier: `old-${tag}-a`, failedCount: 3, createdAt: old, updatedAt: old },
        { identifier: `old-${tag}-b`, failedCount: 1, createdAt: recent, updatedAt: recent },
      ],
    });
    expect(
      (await prisma.loginAttempt.findUnique({ where: { identifier: `old-${tag}-a` } }))?.updatedAt,
    ).toEqual(old);

    await authenticate(admin, PASSWORD, ownerIp);

    const left = await prisma.loginAttempt.findMany({
      where: { identifier: { startsWith: `old-${tag}` } },
      select: { identifier: true },
    });
    expect(left.map((r) => r.identifier)).toEqual([`old-${tag}-b`]);
  });
});
