import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getPrismaClient, type PrismaClientInstance } from "@/lib/db";

const ROOT = process.cwd();
const SCHEMA_PATH = path.join(ROOT, "prisma", "schema.prisma");
const MIGRATIONS_DIR = path.join(ROOT, "prisma", "migrations");

const schemaContent = fs.readFileSync(SCHEMA_PATH, "utf8");

function parseEnumValues(schema: string, enumName: string): string[] {
  const match = schema.match(
    new RegExp(`enum\\s+${enumName}\\s*\\{([\\s\\S]*?)\\}`, "m"),
  );
  if (!match) {
    return [];
  }
  return match[1]
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, "").trim())
    .filter(Boolean);
}

function parseModelBody(schema: string, modelName: string): string {
  const match = schema.match(
    new RegExp(`model\\s+${modelName}\\s*\\{([\\s\\S]*?)\\n\\}`, "m"),
  );
  return match ? match[1] : "";
}

function parseAllModels(schema: string): Array<{ name: string; body: string }> {
  const models: Array<{ name: string; body: string }> = [];
  const regex = /model\s+(\w+)\s*\{([\s\S]*?)\n\}/gm;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(schema)) !== null) {
    models.push({ name: match[1], body: match[2] });
  }
  return models;
}

describe("Prisma schema", () => {
  it("configures postgresql datasource and prisma-client-js generator", () => {
    expect(schemaContent).toMatch(/provider\s*=\s*"postgresql"/);
    expect(schemaContent).toMatch(/provider\s*=\s*"prisma-client-js"/);
    expect(schemaContent).toMatch(/url\s*=\s*env\("DATABASE_URL"\)/);
  });

  it("defines required enums with exact values from the plan", () => {
    expect(parseEnumValues(schemaContent, "Role")).toEqual([
      "ADMIN",
      "SELLER",
    ]);
    expect(parseEnumValues(schemaContent, "MealType")).toEqual([
      "LUNCH",
      "DINNER",
    ]);
    expect(parseEnumValues(schemaContent, "OrderStatus")).toEqual([
      "NEW",
      "COOKING",
      "READY",
      "SHIPPED",
      "CANCELLED",
    ]);
  });

  it("defines all required domain models", () => {
    const modelNames = parseAllModels(schemaContent).map((m) => m.name);
    const requiredModels = [
      "Shop",
      "Account",
      "Session",
      "Dish",
      "SetMeal",
      "SetMealItem",
      "DeliveryPoint",
      "MealWindow",
      "ShopMeal",
      "Order",
      "OrderItem",
      "KnownPhone",
      "Notification",
      "LoginAttempt",
    ];
    for (const modelName of requiredModels) {
      expect(modelNames).toContain(modelName);
    }
  });

  it("uses Int VND for every monetary field and never Float or Decimal", () => {
    expect(schemaContent).not.toMatch(/\b(Float|Decimal)\b/);

    const moneyFieldsFound: string[] = [];
    for (const model of parseAllModels(schemaContent)) {
      for (const rawLine of model.body.split("\n")) {
        const line = rawLine.trim();
        if (!line || line.startsWith("@@") || line.startsWith("//")) continue;
        const [fieldName, fieldType] = line.split(/\s+/);
        if (/(price|total|amount|fee|vnd)/i.test(fieldName)) {
          moneyFieldsFound.push(`${model.name}.${fieldName}`);
          expect(fieldType).toBe("Int");
        }
      }
    }

    expect(moneyFieldsFound).toEqual(
      expect.arrayContaining([
        "Dish.priceVnd",
        "SetMeal.priceVnd",
        "Order.totalVnd",
        "OrderItem.unitPriceVnd",
      ]),
    );
  });

  it("captures key domain fields and constraints", () => {
    const shop = parseModelBody(schemaContent, "Shop");
    expect(shop).toMatch(/imageUrl\s+String\?/);
    expect(shop).toMatch(/theme\s+String/);
    expect(shop).toMatch(/isLocked\s+Boolean/);

    const account = parseModelBody(schemaContent, "Account");
    expect(account).toMatch(/role\s+Role/);
    expect(account).toMatch(/isLocked\s+Boolean/);
    expect(account).toMatch(/passwordHash\s+String/);
    expect(account).toMatch(/shopId\s+String\?/);

    const deliveryPoint = parseModelBody(schemaContent, "DeliveryPoint");
    expect(deliveryPoint).toMatch(/isHidden\s+Boolean/);
    expect(deliveryPoint).toMatch(/sortOrder\s+Int/);

    const mealWindow = parseModelBody(schemaContent, "MealWindow");
    expect(mealWindow).toMatch(/mealType\s+MealType\s+@unique/);
    expect(mealWindow).toMatch(/startTime\s+String/);
    expect(mealWindow).toMatch(/endTime\s+String/);

    const shopMeal = parseModelBody(schemaContent, "ShopMeal");
    expect(shopMeal).toMatch(/serviceDate\s+DateTime\s+@db\.Date/);
    expect(shopMeal).toMatch(/openAt\s+DateTime/);
    expect(shopMeal).toMatch(/closeAt\s+DateTime/);
    expect(shopMeal).toMatch(/@@unique\(\[shopId,\s*serviceDate,\s*mealType\]\)/);

    const order = parseModelBody(schemaContent, "Order");
    expect(order).toMatch(/status\s+OrderStatus\s+@default\(NEW\)/);
    expect(order).toMatch(/phoneNormalized\s+String/);
    expect(order).toMatch(/deliveryPointId\s+String/);
    expect(order).toMatch(/totalVnd\s+Int/);

    const orderItem = parseModelBody(schemaContent, "OrderItem");
    expect(orderItem).toMatch(/ordererName\s+String/);
    expect(orderItem).toMatch(/itemName\s+String/);
    expect(orderItem).toMatch(/unitPriceVnd\s+Int/);
    expect(orderItem).toMatch(/quantity\s+Int/);
  });
});

describe("Initial Prisma migration", () => {
  it("contains postgresql migration lock and init migration SQL matching schema", () => {
    const lockPath = path.join(MIGRATIONS_DIR, "migration_lock.toml");
    expect(fs.existsSync(lockPath)).toBe(true);
    expect(fs.readFileSync(lockPath, "utf8")).toContain(
      'provider = "postgresql"',
    );

    const initDirs = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((entry) => /^\d{14}_init$/.test(entry));
    expect(initDirs).toHaveLength(1);

    const sqlPath = path.join(MIGRATIONS_DIR, initDirs[0], "migration.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");

    expect(sql).toContain(`CREATE TYPE "Role" AS ENUM ('ADMIN', 'SELLER');`);
    expect(sql).toContain(`CREATE TYPE "MealType" AS ENUM ('LUNCH', 'DINNER');`);
    expect(sql).toContain(
      `CREATE TYPE "OrderStatus" AS ENUM ('NEW', 'COOKING', 'READY', 'SHIPPED', 'CANCELLED');`,
    );
    expect(sql).not.toMatch(/\b(DOUBLE PRECISION|REAL|NUMERIC|DECIMAL)\b/i);

    for (const model of parseAllModels(schemaContent)) {
      expect(sql).toContain(`CREATE TABLE "${model.name}"`);
    }
  });
});

describe("Prisma client singleton (src/lib/db.ts)", () => {
  const globalForPrisma = globalThis as unknown as {
    prisma?: PrismaClientInstance;
  };

  afterEach(() => {
    delete globalForPrisma.prisma;
  });

  it("returns the same client instance across repeated calls", () => {
    let createdCount = 0;
    class FakePrismaClient implements PrismaClientInstance {
      readonly id: number;
      constructor() {
        createdCount += 1;
        this.id = createdCount;
      }
      async $connect() {}
      async $disconnect() {}
    }

    const first = getPrismaClient(FakePrismaClient);
    const second = getPrismaClient(FakePrismaClient);

    expect(first).toBe(second);
    expect(createdCount).toBe(1);
  });
});
