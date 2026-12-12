import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import {
  MealType,
  Role,
  type Account,
  type DeliveryPoint,
  type MealWindow,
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
  const shops: Shop[] = [];
  const deliveryPoints: DeliveryPoint[] = [];
  const mealWindows: MealWindow[] = [];

  const db: SeedDb = {
    account: {
      upsert: (async ({
        where,
        update,
        create,
      }: {
        where: { username?: string };
        update: Partial<Account>;
        create: Partial<Account>;
      }) => {
        const existing = accounts.find((a) => a.username === where.username);
        const now = new Date();
        if (existing) {
          Object.assign(existing, update, { updatedAt: now });
          return { ...existing };
        }
        const row: Account = {
          id: nextId(),
          username: create.username!,
          displayName: create.displayName!,
          passwordHash: create.passwordHash!,
          role: create.role ?? Role.SELLER,
          isLocked: create.isLocked ?? false,
          shopId: create.shopId ?? null,
          createdAt: now,
          updatedAt: now,
        };
        accounts.push(row);
        return { ...row };
      }) as unknown as SeedDb["account"]["upsert"],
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

  return { db, accounts, shops, deliveryPoints, mealWindows };
}

describe("prisma/seed", () => {
  it("parses --demo flag", () => {
    expect(parseSeedArgs([])).toEqual({ demo: false });
    expect(parseSeedArgs(["--demo"])).toEqual({ demo: true });
  });

  it("throws SeedConfigError when ADMIN_USERNAME or ADMIN_PASSWORD is missing", async () => {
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
      }),
    ).rejects.toThrow(/ADMIN_USERNAME.*ADMIN_PASSWORD/);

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

  it("creates 1 ADMIN account idempotently without demo data or leaking password", async () => {
    const { db, accounts, shops, deliveryPoints, mealWindows } = createFakeSeedDb();
    const logs: string[] = [];
    const secret = "Sup3rS3cret!Pass#2026";

    const first = await seedDatabase({
      env: {
        ADMIN_USERNAME: "  OpsAdmin ",
        ADMIN_PASSWORD: secret,
      },
      demo: false,
      db,
      log: (msg) => logs.push(msg),
    });

    expect(first.adminUsername).toBe("opsadmin");
    expect(first.demoSeeded).toBe(false);
    expect(accounts).toHaveLength(1);
    expect(accounts[0].role).toBe(Role.ADMIN);
    expect(accounts[0].isLocked).toBe(false);
    expect(await verifyPassword(secret, accounts[0].passwordHash)).toBe(true);
    expect(shops).toHaveLength(0);
    expect(deliveryPoints).toHaveLength(0);
    expect(mealWindows).toHaveLength(0);

    // Running again must not duplicate the admin account
    await seedDatabase({
      env: {
        ADMIN_USERNAME: "opsadmin",
        ADMIN_PASSWORD: secret,
      },
      demo: false,
      db,
      log: (msg) => logs.push(msg),
    });

    expect(accounts).toHaveLength(1);
    const combinedLogs = logs.join("\n");
    expect(combinedLogs).not.toContain(secret);
    expect(combinedLogs).not.toContain(accounts[0].passwordHash);
  });

  it("seeds demo shops, delivery points, and meal windows idempotently when --demo is set", async () => {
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
    });

    expect(result).toEqual({
      adminUsername: "sysadmin",
      demoSeeded: true,
      shopsCount: DEMO_SHOPS.length,
      deliveryPointsCount: DEMO_DELIVERY_POINTS.length,
      mealWindowsCount: DEMO_MEAL_WINDOWS.length,
    });
    expect(accounts).toHaveLength(1);
    expect(shops).toHaveLength(DEMO_SHOPS.length);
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
    });

    expect(accounts).toHaveLength(1);
    expect(shops).toHaveLength(DEMO_SHOPS.length);
    expect(deliveryPoints).toHaveLength(DEMO_DELIVERY_POINTS.length);
    expect(mealWindows).toHaveLength(DEMO_MEAL_WINDOWS.length);
    expect(logs.join("\n")).not.toContain(secret);
  });
});
