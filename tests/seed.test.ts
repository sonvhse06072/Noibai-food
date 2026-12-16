import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  MealType,
  Role,
  type Account,
  type DeliveryPoint,
  type MealWindow,
  type Session,
  type Shop,
} from "@prisma/client";
import { describe, expect, it } from "vitest";
import { validateMealWindows } from "@/lib/admin/meal-windows";
import { verifyPassword } from "@/lib/auth/password";
import { isSetMealOrderable } from "@/lib/quan/format";
import { getCurrentMeal } from "@/lib/time";
import { UPLOAD_NAME_PATTERN, detectImageKind } from "@/lib/upload";
import {
  DEMO_MEAL_WINDOWS,
  RESET_TABLES,
  SeedConfigError,
  parseSeedArgs,
  readAdminCredentials,
  readDemoSellerPassword,
  removeUploadedImages,
  seedDatabase,
  type DemoSeedDb,
  type ResetDb,
  type SeedDb,
} from "../prisma/seed";

const execFileAsync = promisify(execFile);

function createFakeSeedDb() {
  let seq = 0;
  const nextId = () => `seed_id_${++seq}`;
  const accounts: Account[] = [];
  const sessions: Session[] = [];
  const shops: Shop[] = [];
  const deliveryPoints: DeliveryPoint[] = [];
  const mealWindows: MealWindow[] = [];

  const db: SeedDb = {
    account: {
      findUnique: (async ({ where }: { where: { username?: string; id?: string } }) => {
        const found = accounts.find(
          (a) =>
            (where.username !== undefined && a.username === where.username) ||
            (where.id !== undefined && a.id === where.id),
        );
        return found ? { ...found } : null;
      }) as unknown as SeedDb["account"]["findUnique"],
      findMany: (async ({
        where,
      }: {
        where?: { role?: Role };
      }) => {
        const rows = accounts.filter(
          (a) => where?.role === undefined || a.role === where.role,
        );
        return rows.map((r) => ({ ...r }));
      }) as unknown as SeedDb["account"]["findMany"],
      create: (async ({ data }: { data: Partial<Account> }) => {
        const now = new Date();
        const row: Account = {
          id: nextId(),
          username: data.username!,
          displayName: data.displayName!,
          passwordHash: data.passwordHash!,
          role: data.role ?? Role.SELLER,
          isLocked: data.isLocked ?? false,
          shopId: data.shopId ?? null,
          createdAt: now,
          updatedAt: now,
        };
        accounts.push(row);
        return { ...row };
      }) as unknown as SeedDb["account"]["create"],
      update: (async ({
        where,
        data,
      }: {
        where: { id?: string; username?: string };
        data: Partial<Account>;
      }) => {
        const existing = accounts.find(
          (a) =>
            (where.id !== undefined && a.id === where.id) ||
            (where.username !== undefined && a.username === where.username),
        );
        if (!existing) throw new Error("Account not found");
        Object.assign(existing, data, { updatedAt: new Date() });
        return { ...existing };
      }) as unknown as SeedDb["account"]["update"],
    },
    session: {
      deleteMany: (async ({
        where,
      }: {
        where?: { accountId?: string };
      } = {}) => {
        let count = 0;
        for (let i = sessions.length - 1; i >= 0; i -= 1) {
          if (
            where?.accountId === undefined ||
            sessions[i].accountId === where.accountId
          ) {
            sessions.splice(i, 1);
            count += 1;
          }
        }
        return { count };
      }) as unknown as SeedDb["session"]["deleteMany"],
    },
    shop: {
      upsert: (async ({
        where,
        update,
        create,
      }: {
        where: { slug?: string };
        update: Partial<Shop>;
        create: Partial<Shop>;
      }) => {
        const existing = shops.find((s) => s.slug === where.slug);
        const now = new Date();
        if (existing) {
          Object.assign(existing, update, { updatedAt: now });
          return { ...existing };
        }
        const row: Shop = {
          id: nextId(),
          slug: create.slug!,
          name: create.name!,
          description: create.description ?? null,
          imageUrl: create.imageUrl ?? null,
          theme: create.theme ?? "default",
          isLocked: create.isLocked ?? false,
          saleMode: create.saleMode ?? "ITEM",
          phone: create.phone ?? null,
          address: create.address ?? null,
          createdAt: now,
          updatedAt: now,
        };
        shops.push(row);
        return { ...row };
      }) as unknown as SeedDb["shop"]["upsert"],
    },
    deliveryPoint: {
      upsert: (async ({
        where,
        update,
        create,
      }: {
        where: { name?: string };
        update: Partial<DeliveryPoint>;
        create: Partial<DeliveryPoint>;
      }) => {
        const existing = deliveryPoints.find((d) => d.name === where.name);
        const now = new Date();
        if (existing) {
          Object.assign(existing, update, { updatedAt: now });
          return { ...existing };
        }
        const row: DeliveryPoint = {
          id: nextId(),
          name: create.name!,
          description: create.description ?? null,
          isHidden: create.isHidden ?? false,
          sortOrder: create.sortOrder ?? 0,
          createdAt: now,
          updatedAt: now,
        };
        deliveryPoints.push(row);
        return { ...row };
      }) as unknown as SeedDb["deliveryPoint"]["upsert"],
    },
    mealWindow: {
      upsert: (async ({
        where,
        update,
        create,
      }: {
        where: { mealType?: MealType };
        update: Partial<MealWindow>;
        create: Partial<MealWindow>;
      }) => {
        const existing = mealWindows.find((m) => m.mealType === where.mealType);
        const now = new Date();
        if (existing) {
          Object.assign(existing, update, { updatedAt: now });
          return { ...existing };
        }
        const row: MealWindow = {
          id: nextId(),
          mealType: create.mealType!,
          startTime: create.startTime!,
          endTime: create.endTime!,
          createdAt: now,
          updatedAt: now,
        };
        mealWindows.push(row);
        return { ...row };
      }) as unknown as SeedDb["mealWindow"]["upsert"],
    },
  };

  return { db, accounts, sessions, shops, deliveryPoints, mealWindows };
}

type Row = Record<string, unknown> & { id: string };

function matches(row: Row, where: Record<string, unknown> | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => row[k] === v);
}

/** Fake table with the handful of delegate methods the demo seed uses. */
function fakeTable(prefix: string, defaults: Record<string, unknown> = {}) {
  let seq = 0;
  const rows: Row[] = [];
  const delegate = {
    findFirst: async ({ where }: { where?: Record<string, unknown> }) => {
      const found = rows.find((r) => matches(r, where));
      return found ? { ...found } : null;
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row: Row = { ...defaults, ...data, id: `${prefix}_${++seq}` };
      rows.push(row);
      return { ...row };
    },
    createMany: async ({ data }: { data: Record<string, unknown>[] }) => {
      for (const d of data) rows.push({ ...defaults, ...d, id: `${prefix}_${++seq}` });
      return { count: data.length };
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = rows.find((r) => r.id === where.id);
      if (!row) throw new Error(`${prefix} not found`);
      Object.assign(row, data);
      return { ...row };
    },
    deleteMany: async (args?: { where?: Record<string, unknown> }) => {
      let count = 0;
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (matches(rows[i], args?.where)) {
          rows.splice(i, 1);
          count += 1;
        }
      }
      return { count };
    },
  };
  return { rows, delegate };
}

function emptyArray(rows: unknown[]) {
  return {
    deleteMany: async () => {
      const count = rows.length;
      rows.splice(0, rows.length);
      return { count };
    },
  };
}

function createFakeDemoDb() {
  const base = createFakeSeedDb();
  const dishes = fakeTable("dish", { isAvailable: true, isHidden: false });
  const setMeals = fakeTable("set", { isAvailable: true, isHidden: false });
  const setMealItems = fakeTable("item");
  const priceTiers = fakeTable("tier", { deletedAt: null });
  const sharedTiers = fakeTable("pt", { deletedAt: null });
  const categories: Row[] = [];
  const shopCategories: Row[] = [];
  const shopMeals: Row[] = [];
  const orders: Row[] = [];
  const dishGroups = fakeTable("grp");
  const tierLimits: Row[] = [];
  const groupLimits = fakeTable("gl");
  let shopMealSeq = 0;

  const shopMeal = {
    upsert: async ({
      where,
      create,
      update,
    }: {
      where: { shopId_serviceDate_mealType: { shopId: string; serviceDate: Date; mealType: MealType } };
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    }) => {
      const key = where.shopId_serviceDate_mealType;
      const existing = shopMeals.find(
        (r) =>
          r.shopId === key.shopId &&
          (r.serviceDate as Date).getTime() === key.serviceDate.getTime() &&
          r.mealType === key.mealType,
      );
      if (existing) {
        Object.assign(existing, update);
        return { ...existing };
      }
      const row: Row = { ...create, id: `meal_${++shopMealSeq}` };
      shopMeals.push(row);
      return { ...row };
    },
    ...emptyArray(shopMeals),
  };

  const db = {
    ...base.db,
    account: { ...base.db.account, ...emptyArray(base.accounts) },
    session: base.db.session,
    shop: { ...base.db.shop, ...emptyArray(base.shops) },
    deliveryPoint: { ...base.db.deliveryPoint, ...emptyArray(base.deliveryPoints) },
    mealWindow: { ...base.db.mealWindow, ...emptyArray(base.mealWindows) },
    dish: dishes.delegate,
    setMeal: setMeals.delegate,
    setMealItem: setMealItems.delegate,
    shopMeal,
    shopPriceTier: priceTiers.delegate,
    priceTier: sharedTiers.delegate,
    dishCategory: {
      upsert: async ({
        where,
        create,
      }: {
        where: { nameKey: string };
        create: Record<string, unknown>;
      }) => {
        let row = categories.find((c) => c.nameKey === where.nameKey);
        if (!row) {
          row = { ...create, id: `cat_${categories.length + 1}` };
          categories.push(row);
        }
        return { ...row };
      },
      ...emptyArray(categories),
    },
    shopDishCategory: {
      upsert: async ({
        where,
        create,
      }: {
        where: { shopId_categoryId: { shopId: string; categoryId: string } };
        create: Record<string, unknown>;
      }) => {
        const key = where.shopId_categoryId;
        let row = shopCategories.find(
          (c) => c.shopId === key.shopId && c.categoryId === key.categoryId,
        );
        if (!row) {
          row = { ...create, id: `sc_${shopCategories.length + 1}` };
          shopCategories.push(row);
        }
        return { ...row };
      },
      ...emptyArray(shopCategories),
    },
    shopDishGroup: dishGroups.delegate,
    shopTierLimit: {
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { shopId_priceTierId: { shopId: string; priceTierId: string } };
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      }) => {
        const key = where.shopId_priceTierId;
        const existing = tierLimits.find(
          (r) => r.shopId === key.shopId && r.priceTierId === key.priceTierId,
        );
        if (existing) {
          Object.assign(existing, update);
          return { ...existing };
        }
        const row: Row = { ...create, id: `limit_${tierLimits.length + 1}` };
        tierLimits.push(row);
        return { ...row };
      },
      ...emptyArray(tierLimits),
    },
    shopTierGroupLimit: groupLimits.delegate,
    order: emptyArray(orders),
    notification: emptyArray([]),
    knownPhone: emptyArray([]),
    loginAttempt: emptyArray([]),
  } as unknown as DemoSeedDb & ResetDb;

  return {
    ...base,
    db,
    dishes: dishes.rows,
    setMeals: setMeals.rows,
    setMealItems: setMealItems.rows,
    priceTiers: priceTiers.rows,
    sharedTiers: sharedTiers.rows,
    categories,
    shopCategories,
    shopMeals,
    orders,
    dishGroups: dishGroups.rows,
    tierLimits,
    groupLimits: groupLimits.rows,
  };
}

const DEMO_ENV = {
  ADMIN_USERNAME: "sysadmin",
  ADMIN_PASSWORD: "Another$ecret99",
  DEMO_SELLER_PASSWORD: "Seller$ecret#77",
};

// 2026-12-14 10:30 in Asia/Ho_Chi_Minh → inside the demo lunch window.
const VN_MORNING = new Date("2026-12-14T03:30:00.000Z");

describe("seed password guard", () => {
  const SAMPLE = {
    ADMIN_USERNAME: "admin",
    ADMIN_PASSWORD: "change-me-admin-password",
    DEMO_SELLER_PASSWORD: "change-me-demo-seller-password",
  };
  const REAL_SIGNS: Record<string, Record<string, string>> = {
    NODE_ENV: { NODE_ENV: "production" },
    TRUSTED_PROXY_HOPS: { TRUSTED_PROXY_HOPS: "1" },
    APP_BASE_URL: { APP_BASE_URL: "https://vi-du.vn" },
  };

  for (const [sign, extra] of Object.entries(REAL_SIGNS)) {
    it(`rejects sample or short passwords when ${sign} marks a real run`, () => {
      expect(() => readAdminCredentials({ ...SAMPLE, ...extra })).toThrow(SeedConfigError);
      expect(() => readDemoSellerPassword({ ...SAMPLE, ...extra })).toThrow(SeedConfigError);
      expect(() =>
        readAdminCredentials({ ...SAMPLE, ...extra, ADMIN_PASSWORD: "Short#123" }),
      ).toThrow(/12/);
      expect(
        readAdminCredentials({ ...SAMPLE, ...extra, ADMIN_PASSWORD: "Str0ng#Secret-2026" })
          .password,
      ).toBe("Str0ng#Secret-2026");
      expect(
        readDemoSellerPassword({ ...SAMPLE, ...extra, DEMO_SELLER_PASSWORD: "Str0ng#Seller-2026" }),
      ).toBe("Str0ng#Seller-2026");
    });
  }

  for (const url of ["http://localhost:3000", "http://127.0.0.1:3000"]) {
    it(`only warns for sample passwords with APP_BASE_URL=${url}`, () => {
      const warns: string[] = [];
      const env = { ...SAMPLE, APP_BASE_URL: url, TRUSTED_PROXY_HOPS: "0" };
      expect(readAdminCredentials(env, (m) => warns.push(m)).password).toBe(SAMPLE.ADMIN_PASSWORD);
      expect(readDemoSellerPassword(env, (m) => warns.push(m))).toBe(SAMPLE.DEMO_SELLER_PASSWORD);
      expect(warns).toHaveLength(2);
    });
  }

  it("only warns in dev with no signs set", () => {
    const warns: string[] = [];
    readAdminCredentials(SAMPLE, (m) => warns.push(m));
    expect(warns).toHaveLength(1);
  });

  it("docker-compose requires POSTGRES_PASSWORD with no sample default", async () => {
    const { readFileSync } = await import("node:fs");
    const compose = readFileSync("docker-compose.yml", "utf8");
    expect(compose).toContain("POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?");
    expect(compose).not.toContain("change-me");
    // A ": " inside an unquoted value makes YAML fail ("mapping values are not allowed").
    const messages = [...compose.matchAll(/\$\{POSTGRES_PASSWORD:\?([^}]*)\}/g)];
    expect(messages).toHaveLength(4);
    for (const [, message] of messages) {
      expect(message).toContain("Thiếu POSTGRES_PASSWORD");
      expect(message).not.toMatch(/:\s|\s#/);
    }
  });
});

describe("prisma/seed", () => {
  it("parses --demo flag", () => {
    expect(parseSeedArgs([])).toEqual({ demo: false, reset: false });
    expect(parseSeedArgs(["--demo"])).toEqual({ demo: true, reset: false });
  });

  it("throws SeedConfigError in Vietnamese when ADMIN_USERNAME or ADMIN_PASSWORD is missing", async () => {
    const { db, accounts } = createFakeSeedDb();

    expect(() => readAdminCredentials({})).toThrow(SeedConfigError);
    expect(() => readAdminCredentials({ ADMIN_USERNAME: "   " })).toThrow(
      /ADMIN_USERNAME/,
    );
    expect(() => readAdminCredentials({ ADMIN_USERNAME: "root-user" })).toThrow(
      /ADMIN_PASSWORD/,
    );

    await expect(
      seedDatabase({
        env: {},
        db,
        log: () => {},
        warn: () => {},
      }),
    ).rejects.toThrow(/Thiếu biến môi trường bắt buộc.*ADMIN_USERNAME.*ADMIN_PASSWORD/);

    expect(accounts).toHaveLength(0);
  });

  it("exits non-zero via CLI when env vars are missing", async () => {
    const tsxBin = path.resolve("node_modules/.bin/tsx");
    const cleanEnv = { ...process.env };
    delete cleanEnv.ADMIN_USERNAME;
    delete cleanEnv.ADMIN_PASSWORD;

    let exitCode = 0;
    let stderr = "";
    try {
      await execFileAsync(tsxBin, ["prisma/seed.ts"], { env: cleanEnv });
    } catch (err) {
      const e = err as { code?: number; stderr?: string };
      exitCode = e.code ?? 1;
      stderr = e.stderr ?? "";
    }

    expect(exitCode).not.toBe(0);
    expect(stderr).toContain("ADMIN_USERNAME");
    expect(stderr).toContain("ADMIN_PASSWORD");
  });

  it("refuses to promote an existing SELLER account to ADMIN", async () => {
    const { db, accounts } = createFakeSeedDb();
    const now = new Date();
    accounts.push({
      id: "seller_1",
      username: "ban1",
      displayName: "Người bán 1",
      passwordHash: "old-hash",
      role: Role.SELLER,
      isLocked: false,
      shopId: "shop_1",
      createdAt: now,
      updatedAt: now,
    });

    await expect(
      seedDatabase({
        env: {
          ADMIN_USERNAME: "ban1",
          ADMIN_PASSWORD: "NewPassword123!",
        },
        db,
        log: () => {},
        warn: () => {},
      }),
    ).rejects.toThrow(SeedConfigError);

    expect(accounts).toHaveLength(1);
    expect(accounts[0].role).toBe(Role.SELLER);
    expect(accounts[0].shopId).toBe("shop_1");
    expect(accounts[0].passwordHash).toBe("old-hash");
  });

  it("creates 1 ADMIN, resets password and deletes sessions on re-run without leaking password", async () => {
    const { db, accounts, sessions, shops, deliveryPoints, mealWindows } =
      createFakeSeedDb();
    const logs: string[] = [];
    const warns: string[] = [];
    const firstSecret = "Sup3rS3cret!Pass#2026";
    const secondSecret = "Reset$Pass#2026!";

    const first = await seedDatabase({
      env: {
        ADMIN_USERNAME: "  OpsAdmin ",
        ADMIN_PASSWORD: firstSecret,
      },
      demo: false,
      db,
      log: (msg) => logs.push(msg),
      warn: (msg) => warns.push(msg),
    });

    expect(first.adminUsername).toBe("opsadmin");
    expect(first.adminAction).toBe("created");
    expect(first.otherAdmins).toEqual([]);
    expect(first.demoSeeded).toBe(false);
    expect(accounts).toHaveLength(1);
    expect(accounts[0].role).toBe(Role.ADMIN);
    expect(accounts[0].isLocked).toBe(false);
    expect(await verifyPassword(firstSecret, accounts[0].passwordHash)).toBe(true);
    expect(shops).toHaveLength(0);
    expect(deliveryPoints).toHaveLength(0);
    expect(mealWindows).toHaveLength(0);
    expect(warns).toHaveLength(0);
    expect(logs[0]).toContain("tạo tài khoản ADMIN mới");

    // Simulate active sessions for this admin and for another account
    sessions.push(
      {
        id: "sess_admin",
        tokenHash: "hash_1",
        accountId: accounts[0].id,
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
        lastSeenAt: new Date(),
      },
      {
        id: "sess_other",
        tokenHash: "hash_2",
        accountId: "other_account",
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
        lastSeenAt: new Date(),
      },
    );

    // Running again resets the admin password and clears that admin's sessions
    const second = await seedDatabase({
      env: {
        ADMIN_USERNAME: "opsadmin",
        ADMIN_PASSWORD: secondSecret,
      },
      demo: false,
      db,
      log: (msg) => logs.push(msg),
      warn: (msg) => warns.push(msg),
    });

    expect(second.adminAction).toBe("reset");
    expect(accounts).toHaveLength(1);
    expect(await verifyPassword(secondSecret, accounts[0].passwordHash)).toBe(true);
    expect(sessions.map((s) => s.id)).toEqual(["sess_other"]);
    expect(logs[1]).toContain("đặt lại mật khẩu");

    const combinedLogs = [...logs, ...warns].join("\n");
    expect(combinedLogs).not.toContain(firstSecret);
    expect(combinedLogs).not.toContain(secondSecret);
    expect(combinedLogs).not.toContain(accounts[0].passwordHash);
  });

  it("warns when another ADMIN account already exists", async () => {
    const { db, accounts } = createFakeSeedDb();
    const now = new Date();
    accounts.push({
      id: "admin_old",
      username: "oldadmin",
      displayName: "Old Admin",
      passwordHash: "hash",
      role: Role.ADMIN,
      isLocked: false,
      shopId: null,
      createdAt: now,
      updatedAt: now,
    });

    const warns: string[] = [];
    const result = await seedDatabase({
      env: {
        ADMIN_USERNAME: "newadmin",
        ADMIN_PASSWORD: "NewAdmin$ecret1",
      },
      db,
      log: () => {},
      warn: (msg) => warns.push(msg),
    });

    expect(result.adminAction).toBe("created");
    expect(result.otherAdmins).toEqual(["oldadmin"]);
    expect(accounts).toHaveLength(2);
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain("oldadmin");
  });

  it("parses --demo and --reset flags", () => {
    expect(parseSeedArgs(["--demo", "--reset"])).toEqual({ demo: true, reset: true });
    expect(parseSeedArgs(["--reset"])).toEqual({ demo: false, reset: true });
  });

  it("requires DEMO_SELLER_PASSWORD (at least 8 characters) for --demo and writes nothing without it", async () => {
    const { db, accounts, shops } = createFakeDemoDb();
    const dir = await mkdtemp(path.join(tmpdir(), "seed-demo-"));

    expect(() => readDemoSellerPassword({})).toThrow(/DEMO_SELLER_PASSWORD/);
    expect(() => readDemoSellerPassword({ DEMO_SELLER_PASSWORD: "short" })).toThrow(
      SeedConfigError,
    );
    expect(readDemoSellerPassword({ DEMO_SELLER_PASSWORD: "LongEnough1" })).toBe(
      "LongEnough1",
    );

    await expect(
      seedDatabase({
        env: { ADMIN_USERNAME: "sysadmin", ADMIN_PASSWORD: "Another$ecret99" },
        demo: true,
        db,
        uploadDir: dir,
        log: () => {},
        warn: () => {},
      }),
    ).rejects.toThrow(/DEMO_SELLER_PASSWORD/);
    expect(accounts).toHaveLength(0);
    expect(shops).toHaveLength(0);
    expect(await readdir(dir)).toEqual([]);
  });

  it("without --demo creates only the admin: no shop, dish, set meal or meal", async () => {
    const fake = createFakeDemoDb();
    const dir = await mkdtemp(path.join(tmpdir(), "seed-nodemo-"));
    const result = await seedDatabase({
      env: { ADMIN_USERNAME: "sysadmin", ADMIN_PASSWORD: "Another$ecret99" },
      db: fake.db,
      uploadDir: dir,
      log: () => {},
      warn: () => {},
    });
    expect(result.demoSeeded).toBe(false);
    expect(fake.accounts).toHaveLength(1);
    expect(fake.accounts[0].role).toBe(Role.ADMIN);
    expect(fake.shops).toHaveLength(0);
    expect(result.deliveryPointsCount).toBe(0);
    expect(result.mealWindowsCount).toBe(0);
    expect(await readdir(dir)).toEqual([]);
    for (const [key, value] of Object.entries(fake)) {
      if (key === "db" || key === "accounts") continue;
      if (Array.isArray(value)) expect(value, key).toHaveLength(0);
    }
  });

  it("refuses --reset without --demo", async () => {
    const { db, accounts } = createFakeDemoDb();
    await expect(
      seedDatabase({ env: DEMO_ENV, reset: true, db, log: () => {}, warn: () => {} }),
    ).rejects.toThrow(/--reset/);
    expect(accounts).toHaveLength(0);
  });

  it("demo windows are valid for the admin form and cover every minute except 23:59", () => {
    const windows = {
      lunch: { start: DEMO_MEAL_WINDOWS[0].startTime, end: DEMO_MEAL_WINDOWS[0].endTime },
      dinner: { start: DEMO_MEAL_WINDOWS[1].startTime, end: DEMO_MEAL_WINDOWS[1].endTime },
    };
    expect(validateMealWindows(windows)).toEqual({});
    const midnightVn = new Date("2026-12-13T17:00:00.000Z");
    for (let minute = 0; minute < 24 * 60 - 1; minute += 1) {
      const at = new Date(midnightVn.getTime() + minute * 60_000);
      expect(getCurrentMeal(at, windows)).toBe(minute < 12 * 60 ? "lunch" : "dinner");
    }
  });

  it("seeds admin, 3 shops with seller accounts, dishes with images, 2 set meals each, 5 delivery points and opens today's meal", async () => {
    const fake = createFakeDemoDb();
    const dir = await mkdtemp(path.join(tmpdir(), "seed-demo-"));
    const logs: string[] = [];
    const warns: string[] = [];

    const result = await seedDatabase({
      env: DEMO_ENV,
      demo: true,
      db: fake.db,
      uploadDir: dir,
      now: () => VN_MORNING,
      log: (m) => logs.push(m),
      warn: (m) => warns.push(m),
    });

    expect(result).toMatchObject({
      adminUsername: "sysadmin",
      adminAction: "created",
      demoSeeded: true,
      reset: false,
      shopsCount: 3,
      sellerUsernames: ["comnha", "bunpho", "bepxanh"],
      setMealsCount: 4,
      deliveryPointsCount: 5,
      mealWindowsCount: 2,
      openedMeal: "lunch",
    });

    // 1 admin + 3 sellers, each seller bound to its own shop.
    expect(fake.accounts.filter((a) => a.role === Role.ADMIN)).toHaveLength(1);
    const sellers = fake.accounts.filter((a) => a.role === Role.SELLER);
    expect(sellers).toHaveLength(3);
    expect(fake.shops).toHaveLength(3);
    expect(new Set(sellers.map((s) => s.shopId))).toEqual(
      new Set(fake.shops.map((s) => s.id)),
    );
    const admin = fake.accounts.find((a) => a.role === Role.ADMIN)!;
    expect(await verifyPassword(DEMO_ENV.ADMIN_PASSWORD, admin.passwordHash)).toBe(true);
    for (const seller of sellers) {
      expect(seller.isLocked).toBe(false);
      expect(await verifyPassword(DEMO_ENV.DEMO_SELLER_PASSWORD, seller.passwordHash)).toBe(
        true,
      );
    }

    expect(fake.deliveryPoints).toHaveLength(5);
    expect(fake.deliveryPoints.every((d) => !d.isHidden)).toBe(true);
    expect(fake.mealWindows).toHaveLength(2);

    // Images: upload naming rule, files exist in the upload dir, decodable PNGs.
    const files = await readdir(dir);
    expect(files.length).toBe(result.imagesCount);
    for (const file of files) expect(file).toMatch(UPLOAD_NAME_PATTERN);
    const firstImage = await readFile(path.join(dir, files[0]));
    expect(detectImageKind(firstImage)).toBe("png");

    for (const shop of fake.shops) {
      expect(shop.isLocked).toBe(false);
      expect(shop.imageUrl).toMatch(/^\/uploads\/[a-f0-9]{32}\.png$/);
      expect(shop.phone).toMatch(/^0[35789]\d{8}$/);
      expect(shop.address).toBeTruthy();
      const tiers = fake.priceTiers
        .filter((t) => t.shopId === shop.id && t.deletedAt === null)
        .map((t) => t.priceVnd);
      expect(tiers).toEqual([35_000, 40_000, 45_000, 50_000]);
      // Mỗi tick trỏ vào mức chung cùng giá.
      for (const t of fake.priceTiers.filter((r) => r.shopId === shop.id)) {
        const shared = fake.sharedTiers.find((p) => p.id === t.priceTierId);
        expect(shared?.priceVnd).toBe(t.priceVnd);
      }
      expect(
        fake.shopCategories.filter((c) => c.shopId === shop.id).length,
      ).toBeGreaterThan(0);
      const dishes = fake.dishes.filter((d) => d.shopId === shop.id);
      expect(dishes.length).toBeGreaterThan(0);
      for (const dish of dishes) {
        expect(dish.isAvailable).toBe(true);
        expect(dish.isHidden).toBe(false);
        expect(dish.priceVnd).toBeNull();
        const name = String(dish.imageUrl).replace("/uploads/", "");
        expect(files).toContain(name);
      }
      const sets = fake.setMeals.filter((s) => s.shopId === shop.id);
      expect(sets).toHaveLength(shop.saleMode === "ITEM" ? 0 : 2);
      for (const set of sets) {
        expect(tiers).toContain(set.priceVnd);
        expect(files).toContain(String(set.imageUrl).replace("/uploads/", ""));
        const items = fake.setMealItems.filter((i) => i.setMealId === set.id);
        expect(items.length).toBeGreaterThan(0);
        const orderable = isSetMealOrderable({
          isHidden: Boolean(set.isHidden),
          items: items.map((i) => ({
            dish: (dishes.find((d) => d.id === i.dishId) as
              | { isAvailable: boolean; isHidden: boolean }
              | undefined) ?? null,
          })),
        });
        expect(orderable).toBe(true);
      }
    }
    expect(fake.dishes).toHaveLength(result.dishesCount);

    // Kiểu bán: Bún Phở = Món lẻ, hai quán còn lại = Suất.
    const bySlug = (slug: string) => fake.shops.find((s) => s.slug === slug)!;
    expect(bySlug("bun-pho-san-bay").saleMode).toBe("ITEM");
    expect(bySlug("com-nha-noi-bai").saleMode).toBe("COMBO");
    expect(bySlug("bep-xanh-healthy").saleMode).toBe("COMBO");

    // Bún Phở: mọi món có đơn giá (bội số 1.000).
    const bunPho = fake.dishes.filter((d) => d.shopId === bySlug("bun-pho-san-bay").id);
    const unit = (shopId: string, name: string) =>
      fake.dishes.find((d) => d.shopId === shopId && d.name === name)?.unitPriceVnd;
    for (const d of bunPho) expect(Number(d.unitPriceVnd) % 1000).toBe(0);
    expect(unit(bySlug("bun-pho-san-bay").id, "Bún chả Hà Nội")).toBe(45_000);
    expect(unit(bySlug("bun-pho-san-bay").id, "Trà đá")).toBe(5_000);
    expect(unit(bySlug("bun-pho-san-bay").id, "Quẩy")).toBe(5_000);

    // Cơm Nhà: nhóm Mặn/Rau, giới hạn theo mức giá, trà đá bán lẻ; món trong suất không có đơn giá.
    const comNha = bySlug("com-nha-noi-bai");
    expect(unit(comNha.id, "Trà đá")).toBe(5_000);
    expect(unit(comNha.id, "Cơm trắng")).toBeNull();
    const groups = fake.dishGroups.filter((g) => g.shopId === comNha.id);
    expect(groups.map((g) => g.name)).toEqual(["Mặn", "Rau"]);
    const gid = (name: string) => groups.find((g) => g.name === name)!.id;
    expect(unit(comNha.id, "Trà đá")).toBe(5_000);
    expect(fake.dishes.find((d) => d.shopId === comNha.id && d.name === "Thịt kho trứng")?.groupId).toBe(gid("Mặn"));
    expect(fake.dishes.find((d) => d.shopId === comNha.id && d.name === "Rau muống xào tỏi")?.groupId).toBe(gid("Rau"));
    const limitOf = (vnd: number) => {
      const shared = fake.sharedTiers.find((p) => p.priceVnd === vnd)!;
      const limit = fake.tierLimits.find(
        (l) => l.shopId === comNha.id && l.priceTierId === shared.id,
      )!;
      const g = Object.fromEntries(
        fake.groupLimits
          .filter((r) => r.limitId === limit.id)
          .map((r) => [groups.find((x) => x.id === r.groupId)!.name, r.maxCount]),
      );
      return { maxDishes: limit.maxDishes, ...g };
    };
    expect(limitOf(35_000)).toEqual({ maxDishes: null, Mặn: 2, Rau: 1 });
    expect(limitOf(40_000)).toEqual({ maxDishes: 4, Mặn: 3, Rau: 2 });
    expect(limitOf(45_000)).toEqual({ maxDishes: 4, Mặn: 3, Rau: 2 });
    expect(fake.tierLimits.filter((l) => l.shopId !== comNha.id)).toHaveLength(0);

    // Today's lunch is open for every shop until the window end (12:00 VN).
    expect(fake.shopMeals).toHaveLength(3);
    for (const meal of fake.shopMeals) {
      expect(meal.mealType).toBe(MealType.LUNCH);
      expect(meal.isOpen).toBe(true);
      expect((meal.serviceDate as Date).toISOString()).toBe("2026-12-14T00:00:00.000Z");
      expect((meal.closeAt as Date).toISOString()).toBe("2026-12-14T05:00:00.000Z");
    }

    const output = [...logs, ...warns].join("\n");
    expect(output).not.toContain(DEMO_ENV.ADMIN_PASSWORD);
    expect(output).not.toContain(DEMO_ENV.DEMO_SELLER_PASSWORD);
    for (const a of fake.accounts) expect(output).not.toContain(a.passwordHash);
  });

  it("re-running --demo is idempotent and resets demo seller passwords and sessions", async () => {
    const fake = createFakeDemoDb();
    const dir = await mkdtemp(path.join(tmpdir(), "seed-demo-"));
    const run = (env = DEMO_ENV) =>
      seedDatabase({
        env,
        demo: true,
        db: fake.db,
        uploadDir: dir,
        now: () => VN_MORNING,
        log: () => {},
        warn: () => {},
      });

    await run();
    const snapshot = {
      accounts: fake.accounts.length,
      shops: fake.shops.length,
      dishes: fake.dishes.length,
      setMeals: fake.setMeals.length,
      setMealItems: fake.setMealItems.length,
      priceTiers: fake.priceTiers.length,
      sharedTiers: fake.sharedTiers.length,
      categories: fake.categories.length,
      shopCategories: fake.shopCategories.length,
      deliveryPoints: fake.deliveryPoints.length,
      mealWindows: fake.mealWindows.length,
      shopMeals: fake.shopMeals.length,
      dishGroups: fake.dishGroups.length,
      tierLimits: fake.tierLimits.length,
      groupLimits: fake.groupLimits.length,
      files: (await readdir(dir)).length,
    };

    const seller = fake.accounts.find((a) => a.username === "comnha")!;
    fake.sessions.push({
      id: "sess_seller",
      tokenHash: "h",
      accountId: seller.id,
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      lastSeenAt: new Date(),
    });
    // The shop hid a dish and locked itself; the demo seed puts it back.
    fake.dishes[0].isHidden = true;
    fake.shops[0].isLocked = true;

    const newSecret = "Changed$eller#88";
    const second = await run({ ...DEMO_ENV, DEMO_SELLER_PASSWORD: newSecret });

    expect(second.adminAction).toBe("reset");
    expect({
      accounts: fake.accounts.length,
      shops: fake.shops.length,
      dishes: fake.dishes.length,
      setMeals: fake.setMeals.length,
      setMealItems: fake.setMealItems.length,
      priceTiers: fake.priceTiers.length,
      sharedTiers: fake.sharedTiers.length,
      categories: fake.categories.length,
      shopCategories: fake.shopCategories.length,
      deliveryPoints: fake.deliveryPoints.length,
      mealWindows: fake.mealWindows.length,
      shopMeals: fake.shopMeals.length,
      dishGroups: fake.dishGroups.length,
      tierLimits: fake.tierLimits.length,
      groupLimits: fake.groupLimits.length,
      files: (await readdir(dir)).length,
    }).toEqual(snapshot);
    expect(fake.sessions).toHaveLength(0);
    expect(fake.dishes[0].isHidden).toBe(false);
    expect(fake.shops[0].isLocked).toBe(false);
    const updated = fake.accounts.find((a) => a.username === "comnha")!;
    expect(await verifyPassword(newSecret, updated.passwordHash)).toBe(true);
  });

  it("does not open a meal outside every window (23:59 VN)", async () => {
    const fake = createFakeDemoDb();
    const dir = await mkdtemp(path.join(tmpdir(), "seed-demo-"));
    const result = await seedDatabase({
      env: DEMO_ENV,
      demo: true,
      db: fake.db,
      uploadDir: dir,
      now: () => new Date("2026-12-14T16:59:30.000Z"),
      log: () => {},
      warn: () => {},
    });
    expect(result.openedMeal).toBeNull();
    expect(fake.shopMeals).toHaveLength(0);
  });

  it("refuses to turn an existing ADMIN account into a demo seller", async () => {
    const fake = createFakeDemoDb();
    const dir = await mkdtemp(path.join(tmpdir(), "seed-demo-"));
    const now = new Date();
    fake.accounts.push({
      id: "admin_bunpho",
      username: "bunpho",
      displayName: "Admin",
      passwordHash: "keep-me",
      role: Role.ADMIN,
      isLocked: false,
      shopId: null,
      createdAt: now,
      updatedAt: now,
    });
    await expect(
      seedDatabase({
        env: DEMO_ENV,
        demo: true,
        db: fake.db,
        uploadDir: dir,
        now: () => VN_MORNING,
        log: () => {},
        warn: () => {},
      }),
    ).rejects.toThrow(SeedConfigError);
    expect(fake.accounts.find((a) => a.id === "admin_bunpho")?.passwordHash).toBe("keep-me");
  });

  it("--demo --reset wipes every table first and then seeds the same demo set", async () => {
    const fake = createFakeDemoDb();
    const dir = await mkdtemp(path.join(tmpdir(), "seed-demo-"));
    const opts = {
      env: DEMO_ENV,
      demo: true,
      db: fake.db,
      uploadDir: dir,
      now: () => VN_MORNING,
      log: () => {},
      warn: () => {},
    };
    await seedDatabase(opts);
    const counts = () => ({
      accounts: fake.accounts.length,
      shops: fake.shops.length,
      dishes: fake.dishes.length,
      setMeals: fake.setMeals.length,
      deliveryPoints: fake.deliveryPoints.length,
      shopMeals: fake.shopMeals.length,
    });
    const clean = counts();

    // Data a tester added by hand, plus an order.
    await fake.db.shop.upsert({
      where: { slug: "extra" },
      update: {},
      create: { slug: "extra", name: "Quán thêm" },
    });
    await fake.db.deliveryPoint.upsert({
      where: { name: "Điểm thêm" },
      update: {},
      create: { name: "Điểm thêm" },
    });
    fake.orders.push({ id: "order_1" });
    expect(counts()).not.toEqual(clean);

    const warns: string[] = [];
    const result = await seedDatabase({ ...opts, reset: true, warn: (m) => warns.push(m) });
    expect(result.reset).toBe(true);
    expect(fake.orders).toHaveLength(0);
    expect(counts()).toEqual(clean);
    expect(warns.join("\n")).toContain("Đã xóa toàn bộ dữ liệu");
    expect(RESET_TABLES.indexOf("order")).toBeLessThan(RESET_TABLES.indexOf("shop"));
    expect(RESET_TABLES.indexOf("order")).toBeLessThan(RESET_TABLES.indexOf("deliveryPoint"));
    expect(RESET_TABLES.indexOf("order")).toBeLessThan(RESET_TABLES.indexOf("shopMeal"));
    expect(RESET_TABLES.indexOf("shopPriceTier")).toBeLessThan(RESET_TABLES.indexOf("priceTier"));
  });

  it("removeUploadedImages deletes only regular files named by the upload rule", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "seed-uploads-"));
    const outside = await mkdtemp(path.join(tmpdir(), "seed-outside-"));
    const hex = (c: string) => c.repeat(32);
    const removable = [`${hex("a")}.png`, `${hex("b")}.jpg`, `${hex("c")}.webp`];
    for (const name of removable) await writeFile(path.join(dir, name), "x");
    const kept = [
      "notes.txt",
      `${hex("d")}.gif`,
      `${hex("A")}.png`,
      `${"e".repeat(31)}.png`,
      `${hex("f")}.png.bak`,
    ];
    for (const name of kept) await writeFile(path.join(dir, name), "keep");
    // A directory and a symlink whose names match the rule must survive too.
    const dirName = `${hex("1")}.png`;
    await mkdir(path.join(dir, dirName));
    await writeFile(path.join(dir, dirName, "inner.txt"), "keep");
    const target = path.join(outside, `${hex("2")}.png`);
    await writeFile(target, "outside");
    const linkName = `${hex("3")}.png`;
    await symlink(target, path.join(dir, linkName));

    expect(await removeUploadedImages(dir)).toBe(3);

    const left = await readdir(dir);
    for (const name of removable) expect(left).not.toContain(name);
    expect(left.sort()).toEqual([...kept, dirName, linkName].sort());
    expect((await lstat(path.join(dir, linkName))).isSymbolicLink()).toBe(true);
    expect(await readFile(target, "utf8")).toBe("outside");
    expect(await readFile(path.join(dir, dirName, "inner.txt"), "utf8")).toBe("keep");

    // A missing directory is simply empty.
    expect(await removeUploadedImages(path.join(dir, "missing"))).toBe(0);
  });

  it("--demo --reset removes old uploaded images before writing the demo images", async () => {
    const fake = createFakeDemoDb();
    const dir = await mkdtemp(path.join(tmpdir(), "seed-demo-"));
    const opts = {
      env: DEMO_ENV,
      demo: true,
      db: fake.db,
      uploadDir: dir,
      now: () => VN_MORNING,
      log: () => {},
      warn: () => {},
    };
    await seedDatabase(opts);
    const demoFiles = (await readdir(dir)).sort();

    const oldPhoto = `${"9".repeat(32)}.jpg`;
    await writeFile(path.join(dir, oldPhoto), "old dish photo");
    await writeFile(path.join(dir, "README.txt"), "not an upload");

    // Without --reset an earlier upload is left alone.
    await seedDatabase(opts);
    expect(await readdir(dir)).toContain(oldPhoto);

    const result = await seedDatabase({ ...opts, reset: true });
    const after = await readdir(dir);
    expect(after).not.toContain(oldPhoto);
    expect(after).toContain("README.txt");
    expect(after.filter((n) => n !== "README.txt").sort()).toEqual(demoFiles);
    expect(result.imagesCount).toBe(demoFiles.length);
    for (const shop of fake.shops) {
      expect(after).toContain(String(shop.imageUrl).replace("/uploads/", ""));
    }
  });

  it("docker compose has a one-off seed service behind the seed profile", async () => {
    const compose = await readFile(path.resolve("docker-compose.yml"), "utf8");
    const dockerfile = await readFile(path.resolve("Dockerfile"), "utf8");
    const envExample = await readFile(path.resolve(".env.example"), "utf8");

    const seedBlock = /\n  seed:\n((?:    .*\n|\s*\n)+)/.exec(compose)?.[1] ?? "";
    expect(seedBlock).toContain('profiles: ["seed"]');
    expect(seedBlock).toContain("target: seed");
    expect(seedBlock).toContain("uploads:/app/uploads");
    expect(seedBlock).toContain('restart: "no"');
    // Only the seed service sits behind a profile; app/migrate/postgres still start with `up`.
    expect(compose.match(/profiles:/g)).toHaveLength(1);

    expect(dockerfile).toMatch(/^FROM deps AS seed$/m);
    expect(dockerfile).toContain('ENTRYPOINT ["node_modules/.bin/tsx", "prisma/seed.ts"]');
    // No default CMD: `docker compose run --rm seed` must only create the admin.
    expect(dockerfile).not.toMatch(/^CMD .*--demo/m);

    expect(envExample).toMatch(/^DEMO_SELLER_PASSWORD="change-me-[^"]+"$/m);

    // The app port binds to localhost unless APP_BIND says otherwise.
    expect(compose).toContain('- "${APP_BIND:-127.0.0.1}:3000:3000"');
    expect(compose).not.toMatch(/- "3000:3000"/);
    expect(envExample).toMatch(/^# APP_BIND="127\.0\.0\.1"$/m);
  });
});
