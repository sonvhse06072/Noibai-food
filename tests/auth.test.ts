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
import {
  LOCKOUT_MS,
  MAX_FAILED_ATTEMPTS,
  checkLoginAllowed,
  loginIdentifier,
  normalizeUsername as normalizeUsernameFromRateLimit,
  recordLoginFailure,
  recordLoginSuccess,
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
const matches = (row: Record<string, unknown>, where: Where) =>
  Object.entries(where).every(([k, v]) => {
    const actual = row[k];
    if (v && typeof v === "object" && !(v instanceof Date)) {
      const cond = v as { lte?: Date | number; gte?: Date | number };
      if ("lte" in cond && cond.lte !== undefined) {
        const a = actual instanceof Date ? actual.getTime() : actual;
        const b = cond.lte instanceof Date ? cond.lte.getTime() : cond.lte;
        if (typeof a !== "number" || a > b) return false;
      }
      if ("gte" in cond && cond.gte !== undefined) {
        const a = actual instanceof Date ? actual.getTime() : actual;
        const b = cond.gte instanceof Date ? cond.gte.getTime() : cond.gte;
        if (typeof a !== "number" || a < b) return false;
      }
      return true;
    }
    return actual === v;
  });

function applyData<T extends Record<string, unknown>>(row: T, data: Where): T {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === "object" && "increment" in v) {
      (row as Record<string, unknown>)[k] =
        (row[k] as number) + (v as { increment: number }).increment;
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

  const db = {
    account: {
      async findUnique({ where }: { where: Where }) {
        return accounts.find((a) => matches(a, where)) ?? null;
      },
    },
    session: {
      async create({ data }: { data: Omit<Session, "id"> }) {
        const row = { id: id(), ...data } as Session;
        sessions.push(row);
        return { ...row };
      },
      async findUnique({ where, include }: { where: Where; include?: { account?: boolean } }) {
        const row = sessions.find((s) => matches(s, where));
        if (!row) return null;
        return include?.account
          ? { ...row, account: accounts.find((a) => a.id === row.accountId)! }
          : { ...row };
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
      async upsert({ where, create, update }: { where: Where; create: Where; update: Where }) {
        const row = attempts.find((r) => matches(r, where));
        if (row) return { ...applyData(row, update) };
        const created = {
          id: id(),
          failedCount: 0,
          lastFailedAt: null,
          lockedUntil: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...create,
        } as LoginAttempt;
        attempts.push(created);
        return { ...created };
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
});

describe("failed-login limit", () => {
  let fake: ReturnType<typeof createFakeDb>;
  let c: ReturnType<typeof clock>;
  const PASSWORD = "mat-khau-dung";
  let passwordHash: string;

  beforeEach(async () => {
    fake = createFakeDb();
    c = clock();
    passwordHash ??= await hashPassword(PASSWORD, 4);
    fake.addAccount({ username: "ban1", passwordHash, shopId: "s1" });
  });

  const login = (username: string, password: string) =>
    authenticate(username, password, { db: fake.db, now: c.now });

  it("correct password logs in", async () => {
    const res = await login("ban1", PASSWORD);
    expect(res).toMatchObject({ ok: true, user: { username: "ban1" } });
  });

  it("normalizes username case and whitespace on login", async () => {
    expect(normalizeUsername).toBe(loginIdentifier);
    expect(normalizeUsernameFromRateLimit).toBe(loginIdentifier);
    expect(normalizeUsername(" Ban1 ")).toBe("ban1");

    const res = await login(" Ban1 ", PASSWORD);
    expect(res).toMatchObject({ ok: true, user: { username: "ban1" } });
  });

  it("after 5 wrong passwords the 6th attempt is blocked even with the right password, then reopens", async () => {
    expect(MAX_FAILED_ATTEMPTS).toBe(5);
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

    // Different case / spaces count as the same username.
    expect(await login("  BAN1 ", PASSWORD)).toMatchObject({ reason: "rate_limited" });

    c.advance(LOCKOUT_MS - 1000);
    expect(await login("ban1", PASSWORD)).toMatchObject({ reason: "rate_limited" });

    c.advance(1000);
    expect(await login("ban1", PASSWORD)).toMatchObject({ ok: true });
  });

  it("after the lockout expires, the counter starts again from zero", async () => {
    for (let i = 0; i < 5; i++) await login("ban1", "sai");
    c.advance(LOCKOUT_MS);
    for (let i = 0; i < 4; i++) {
      expect(await login("ban1", "sai")).toEqual({ ok: false, reason: "invalid_credentials" });
    }
    expect(await login("ban1", PASSWORD)).toMatchObject({ ok: true });
  });

  it("a correct login resets the consecutive failure count", async () => {
    for (let i = 0; i < 4; i++) await login("ban1", "sai");
    expect(await login("ban1", PASSWORD)).toMatchObject({ ok: true });
    expect(fake.attempts).toHaveLength(0);
    for (let i = 0; i < 4; i++) {
      expect(await login("ban1", "sai")).toEqual({ ok: false, reason: "invalid_credentials" });
    }
    expect(await login("ban1", PASSWORD)).toMatchObject({ ok: true });
  });

  it("limits are per username", async () => {
    fake.addAccount({ username: "ban2", passwordHash, shopId: "s2" });
    for (let i = 0; i < 5; i++) await login("ban1", "sai");
    expect(await login("ban1", PASSWORD)).toMatchObject({ reason: "rate_limited" });
    expect(await login("ban2", PASSWORD)).toMatchObject({ ok: true });
  });

  it("unknown usernames are counted too and give the same error", async () => {
    for (let i = 0; i < 4; i++) {
      expect(await login("khong-ton-tai", "x")).toEqual({ ok: false, reason: "invalid_credentials" });
    }
    expect(await login("khong-ton-tai", "x")).toMatchObject({ reason: "rate_limited" });
  });

  it("locked accounts cannot log in, but only after the right password", async () => {
    fake.accounts[0].isLocked = true;
    expect(await login("ban1", "sai")).toEqual({ ok: false, reason: "invalid_credentials" });
    expect(await login("ban1", PASSWORD)).toEqual({ ok: false, reason: "account_locked" });
  });

  it("low-level helpers: check / failure / success", async () => {
    const deps = { db: fake.db, now: c.now };
    expect(await checkLoginAllowed("x", deps)).toEqual({ allowed: true });
    for (let i = 0; i < 4; i++) {
      expect(await recordLoginFailure("x", deps)).toEqual({ allowed: true });
    }
    expect((await recordLoginFailure("x", deps)).allowed).toBe(false);
    expect((await checkLoginAllowed("x", deps)).allowed).toBe(false);
    await recordLoginSuccess("x", deps);
    expect(await checkLoginAllowed("x", deps)).toEqual({ allowed: true });
  });

  it("old failures outside the window do not count", async () => {
    for (let i = 0; i < 4; i++) await login("ban1", "sai");
    c.advance(16 * 60_000);
    expect(await login("ban1", "sai")).toEqual({ ok: false, reason: "invalid_credentials" });
    expect(fake.attempts[0].failedCount).toBe(1);
  });

  it("checkLoginAllowed does not clear a newer lock written concurrently", async () => {
    for (let i = 0; i < 5; i++) await login("ban1", "sai");
    c.advance(LOCKOUT_MS);
    const newerLock = new Date(c.now().getTime() + LOCKOUT_MS);
    const racingDb: RateLimitDb = {
      loginAttempt: {
        ...fake.db.loginAttempt,
        async findUnique(args) {
          const row = await fake.db.loginAttempt.findUnique(args);
          // Simulate another request locking the account again right after our read.
          fake.attempts[0].failedCount = MAX_FAILED_ATTEMPTS;
          fake.attempts[0].lockedUntil = newerLock;
          return row;
        },
      } as RateLimitDb["loginAttempt"],
    };

    await checkLoginAllowed("ban1", { db: racingDb, now: c.now });
    expect(fake.attempts[0].lockedUntil).toEqual(newerLock);
    expect(fake.attempts[0].failedCount).toBe(MAX_FAILED_ATTEMPTS);
  });

  it("recordLoginFailure tolerates a concurrent recordLoginSuccess deleting the row", async () => {
    // Race 1: row is stale, then deleted before upsert runs.
    for (let i = 0; i < 4; i++) await login("ban1", "sai");
    c.advance(16 * 60_000);
    const racingStaleDb: RateLimitDb = {
      loginAttempt: {
        ...fake.db.loginAttempt,
        async findUnique(args) {
          const row = await fake.db.loginAttempt.findUnique(args);
          await recordLoginSuccess("ban1", { db: fake.db, now: c.now });
          return row;
        },
      } as RateLimitDb["loginAttempt"],
    };
    await expect(
      recordLoginFailure("ban1", { db: racingStaleDb, now: c.now }),
    ).resolves.toEqual({ allowed: true });
    expect(fake.attempts[0].failedCount).toBe(1);

    // Race 2: 5th failure hits MAX_FAILED_ATTEMPTS, row deleted before lockout updateMany.
    for (let i = 0; i < 3; i++) {
      await recordLoginFailure("ban1", { db: fake.db, now: c.now });
    }
    const racingLockDb: RateLimitDb = {
      loginAttempt: {
        ...fake.db.loginAttempt,
        async upsert(args) {
          const row = await fake.db.loginAttempt.upsert(args);
          await recordLoginSuccess("ban1", { db: fake.db, now: c.now });
          return row;
        },
      } as RateLimitDb["loginAttempt"],
    };
    const gate = await recordLoginFailure("ban1", { db: racingLockDb, now: c.now });
    expect(gate.allowed).toBe(false);
    expect(fake.attempts).toHaveLength(0);
  });
});
