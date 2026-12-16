import type { Account, LoginAttempt, Session } from "@prisma/client";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SESSION_COOKIE_NAME,
  buildClearedSessionCookie,
  buildSessionCookie,
  readSessionToken,
  setSessionCookie,
  type SessionCookieOptions,
} from "@/lib/auth/cookie";
import { AuthError, requireAdmin, requireSeller, requireSession } from "@/lib/auth/guards";
import { authenticate, normalizeUsername, type LoginDb } from "@/lib/auth/login";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { createShopEventStream, shopListenerCount } from "@/lib/order/events";
import { DIRECT_CLIENT_KEY } from "@/lib/client-ip";
import {
  LOCKOUT_MS,
  LOGIN_ATTEMPT_RETENTION_MS,
  LOGIN_LIMITS,
  MAX_FAILED_ATTEMPTS,
  loginAttemptWhereForUser,
  loginIdentifier,
  loginKeys,
  normalizeUsername as normalizeUsernameFromRateLimit,
  pruneLoginAttempts,
  releaseLoginAttempt,
  reserveLoginAttempt,
  type RateLimitDb,
} from "@/lib/auth/ratelimit";
import {
  createSession,
  deleteSession,
  hashSessionToken,
  validateSession,
  type SessionDb,
} from "@/lib/auth/session";

/* ------------------------------------------------------------------ */
/* In-memory stand-in for the Prisma delegates used by the auth lib.   */
/* ------------------------------------------------------------------ */

type Where = Record<string, unknown>;
const toNum = (x: unknown) => (x instanceof Date ? x.getTime() : x);
const matches = (row: Record<string, unknown>, where: Where): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (k === "OR") return (v as Where[]).some((w) => matches(row, w));
    const actual = row[k];
    if (v && typeof v === "object" && !(v instanceof Date)) {
      const cond = v as Record<string, unknown>;
      const a = toNum(actual);
      for (const [op, raw] of Object.entries(cond)) {
        if (raw === undefined) continue;
        if (op === "in") {
          if (!(raw as unknown[]).includes(actual)) return false;
          continue;
        }
        if (op === "startsWith") {
          if (typeof actual !== "string" || !actual.startsWith(raw as string)) return false;
          continue;
        }
        const b = toNum(raw) as number;
        if (typeof a !== "number") return false;
        if (op === "lt" && !(a < b)) return false;
        if (op === "lte" && !(a <= b)) return false;
        if (op === "gt" && !(a > b)) return false;
        if (op === "gte" && !(a >= b)) return false;
      }
      return true;
    }
    if (v instanceof Date) return actual instanceof Date && actual.getTime() === v.getTime();
    return actual === v;
  });

function applyData<T extends Record<string, unknown>>(row: T, data: Where): T {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === "object" && "increment" in v) {
      (row as Record<string, unknown>)[k] =
        (row[k] as number) + (v as { increment: number }).increment;
    } else if (v && typeof v === "object" && "decrement" in v) {
      (row as Record<string, unknown>)[k] =
        (row[k] as number) - (v as { decrement: number }).decrement;
    } else {
      (row as Record<string, unknown>)[k] = v;
    }
  }
  return row;
}

function createFakeDb() {
  let seq = 0;
  const id = () => `id_${++seq}`;
  const accounts: Account[] = [];
  const sessions: Session[] = [];
  const attempts: LoginAttempt[] = [];
  // Shop lock flags, keyed by shop id (only the field the auth lib reads).
  const shops = new Map<string, { isLocked: boolean }>();
  const withShop = (a: Account, include?: { shop?: unknown }) =>
    include?.shop
      ? { ...a, shop: a.shopId ? { isLocked: shops.get(a.shopId)?.isLocked ?? false } : null }
      : { ...a };

  const db = {
    account: {
      async findUnique({ where, include }: { where: Where; include?: { shop?: unknown } }) {
        const row = accounts.find((a) => matches(a, where));
        return row ? withShop(row, include) : null;
      },
    },
    session: {
      async create({ data }: { data: Omit<Session, "id"> }) {
        const row = { id: id(), ...data } as Session;
        sessions.push(row);
        return { ...row };
      },
      async findUnique({
        where,
        include,
      }: {
        where: Where;
        include?: { account?: boolean | { include?: { shop?: unknown } } };
      }) {
        const row = sessions.find((s) => matches(s, where));
        if (!row) return null;
        if (!include?.account) return { ...row };
        const acc = accounts.find((a) => a.id === row.accountId)!;
        const nested = typeof include.account === "object" ? include.account.include : undefined;
        return { ...row, account: withShop(acc, nested) };
      },
      async updateMany({ where, data }: { where: Where; data: Where }) {
        const rows = sessions.filter((s) => matches(s, where));
        rows.forEach((r) => applyData(r, data));
        return { count: rows.length };
      },
      async deleteMany({ where }: { where: Where }) {
        let count = 0;
        for (let i = sessions.length - 1; i >= 0; i--) {
          if (matches(sessions[i], where)) {
            sessions.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
    loginAttempt: {
      async findUnique({ where }: { where: Where }) {
        const row = attempts.find((r) => matches(r, where));
        return row ? { ...row } : null;
      },
      async updateMany({ where, data }: { where: Where; data: Where }) {
        const rows = attempts.filter((r) => matches(r, where));
        rows.forEach((r) => applyData(r, data));
        return { count: rows.length };
      },
      async createMany({ data, skipDuplicates }: { data: Where; skipDuplicates?: boolean }) {
        if (attempts.some((r) => r.identifier === data.identifier)) {
          if (skipDuplicates) return { count: 0 };
          throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        }
        const created = {
          id: id(),
          failedCount: 0,
          lastFailedAt: null,
          lockedUntil: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        } as LoginAttempt;
        attempts.push(created);
        return { count: 1 };
      },
      async deleteMany({ where }: { where: Where }) {
        let count = 0;
        for (let i = attempts.length - 1; i >= 0; i--) {
          if (matches(attempts[i], where)) {
            attempts.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
  };

  return {
    accounts,
    sessions,
    attempts,
    shops,
    setShopLocked(shopId: string, isLocked: boolean) {
      shops.set(shopId, { isLocked });
    },
    db: db as unknown as SessionDb & RateLimitDb & LoginDb,
    addAccount(partial: Partial<Account> & Pick<Account, "username" | "passwordHash">) {
      const account: Account = {
        id: id(),
        displayName: partial.username,
        role: "SELLER",
        isLocked: false,
        shopId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...partial,
      };
      accounts.push(account);
      return account;
    },
  };
}

function clock(start = new Date("2026-12-12T03:00:00.000Z")) {
  let t = start.getTime();
  return {
    now: () => new Date(t),
    advance(ms: number) {
      t += ms;
    },
  };
}

/* ------------------------------------------------------------------ */

describe("password hashing", () => {
  it("hashes with bcrypt and verifies only the right password", async () => {
    const hash = await hashPassword("đúng-mật-khẩu", 4);
    expect(hash).toMatch(/^\$2[aby]\$04\$/);
    expect(hash).not.toContain("đúng-mật-khẩu");
    expect(await verifyPassword("đúng-mật-khẩu", hash)).toBe(true);
    expect(await verifyPassword("sai-mật-khẩu", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });

  it("produces a different salt each time", async () => {
    const a = await hashPassword("secret", 4);
    const b = await hashPassword("secret", 4);
    expect(a).not.toBe(b);
    expect(await verifyPassword("secret", a)).toBe(true);
    expect(await verifyPassword("secret", b)).toBe(true);
  });

  it("returns false for a malformed hash instead of throwing", async () => {
    expect(await verifyPassword("secret", "not-a-hash")).toBe(false);
  });

  it("rejects empty and over-long passwords when hashing", async () => {
    await expect(hashPassword("", 4)).rejects.toThrow();
    await expect(hashPassword("a".repeat(73), 4)).rejects.toThrow();
  });
});

describe("session cookie", () => {
  const expected: SessionCookieOptions = {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 3600,
  };

  it("is httpOnly, Secure and SameSite=Lax", () => {
    const cookie = buildSessionCookie("tok", 3600);
    expect(cookie.value).toBe("tok");
    expect(cookie.options).toEqual(expected);
  });

  it("uses SESSION_COOKIE_NAME and SESSION_MAX_AGE from the environment", () => {
    const prev = { name: process.env.SESSION_COOKIE_NAME, age: process.env.SESSION_MAX_AGE };
    process.env.SESSION_COOKIE_NAME = "custom_sid";
    process.env.SESSION_MAX_AGE = "120";
    try {
      const cookie = buildSessionCookie("tok");
      expect(cookie.name).toBe("custom_sid");
      expect(cookie.options.maxAge).toBe(120);
    } finally {
      if (prev.name === undefined) delete process.env.SESSION_COOKIE_NAME;
      else process.env.SESSION_COOKIE_NAME = prev.name;
      if (prev.age === undefined) delete process.env.SESSION_MAX_AGE;
      else process.env.SESSION_MAX_AGE = prev.age;
    }
  });

  it("clearing keeps the same attributes with maxAge 0", () => {
    const cleared = buildClearedSessionCookie();
    expect(cleared.value).toBe("");
    expect(cleared.options).toEqual({ ...expected, maxAge: 0 });
  });

  it("round-trips through a cookie store", () => {
    const jar = new Map<string, { value: string; options: SessionCookieOptions }>();
    const store = {
      get: (n: string) => jar.get(n),
      set: (n: string, value: string, options: SessionCookieOptions) => jar.set(n, { value, options }),
    };
    expect(readSessionToken(store)).toBeNull();
    setSessionCookie(store, "abc", 60);
    expect(readSessionToken(store)).toBe("abc");
    const [entry] = [...jar.values()];
    expect(entry.options).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax" });
  });
});

describe("DB sessions", () => {
  let fake: ReturnType<typeof createFakeDb>;
  let c: ReturnType<typeof clock>;

  beforeEach(() => {
    fake = createFakeDb();
    c = clock();
  });

  it("creates a session storing only the token hash, then reads it back", async () => {
    const acc = fake.addAccount({ username: "ban1", passwordHash: "x", shopId: "shop1" });
    const { token, expiresAt } = await createSession(acc.id, {
      db: fake.db,
      now: c.now,
      maxAgeSeconds: 60,
    });
    expect(token.length).toBeGreaterThanOrEqual(43);
    expect(fake.sessions).toHaveLength(1);
    expect(fake.sessions[0].tokenHash).toBe(hashSessionToken(token));
    expect(fake.sessions[0].tokenHash).not.toBe(token);
    expect(expiresAt.getTime()).toBe(c.now().getTime() + 60_000);

    const session = await validateSession(token, { db: fake.db, now: c.now });
    expect(session?.user).toEqual({
      id: acc.id,
      username: "ban1",
      displayName: "ban1",
      role: "SELLER",
      shopId: "shop1",
    });
    expect(session?.user).not.toHaveProperty("passwordHash");
  });

  it("rejects unknown, empty and expired tokens (expired is deleted)", async () => {
    const acc = fake.addAccount({ username: "u", passwordHash: "x" });
    const { token } = await createSession(acc.id, { db: fake.db, now: c.now, maxAgeSeconds: 60 });
    expect(await validateSession("nope", { db: fake.db, now: c.now })).toBeNull();
    expect(await validateSession("", { db: fake.db, now: c.now })).toBeNull();
    expect(await validateSession(null, { db: fake.db, now: c.now })).toBeNull();

    c.advance(60_000);
    expect(await validateSession(token, { db: fake.db, now: c.now })).toBeNull();
    expect(fake.sessions).toHaveLength(0);
  });

  it("a session of a locked account is invalid and all its sessions are destroyed", async () => {
    const acc = fake.addAccount({ username: "u", passwordHash: "x" });
    const other = fake.addAccount({ username: "v", passwordHash: "x" });
    const deps = { db: fake.db, now: c.now };
    const s1 = await createSession(acc.id, deps);
    await createSession(acc.id, deps);
    const s3 = await createSession(other.id, deps);
    expect(await validateSession(s1.token, deps)).not.toBeNull();

    acc.isLocked = true;
    expect(await validateSession(s1.token, deps)).toBeNull();
    expect(fake.sessions.filter((s) => s.accountId === acc.id)).toHaveLength(0);
    // Unlocking later does not resurrect the destroyed session.
    acc.isLocked = false;
    expect(await validateSession(s1.token, deps)).toBeNull();
    // Other accounts are unaffected.
    expect(await validateSession(s3.token, deps)).not.toBeNull();
  });

  it("a locked shop revokes every session of its accounts; Account.isLocked is untouched", async () => {
    const acc = fake.addAccount({ username: "ban", passwordHash: "x", shopId: "shopA" });
    const mate = fake.addAccount({ username: "ban-b", passwordHash: "x", shopId: "shopA" });
    const other = fake.addAccount({ username: "ban-c", passwordHash: "x", shopId: "shopB" });
    const admin = fake.addAccount({ username: "adm", passwordHash: "x", role: "ADMIN" });
    const deps = { db: fake.db, now: c.now };
    const s1 = await createSession(acc.id, deps);
    await createSession(acc.id, deps);
    const s2 = await createSession(mate.id, deps);
    const s3 = await createSession(other.id, deps);
    const sa = await createSession(admin.id, deps);
    expect(await validateSession(s1.token, deps)).not.toBeNull();

    fake.setShopLocked("shopA", true);
    expect(await validateSession(s1.token, deps)).toBeNull();
    expect(fake.sessions.filter((s) => s.accountId === acc.id)).toHaveLength(0);
    expect(await validateSession(s2.token, deps)).toBeNull();
    expect(acc.isLocked).toBe(false);
    expect(mate.isLocked).toBe(false);
    // Other shops and the admin (no shop) are unaffected.
    expect(await validateSession(s3.token, deps)).not.toBeNull();
    expect(await validateSession(sa.token, deps)).not.toBeNull();

    // Unlocking the shop does not resurrect revoked sessions; a new one works.
    fake.setShopLocked("shopA", false);
    expect(await validateSession(s1.token, deps)).toBeNull();
    const fresh = await createSession(acc.id, deps);
    expect(await validateSession(fresh.token, deps)).not.toBeNull();

    // Account lock still blocks on its own while the shop is open.
    acc.isLocked = true;
    expect(await validateSession(fresh.token, deps)).toBeNull();
  });

  it("deleteSession logs out only that session", async () => {
    const acc = fake.addAccount({ username: "u", passwordHash: "x" });
    const deps = { db: fake.db, now: c.now };
    const a = await createSession(acc.id, deps);
    const b = await createSession(acc.id, deps);
    await deleteSession(a.token, deps);
    expect(await validateSession(a.token, deps)).toBeNull();
    expect(await validateSession(b.token, deps)).not.toBeNull();
  });

  it("expires an ADMIN session idle for more than 24 hours and deletes it", async () => {
    const acc = fake.addAccount({ username: "adm", passwordHash: "x", role: "ADMIN" });
    const deps = { db: fake.db, now: c.now };
    const { token } = await createSession(acc.id, deps);
    c.advance(24 * 3600_000 + 1000);
    expect(await validateSession(token, deps)).toBeNull();
    expect(fake.sessions).toHaveLength(0);
  });

  it("keeps an actively used ADMIN session valid and refreshes lastSeenAt", async () => {
    const acc = fake.addAccount({ username: "adm", passwordHash: "x", role: "ADMIN" });
    const deps = { db: fake.db, now: c.now };
    const { token } = await createSession(acc.id, deps);
    c.advance(23 * 3600_000);
    expect(await validateSession(token, deps)).not.toBeNull();
    expect(fake.sessions[0].lastSeenAt.getTime()).toBe(c.now().getTime());
    c.advance(23 * 3600_000);
    expect(await validateSession(token, deps)).not.toBeNull();
  });

  it("keeps a shop session valid after 3 idle days", async () => {
    const acc = fake.addAccount({ username: "ban", passwordHash: "x", shopId: "shop1" });
    const deps = { db: fake.db, now: c.now };
    const { token } = await createSession(acc.id, deps);
    c.advance(3 * 24 * 3600_000);
    expect(await validateSession(token, deps)).not.toBeNull();
  });

  it("refreshes lastSeenAt at most every few minutes", async () => {
    const acc = fake.addAccount({ username: "u", passwordHash: "x" });
    const deps = { db: fake.db, now: c.now };
    const { token } = await createSession(acc.id, deps);
    const created = fake.sessions[0].lastSeenAt.getTime();
    c.advance(60_000);
    await validateSession(token, deps);
    expect(fake.sessions[0].lastSeenAt.getTime()).toBe(created);
    c.advance(10 * 60_000);
    await validateSession(token, deps);
    expect(fake.sessions[0].lastSeenAt.getTime()).toBe(c.now().getTime());
  });
});

describe("guards", () => {
  let fake: ReturnType<typeof createFakeDb>;
  const c = clock();

  beforeEach(() => {
    fake = createFakeDb();
  });

  async function tokenFor(partial: Parameters<typeof fake.addAccount>[0]) {
    const acc = fake.addAccount(partial);
    const { token } = await createSession(acc.id, { db: fake.db, now: c.now });
    return { acc, token };
  }

  it("requireSession rejects missing tokens with 401", async () => {
    await expect(requireSession({ token: null, db: fake.db, now: c.now })).rejects.toMatchObject({
      status: 401,
    });
  });

  it("requireAdmin allows admins and rejects sellers with 403", async () => {
    const admin = await tokenFor({ username: "admin", passwordHash: "x", role: "ADMIN" });
    const seller = await tokenFor({ username: "ban", passwordHash: "x", shopId: "s1" });
    const ok = await requireAdmin({ token: admin.token, db: fake.db, now: c.now });
    expect(ok.user.id).toBe(admin.acc.id);
    const err = await requireAdmin({ token: seller.token, db: fake.db, now: c.now }).catch((e) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect(err.status).toBe(403);
  });

  it("requireSeller needs a SELLER attached to a shop", async () => {
    const admin = await tokenFor({ username: "admin", passwordHash: "x", role: "ADMIN" });
    const seller = await tokenFor({ username: "ban", passwordHash: "x", shopId: "s1" });
    const orphan = await tokenFor({ username: "lac", passwordHash: "x", shopId: null });
    const ok = await requireSeller({ token: seller.token, db: fake.db, now: c.now });
    expect(ok.user.shopId).toBe("s1");
    await expect(requireSeller({ token: admin.token, db: fake.db, now: c.now })).rejects.toMatchObject({ status: 403 });
    await expect(requireSeller({ token: orphan.token, db: fake.db, now: c.now })).rejects.toMatchObject({ status: 403 });
  });

  it("reads the token from a read-only cookie store (including NextRequest.cookies) and rejects locked accounts", async () => {
    const seller = await tokenFor({ username: "ban", passwordHash: "x", shopId: "s1" });
    const req = new NextRequest("https://noibai.example/seller", {
      headers: { cookie: `${DEFAULT_SESSION_COOKIE_NAME}=${seller.token}` },
    });
    expect(readSessionToken(req.cookies)).toBe(seller.token);
    await expect(requireSeller({ cookies: req.cookies, db: fake.db, now: c.now })).resolves.toBeTruthy();
    seller.acc.isLocked = true;
    await expect(requireSeller({ cookies: req.cookies, db: fake.db, now: c.now })).rejects.toMatchObject({ status: 401 });
  });

  it("requireSeller rejects (401) once the seller's shop is locked", async () => {
    const seller = await tokenFor({ username: "ban", passwordHash: "x", shopId: "s1" });
    const deps = { token: seller.token, db: fake.db, now: c.now };
    await expect(requireSeller(deps)).resolves.toBeTruthy();
    fake.setShopLocked("s1", true);
    await expect(requireSeller(deps)).rejects.toMatchObject({ status: 401 });
    fake.setShopLocked("s1", false);
    // The revoked session stays revoked.
    await expect(requireSeller(deps)).rejects.toMatchObject({ status: 401 });
  });

  it("an open SSE order channel is closed at the next heartbeat once the shop is locked", async () => {
    const seller = await tokenFor({ username: "ban", passwordHash: "x", shopId: "s-sse" });
    const deps = { token: seller.token, db: fake.db, now: c.now };
    const session = await requireSeller(deps);
    // Same check the /api/quan/events route runs at every heartbeat.
    const checkSession = async () => {
      try {
        return (await requireSeller(deps)).user.shopId === session.user.shopId;
      } catch {
        return false;
      }
    };
    const reader = createShopEventStream({
      shopId: session.user.shopId,
      heartbeatMs: 10,
      checkSession,
    }).getReader();
    expect((await reader.read()).done).toBe(false);
    expect(shopListenerCount("s-sse")).toBe(1);

    fake.setShopLocked("s-sse", true);
    let done = false;
    for (let i = 0; i < 50 && !done; i++) done = (await reader.read()).done;
    expect(done).toBe(true);
    expect(shopListenerCount("s-sse")).toBe(0);
    expect(fake.sessions.filter((s) => s.accountId === seller.acc.id)).toHaveLength(0);
    expect(seller.acc.isLocked).toBe(false);
  });
});

// Many logins with real bcrypt (cost 4 + dummy hash): allow more than the 5 s default.
describe("failed-login limits", { timeout: 30_000 }, () => {
  let fake: ReturnType<typeof createFakeDb>;
  let c: ReturnType<typeof clock>;
  const PASSWORD = "mat-khau-dung";
  const IP = "203.0.113.7";
  let passwordHash: string;

  beforeEach(async () => {
    fake = createFakeDb();
    c = clock();
    passwordHash ??= await hashPassword(PASSWORD, 4);
    fake.addAccount({ username: "ban1", passwordHash, shopId: "s1" });
  });

  const login = (username: string, password: string, ip = IP) =>
    authenticate(username, password, ip, { db: fake.db, now: c.now });
  const row = (identifier: string) => fake.attempts.find((r) => r.identifier === identifier);

  it("limits: ip 20/15', pair 5/5', user 30/15'", () => {
    expect(LOGIN_LIMITS).toEqual({
      ip: { max: 20, windowMs: 15 * 60_000 },
      pair: { max: 5, windowMs: 5 * 60_000 },
      user: { max: 30, windowMs: 15 * 60_000 },
    });
    expect(MAX_FAILED_ATTEMPTS).toBe(5);
    expect(LOCKOUT_MS).toBe(5 * 60_000);
  });

  it("keys are prefixed, normalized and cannot be confused through '|'", () => {
    expect(loginKeys(" Ban1 ", "1.2.3.4")).toEqual({
      ip: "ip:1.2.3.4",
      pair: "pair:ban1|1.2.3.4",
      user: "user:ban1",
    });
    expect(loginKeys("a|b", "c").pair).not.toBe(loginKeys("a", "b|c").pair);
    expect(loginKeys("Ban1", DIRECT_CLIENT_KEY)).toEqual({
      ip: null,
      pair: "pair:ban1|direct",
      user: "user:ban1",
    });
    const long = loginKeys("x".repeat(10_000), "y".repeat(10_000));
    expect(long.pair.length).toBeLessThan(300);
  });

  it("correct password logs in and leaves no failure counted", async () => {
    const res = await login("ban1", PASSWORD);
    expect(res).toMatchObject({ ok: true, user: { username: "ban1" } });
    expect(row("pair:ban1|" + IP)).toBeUndefined();
    expect(row("user:ban1")?.failedCount).toBe(0);
    expect(row("ip:" + IP)?.failedCount).toBe(0);
  });

  it("normalizes username case and whitespace on login", async () => {
    expect(normalizeUsername).toBe(loginIdentifier);
    expect(normalizeUsernameFromRateLimit).toBe(loginIdentifier);
    expect(normalizeUsername(" Ban1 ")).toBe("ban1");
    const res = await login(" Ban1 ", PASSWORD);
    expect(res).toMatchObject({ ok: true, user: { username: "ban1" } });
  });

  it("after 5 wrong passwords from one address the pair is blocked even with the right password, then reopens", async () => {
    for (let i = 1; i <= 4; i++) {
      expect(await login("ban1", "sai")).toEqual({ ok: false, reason: "invalid_credentials" });
    }
    const fifth = await login("ban1", "sai");
    expect(fifth).toMatchObject({ ok: false, reason: "rate_limited" });

    const sixth = await login("ban1", PASSWORD);
    expect(sixth).toMatchObject({ ok: false, reason: "rate_limited" });
    if (!sixth.ok && sixth.reason === "rate_limited") {
      expect(sixth.retryAfterSeconds).toBe(LOCKOUT_MS / 1000);
    }
    // Refused attempts are not counted again.
    expect(row("pair:ban1|" + IP)?.failedCount).toBe(5);
    expect(row("user:ban1")?.failedCount).toBe(5);
    expect(row("ip:" + IP)?.failedCount).toBe(5);

    expect(await login("  BAN1 ", PASSWORD)).toMatchObject({ reason: "rate_limited" });
    c.advance(LOCKOUT_MS - 1000);
    expect(await login("ban1", PASSWORD)).toMatchObject({ reason: "rate_limited" });
    c.advance(1000);
    expect(await login("ban1", PASSWORD)).toMatchObject({ ok: true });
  });

  it("another address can still log in while one address is blocked for that username", async () => {
    for (let i = 0; i < 10; i++) await login("ban1", "sai", "198.51.100.1");
    expect(await login("ban1", PASSWORD, "198.51.100.1")).toMatchObject({ reason: "rate_limited" });
    expect(await login("ban1", PASSWORD, "198.51.100.2")).toMatchObject({ ok: true });
  });

  it("a correct login clears the pair and gives back its ip/user slot", async () => {
    for (let i = 0; i < 4; i++) await login("ban1", "sai");
    expect(await login("ban1", PASSWORD)).toMatchObject({ ok: true });
    expect(row("pair:ban1|" + IP)).toBeUndefined();
    expect(row("user:ban1")?.failedCount).toBe(4);
    expect(row("ip:" + IP)?.failedCount).toBe(4);
    for (let i = 0; i < 4; i++) {
      expect(await login("ban1", "sai")).toEqual({ ok: false, reason: "invalid_credentials" });
    }
    expect(await login("ban1", PASSWORD)).toMatchObject({ ok: true });
  });

  it("one address trying many usernames is blocked after 20 failures", async () => {
    for (let i = 1; i <= 19; i++) {
      expect(await login(`ten-${i}`, "sai")).toEqual({ ok: false, reason: "invalid_credentials" });
    }
    expect(await login("ten-20", "sai")).toMatchObject({ reason: "rate_limited" });
    expect(await login("ban1", PASSWORD)).toMatchObject({ reason: "rate_limited" });
    // The blocked attempt took nothing on its pair/user keys.
    expect(row("user:ban1")?.failedCount ?? 0).toBe(0);
    expect(row(`pair:ban1|${IP}`)?.failedCount ?? 0).toBe(0);
    // Another address is not affected.
    expect(await login("ban1", PASSWORD, "198.51.100.9")).toMatchObject({ ok: true });
    c.advance(LOGIN_LIMITS.ip.windowMs);
    expect(await login("ban1", PASSWORD)).toMatchObject({ ok: true });
  });

  it("unknown address (direct): no shared ip limit, pair and user limits still apply", async () => {
    fake.addAccount({ username: "admin", passwordHash, role: "ADMIN" });
    for (let i = 0; i < 25; i++) {
      expect(await login(`ten-${i}`, "sai", DIRECT_CLIENT_KEY)).toEqual({
        ok: false,
        reason: "invalid_credentials",
      });
    }
    expect(fake.attempts.some((r) => r.identifier.startsWith("ip:"))).toBe(false);
    expect(await login("admin", PASSWORD, DIRECT_CLIENT_KEY)).toMatchObject({
      ok: true,
      user: { role: "ADMIN" },
    });

    // pair (username + "direct"): blocked after 5 failures, even with the right password.
    for (let i = 0; i < 4; i++) {
      expect(await login("ban1", "sai", DIRECT_CLIENT_KEY)).toEqual({
        ok: false,
        reason: "invalid_credentials",
      });
    }
    expect(await login("ban1", "sai", DIRECT_CLIENT_KEY)).toMatchObject({ reason: "rate_limited" });
    expect(await login("ban1", PASSWORD, DIRECT_CLIENT_KEY)).toMatchObject({ reason: "rate_limited" });
    expect(row("pair:ban1|direct")?.failedCount).toBe(5);

    // user: 30 failures over any addresses block "direct" too.
    for (let i = 0; i < 25; i++) await login("ban1", "sai", `10.1.${Math.floor(i / 5)}.${i % 5}`);
    expect(row("user:ban1")?.failedCount).toBe(30);
    c.advance(LOCKOUT_MS); // pair window over, user window (15') still open
    expect(await login("ban1", PASSWORD, DIRECT_CLIENT_KEY)).toMatchObject({ reason: "rate_limited" });
    c.advance(LOGIN_LIMITS.user.windowMs);
    expect(await login("ban1", PASSWORD, DIRECT_CLIENT_KEY)).toMatchObject({ ok: true });
  });

  it("a username is blocked for every address after 30 failures", async () => {
    for (let i = 0; i < 30; i++) {
      await login("ban1", "sai", `10.0.${Math.floor(i / 5)}.${i % 5}`);
    }
    expect(row("user:ban1")?.failedCount).toBe(30);
    expect(await login("ban1", PASSWORD, "10.9.9.9")).toMatchObject({ reason: "rate_limited" });
    // Nothing was left reserved on the new address's pair or ip keys.
    expect(row("pair:ban1|10.9.9.9")?.failedCount).toBe(0);
    expect(row("ip:10.9.9.9")?.failedCount ?? 0).toBe(0);
    c.advance(LOGIN_LIMITS.user.windowMs);
    expect(await login("ban1", PASSWORD, "10.9.9.9")).toMatchObject({ ok: true });
  });

  it("the error is the same for existing and unknown usernames", async () => {
    fake.addAccount({ username: "ban2", passwordHash, shopId: "s2" });
    const seq = async (name: string, ip: string) => {
      const out = [];
      for (let i = 0; i < 6; i++) out.push(await login(name, "sai", ip));
      return out;
    };
    const known = await seq("ban2", "192.0.2.1");
    const unknown = await seq("khong-ton-tai", "192.0.2.2");
    expect(unknown).toEqual(known);
    expect(known[0]).toEqual({ ok: false, reason: "invalid_credentials" });
    expect(known[5]).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("locked accounts cannot log in, but only after the right password", async () => {
    fake.accounts[0].isLocked = true;
    expect(await login("ban1", "sai")).toEqual({ ok: false, reason: "invalid_credentials" });
    expect(await login("ban1", PASSWORD)).toEqual({ ok: false, reason: "account_locked" });
  });

  it("accounts of a locked shop cannot log in, but only after the right password", async () => {
    const acc = fake.accounts[0];
    expect(acc.shopId).toBeTruthy();
    fake.setShopLocked(acc.shopId!, true);
    expect(await login("ban1", "sai")).toEqual({ ok: false, reason: "invalid_credentials" });
    expect(await login("ban1", PASSWORD)).toEqual({ ok: false, reason: "shop_locked" });
    expect(acc.isLocked).toBe(false);

    // Unlocking the shop allows login again.
    fake.setShopLocked(acc.shopId!, false);
    expect(await login("ban1", PASSWORD)).toMatchObject({ ok: true });

    // Account lock still blocks while the shop is open; with both locked the
    // account lock is reported.
    acc.isLocked = true;
    expect(await login("ban1", PASSWORD)).toEqual({ ok: false, reason: "account_locked" });
    fake.setShopLocked(acc.shopId!, true);
    expect(await login("ban1", PASSWORD)).toEqual({ ok: false, reason: "account_locked" });
  });

  it("an ADMIN account (no shop) is not affected by shop locks", async () => {
    fake.addAccount({ username: "quantri", passwordHash, role: "ADMIN", shopId: null });
    fake.setShopLocked(fake.accounts[0].shopId!, true);
    expect(await login("quantri", PASSWORD)).toMatchObject({ ok: true });
  });

  it("locking the shop after login revokes the session on next use; before login blocks login", async () => {
    const acc = fake.accounts[0];
    const deps = { db: fake.db, now: c.now };
    // Order 1: log in, then lock the shop.
    const ok = await login("ban1", PASSWORD);
    expect(ok).toMatchObject({ ok: true });
    const { token } = await createSession(acc.id, deps);
    expect(await validateSession(token, deps)).not.toBeNull();
    fake.setShopLocked(acc.shopId!, true);
    expect(await validateSession(token, deps)).toBeNull();
    expect(fake.sessions.filter((s) => s.accountId === acc.id)).toHaveLength(0);
    // Order 2: shop already locked, then try to log in.
    expect(await login("ban1", PASSWORD)).toEqual({ ok: false, reason: "shop_locked" });
    fake.setShopLocked(acc.shopId!, false);
    expect(await login("ban1", PASSWORD)).toMatchObject({ ok: true });
  });

  it("reserving is refused once the pair is full and nothing else is counted", async () => {
    const deps = { db: fake.db, now: c.now };
    for (let i = 0; i < 5; i++) {
      expect((await reserveLoginAttempt("x", IP, deps)).allowed).toBe(true);
    }
    const refused = await reserveLoginAttempt("x", IP, deps);
    expect(refused).toMatchObject({ allowed: false, retryAfterSeconds: 300 });
    expect(row("user:x")?.failedCount).toBe(5);
    const ok = await reserveLoginAttempt("x", "other", deps);
    if (!ok.allowed) throw new Error("expected allowed");
    await releaseLoginAttempt(ok.reservation, deps);
    expect(row("pair:x|other")).toBeUndefined();
    expect(row("user:x")?.failedCount).toBe(5);
  });

  it("logins delete LoginAttempt rows older than one day", async () => {
    await login("cu", "sai", "192.0.2.50");
    expect(fake.attempts.map((r) => r.identifier).sort()).toEqual(
      ["ip:192.0.2.50", "pair:cu|192.0.2.50", "user:cu"],
    );
    fake.attempts.push({
      id: "legacy",
      identifier: "ban-cu",
      failedCount: 3,
      lastFailedAt: null,
      lockedUntil: null,
      createdAt: c.now(),
      updatedAt: c.now(),
    });
    c.advance(LOGIN_ATTEMPT_RETENTION_MS - 1000);
    await login("ban1", PASSWORD);
    expect(row("user:cu")).toBeDefined();
    c.advance(2000);
    await login("ban1", PASSWORD);
    expect(row("user:cu")).toBeUndefined();
    expect(row("pair:cu|192.0.2.50")).toBeUndefined();
    expect(row("ban-cu")).toBeUndefined();
    expect(row("user:ban1")).toBeDefined();
    expect(await pruneLoginAttempts({ db: fake.db, now: c.now })).toBe(0);
  });

  it("loginAttemptWhereForUser matches the user and pair rows of one username only", async () => {
    await login("ban1", "sai", "1.1.1.1");
    await login("ban1", "sai", "2.2.2.2");
    await login("ban10", "sai", "1.1.1.1");
    await fake.db.loginAttempt.deleteMany({ where: loginAttemptWhereForUser(" BAN1 ") });
    expect(fake.attempts.map((r) => r.identifier).sort()).toEqual([
      "ip:1.1.1.1",
      "ip:2.2.2.2",
      "pair:ban10|1.1.1.1",
      "user:ban10",
    ]);
  });

  it("concurrent wrong logins for one pair get at most 5 password checks", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => login("ban1", "sai")),
    );
    const invalid = results.filter((r) => !r.ok && r.reason === "invalid_credentials");
    expect(invalid.length).toBeLessThanOrEqual(4);
    expect(row("pair:ban1|" + IP)?.failedCount).toBe(5);
  });
});
