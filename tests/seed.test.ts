import { execFile } from "node:child_process";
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
import { verifyPassword } from "@/lib/auth/password";
import {
  DEMO_DELIVERY_POINTS,
  DEMO_MEAL_WINDOWS,
  DEMO_SHOPS,
  SeedConfigError,
  parseSeedArgs,
  readAdminCredentials,
  seedDatabase,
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
        where: { accountId?: string };
      }) => {
        let count = 0;
        for (let i = sessions.length - 1; i >= 0; i -= 1) {
          if (
            where.accountId === undefined ||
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

describe("prisma/seed", () => {
  it("parses --demo flag", () => {
    expect(parseSeedArgs([])).toEqual({ demo: false });
    expect(parseSeedArgs(["--demo"])).toEqual({ demo: true });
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

  it("seeds demo shops (with null phone), delivery points, and meal windows idempotently when --demo is set", async () => {
    const { db, accounts, shops, deliveryPoints, mealWindows } = createFakeSeedDb();
    const logs: string[] = [];
    const secret = "Another$ecret99";

    const result = await seedDatabase({
      env: {
        ADMIN_USERNAME: "sysadmin",
        ADMIN_PASSWORD: secret,
      },
      demo: true,
      db,
      log: (msg) => logs.push(msg),
      warn: () => {},
    });

    expect(result).toEqual({
      adminUsername: "sysadmin",
      adminAction: "created",
      otherAdmins: [],
      demoSeeded: true,
      shopsCount: DEMO_SHOPS.length,
      deliveryPointsCount: DEMO_DELIVERY_POINTS.length,
      mealWindowsCount: DEMO_MEAL_WINDOWS.length,
    });
    expect(accounts).toHaveLength(1);
    expect(shops).toHaveLength(DEMO_SHOPS.length);
    expect(shops.every((s) => s.phone === null)).toBe(true);
    expect(deliveryPoints).toHaveLength(DEMO_DELIVERY_POINTS.length);
    expect(mealWindows).toHaveLength(DEMO_MEAL_WINDOWS.length);

    // Running --demo a second time must not duplicate records
    await seedDatabase({
      env: {
        ADMIN_USERNAME: "sysadmin",
        ADMIN_PASSWORD: secret,
      },
      demo: true,
      db,
      log: (msg) => logs.push(msg),
      warn: () => {},
    });

    expect(accounts).toHaveLength(1);
    expect(shops).toHaveLength(DEMO_SHOPS.length);
    expect(deliveryPoints).toHaveLength(DEMO_DELIVERY_POINTS.length);
    expect(mealWindows).toHaveLength(DEMO_MEAL_WINDOWS.length);
    expect(logs.join("\n")).not.toContain(secret);
  });
});
