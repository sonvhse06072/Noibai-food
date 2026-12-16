import { Prisma, Role } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSellerAccount,
  getSellerAccountById,
  listSellerAccounts,
  resetSellerPassword,
  setSellerAccountLocked,
  validateCreateSellerAccountInput,
  validateResetPasswordInput,
  type AccountDb,
} from "@/lib/admin/accounts";
import { verifyPassword } from "@/lib/auth/password";

interface FakeShop {
  id: string;
  name: string;
  slug: string;
  isLocked: boolean;
}

interface FakeAccount {
  id: string;
  username: string;
  displayName: string;
  passwordHash: string;
  role: Role;
  isLocked: boolean;
  shopId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface FakeSession {
  id: string;
  accountId: string;
  tokenHash: string;
}

function createFakeAccountDb() {
  let seq = 0;
  const shops: FakeShop[] = [
    { id: "shop_1", name: "Cơm Nhà Nội Bài", slug: "com-nha", isLocked: false },
    { id: "shop_2", name: "Phở Sân Bay", slug: "pho-san-bay", isLocked: true },
  ];
  const accounts: FakeAccount[] = [];
  const sessions: FakeSession[] = [];
  const loginAttempts = new Set<string>();

  function attachShop(acc: FakeAccount) {
    const shop = acc.shopId
      ? (shops.find((s) => s.id === acc.shopId) ?? null)
      : null;
    return { ...acc, shop: shop ? { ...shop } : null };
  }

  function applySelect(
    record: ReturnType<typeof attachShop>,
    select?: Record<string, unknown>,
  ) {
    if (!select) return record;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(select)) {
      if (select[key]) {
        out[key] = record[key as keyof typeof record];
      }
    }
    return out;
  }

  const db: AccountDb = {
    shop: {
      async findUnique({ where }: { where: { id?: string } }) {
        const found = shops.find((s) => s.id === where.id);
        return found ? { ...found } : null;
      },
    } as unknown as AccountDb["shop"],
    account: {
      async findMany({
        where,
        select,
      }: {
        where?: { role?: Role };
        select?: Record<string, unknown>;
      }) {
        return accounts
          .filter((a) => !where?.role || a.role === where.role)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map((a) => applySelect(attachShop(a), select));
      },
      async findUnique({
        where,
        select,
      }: {
        where: { id?: string; username?: string };
        select?: Record<string, unknown>;
      }) {
        const found = accounts.find(
          (a) =>
            (where.id !== undefined && a.id === where.id) ||
            (where.username !== undefined && a.username === where.username),
        );
        if (!found) return null;
        return applySelect(attachShop(found), select);
      },
      async create({
        data,
        select,
      }: {
        data: Record<string, unknown>;
        select?: Record<string, unknown>;
      }) {
        const now = new Date(Date.now() + seq * 1000);
        const created: FakeAccount = {
          id: `acc_${++seq}`,
          username: String(data.username),
          displayName: String(data.displayName),
          passwordHash: String(data.passwordHash),
          role: (data.role as Role) ?? Role.SELLER,
          isLocked: Boolean(data.isLocked ?? false),
          shopId: (data.shopId as string | null) ?? null,
          createdAt: now,
          updatedAt: now,
        };
        accounts.push(created);
        return applySelect(attachShop(created), select);
      },
      async update({
        where,
        data,
        select,
      }: {
        where: { id?: string };
        data: Record<string, unknown>;
        select?: Record<string, unknown>;
      }) {
        const idx = accounts.findIndex((a) => a.id === where.id);
        if (idx === -1) {
          throw new Prisma.PrismaClientKnownRequestError("Not found", {
            code: "P2025",
            clientVersion: "6.19.3",
          });
        }
        accounts[idx] = {
          ...accounts[idx],
          ...data,
          updatedAt: new Date(),
        } as FakeAccount;
        return applySelect(attachShop(accounts[idx]), select);
      },
    } as unknown as AccountDb["account"],
    session: {
      async deleteMany({ where }: { where: { accountId?: string } }) {
        const before = sessions.length;
        for (let i = sessions.length - 1; i >= 0; i--) {
          if (
            where.accountId === undefined ||
            sessions[i].accountId === where.accountId
          ) {
            sessions.splice(i, 1);
          }
        }
        return { count: before - sessions.length };
      },
    } as unknown as AccountDb["session"],
    loginAttempt: {
      async deleteMany({
        where,
      }: {
        where: { OR: ({ identifier: string } | { identifier: { startsWith: string } })[] };
      }) {
        let count = 0;
        for (const id of [...loginAttempts]) {
          const hit = where.OR.some((w) =>
            typeof w.identifier === "string"
              ? w.identifier === id
              : id.startsWith(w.identifier.startsWith),
          );
          if (hit) {
            loginAttempts.delete(id);
            count++;
          }
        }
        return { count };
      },
    } as unknown as NonNullable<AccountDb["loginAttempt"]>,
    async $transaction(fn) {
      return fn(db);
    },
  };

  return { shops, accounts, sessions, loginAttempts, db };
}

describe("validateCreateSellerAccountInput", () => {
  it("normalizes username and trims displayName/shopId", () => {
    const res = validateCreateSellerAccountInput({
      shopId: "  shop_1  ",
      displayName: "  Chủ Quán A  ",
      username: "  Quan.Com_1  ",
      password: "mat-khau-an-toan",
      confirmPassword: "mat-khau-an-toan",
    });

    expect(res).toEqual({
      ok: true,
      data: {
        shopId: "shop_1",
        displayName: "Chủ Quán A",
        username: "quan.com_1",
        password: "mat-khau-an-toan",
      },
    });
  });

  it("rejects missing fields, bad username, short/overlong password, and mismatch", () => {
    const empty = validateCreateSellerAccountInput({
      shopId: "",
      displayName: "   ",
      username: "",
      password: "",
      confirmPassword: "",
    });
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.fieldErrors.shopId).toBeTruthy();
      expect(empty.fieldErrors.displayName).toBeTruthy();
      expect(empty.fieldErrors.username).toBeTruthy();
      expect(empty.fieldErrors.password).toBeTruthy();
      expect(empty.fieldErrors.confirmPassword).toBeTruthy();
    }

    const badUser = validateCreateSellerAccountInput({
      shopId: "shop_1",
      displayName: "Quán",
      username: "quán cơm",
      password: "mat-khau-an-toan",
      confirmPassword: "mat-khau-an-toan",
    });
    expect(badUser.ok).toBe(false);
    if (!badUser.ok) expect(badUser.fieldErrors.username).toBeTruthy();

    const shortPw = validateCreateSellerAccountInput({
      shopId: "shop_1",
      displayName: "Quán",
      username: "quan1",
      password: "1234567",
      confirmPassword: "1234567",
    });
    expect(shortPw.ok).toBe(false);
    if (!shortPw.ok) expect(shortPw.fieldErrors.password).toBeTruthy();

    const longPw = validateResetPasswordInput({
      password: "a".repeat(73),
      confirmPassword: "a".repeat(73),
    });
    expect(longPw.ok).toBe(false);
    if (!longPw.ok) expect(longPw.fieldErrors.password).toBeTruthy();

    const mismatch = validateResetPasswordInput({
      password: "mat-khau-moi-1",
      confirmPassword: "mat-khau-moi-2",
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.fieldErrors.confirmPassword).toBeTruthy();
  });
});

describe("seller account admin service", () => {
  let fake: ReturnType<typeof createFakeAccountDb>;

  beforeEach(() => {
    fake = createFakeAccountDb();
  });

  it("creates seller account with bcrypt hash, never stores or logs plaintext password", async () => {
    const plain = "BiMat-Khong-Duoc-Log-99!";
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const res = await createSellerAccount(
        {
          shopId: "shop_1",
          displayName: "Chủ quán Cơm Nhà",
          username: "ChuQuan-01",
          password: plain,
          confirmPassword: plain,
        },
        { db: fake.db, bcryptCost: 4 },
      );

      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.account.username).toBe("chuquan-01");
      expect(res.account.displayName).toBe("Chủ quán Cơm Nhà");
      expect(res.account.shopId).toBe("shop_1");
      expect(res.account.shopName).toBe("Cơm Nhà Nội Bài");
      expect(res.account.isLocked).toBe(false);
      // Returned DTO must never leak passwordHash or plaintext password.
      expect("passwordHash" in res.account).toBe(false);
      expect(JSON.stringify(res)).not.toContain(plain);

      // Stored password must be a bcrypt hash, not plaintext.
      const stored = fake.accounts.find((a) => a.id === res.account.id);
      expect(stored).toBeDefined();
      expect(stored?.role).toBe(Role.SELLER);
      expect(stored?.passwordHash).not.toBe(plain);
      expect(stored?.passwordHash).toMatch(/^\$2[aby]\$/);
      expect(await verifyPassword(plain, stored!.passwordHash)).toBe(true);

      // No console call may contain the plaintext password.
      for (const spy of [logSpy, infoSpy, warnSpy, errSpy]) {
        for (const call of spy.mock.calls) {
          expect(JSON.stringify(call)).not.toContain(plain);
        }
      }
    } finally {
      logSpy.mockRestore();
      infoSpy.mockRestore();
      warnSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it("rejects missing shop and duplicate username (including P2002 race)", async () => {
    const badShop = await createSellerAccount(
      {
        shopId: "shop_missing",
        displayName: "Quán",
        username: "quan-abc",
        password: "mat-khau-an-toan",
      },
      { db: fake.db, bcryptCost: 4 },
    );
    expect(badShop.ok).toBe(false);
    if (!badShop.ok) expect(badShop.fieldErrors.shopId).toBeTruthy();

    const first = await createSellerAccount(
      {
        shopId: "shop_1",
        displayName: "Quán 1",
        username: "quan-mot",
        password: "mat-khau-an-toan",
      },
      { db: fake.db, bcryptCost: 4 },
    );
    expect(first.ok).toBe(true);

    const dup = await createSellerAccount(
      {
        shopId: "shop_1",
        displayName: "Quán 1B",
        username: "QUAN-MOT",
        password: "mat-khau-an-toan",
      },
      { db: fake.db, bcryptCost: 4 },
    );
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.fieldErrors.username).toBeTruthy();

    const racingDb: AccountDb = {
      ...fake.db,
      account: {
        ...fake.db.account,
        async create() {
          throw new Prisma.PrismaClientKnownRequestError("Unique", {
            code: "P2002",
            clientVersion: "6.19.3",
          });
        },
      } as unknown as AccountDb["account"],
    };
    const race = await createSellerAccount(
      {
        shopId: "shop_1",
        displayName: "Quán Đua",
        username: "quan-dua",
        password: "mat-khau-an-toan",
      },
      { db: racingDb, bcryptCost: 4 },
    );
    expect(race.ok).toBe(false);
    if (!race.ok) expect(race.fieldErrors.username).toBeTruthy();
  });

  it("resets password, hashes new password, revokes all old sessions, and clears login attempts", async () => {
    const oldPw = "MatKhauCu-1234";
    const newPw = "MatKhauMoi-5678";

    const created = await createSellerAccount(
      {
        shopId: "shop_1",
        displayName: "Chủ quán",
        username: "quan-reset",
        password: oldPw,
      },
      { db: fake.db, bcryptCost: 4 },
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    fake.sessions.push(
      { id: "s1", accountId: created.account.id, tokenHash: "h1" },
      { id: "s2", accountId: created.account.id, tokenHash: "h2" },
      { id: "s_other", accountId: "other_account", tokenHash: "h3" },
    );
    fake.loginAttempts.add("user:quan-reset");
    fake.loginAttempts.add("pair:quan-reset|1.2.3.4");
    fake.loginAttempts.add("ip:1.2.3.4");

    const reset = await resetSellerPassword(
      created.account.id,
      { password: newPw, confirmPassword: newPw },
      { db: fake.db, bcryptCost: 4 },
    );
    expect(reset.ok).toBe(true);
    if (!reset.ok) return;

    expect(reset.revokedSessions).toBe(2);
    expect(fake.sessions.map((s) => s.id)).toEqual(["s_other"]);
    expect([...fake.loginAttempts]).toEqual(["ip:1.2.3.4"]);
    expect(JSON.stringify(reset)).not.toContain(newPw);

    const stored = fake.accounts.find((a) => a.id === created.account.id)!;
    expect(stored.passwordHash).not.toBe(newPw);
    expect(await verifyPassword(oldPw, stored.passwordHash)).toBe(false);
    expect(await verifyPassword(newPw, stored.passwordHash)).toBe(true);
  });

  it("locks account (revoking all sessions) and unlocks account", async () => {
    const created = await createSellerAccount(
      {
        shopId: "shop_1",
        displayName: "Chủ quán khóa",
        username: "quan-khoa",
        password: "mat-khau-an-toan",
      },
      { db: fake.db, bcryptCost: 4 },
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    fake.sessions.push(
      { id: "s1", accountId: created.account.id, tokenHash: "h1" },
      { id: "s_other", accountId: "other_account", tokenHash: "h2" },
    );

    const locked = await setSellerAccountLocked(created.account.id, true, {
      db: fake.db,
    });
    expect(locked.ok).toBe(true);
    if (!locked.ok) return;
    expect(locked.account.isLocked).toBe(true);
    expect(locked.revokedSessions).toBe(1);
    expect(fake.sessions.map((s) => s.id)).toEqual(["s_other"]);

    const unlocked = await setSellerAccountLocked(created.account.id, false, {
      db: fake.db,
    });
    expect(unlocked.ok).toBe(true);
    if (!unlocked.ok) return;
    expect(unlocked.account.isLocked).toBe(false);
    expect(unlocked.revokedSessions).toBe(0);
  });

  it("excludes ADMIN accounts from listing, lookup, password reset, and lock", async () => {
    fake.accounts.push({
      id: "acc_admin",
      username: "admin",
      displayName: "Quản trị viên",
      passwordHash: "hash",
      role: Role.ADMIN,
      isLocked: false,
      shopId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    expect(await listSellerAccounts({ db: fake.db })).toHaveLength(0);
    expect(await getSellerAccountById("acc_admin", { db: fake.db })).toBeNull();
    expect(await getSellerAccountById("   ", { db: fake.db })).toBeNull();

    const resetAdmin = await resetSellerPassword(
      "acc_admin",
      { password: "new-password-123", confirmPassword: "new-password-123" },
      { db: fake.db, bcryptCost: 4 },
    );
    expect(resetAdmin.ok).toBe(false);

    const lockAdmin = await setSellerAccountLocked("acc_admin", true, {
      db: fake.db,
    });
    expect(lockAdmin.ok).toBe(false);
  });
});
