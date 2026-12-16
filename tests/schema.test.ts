import fs from "node:fs";
import path from "node:path";
import {
  MealType,
  OrderStatus,
  Prisma,
  type PrismaClient,
  Role,
} from "@prisma/client";
import { describe, expect, it } from "vitest";
import { db, prisma } from "@/lib/db";

const MIGRATIONS_DIR = path.join(process.cwd(), "prisma", "migrations");
const dmmfModels = new Map(
  Prisma.dmmf.datamodel.models.map((model) => [model.name, model]),
);

function getField(modelName: Prisma.ModelName, fieldName: string) {
  const model = dmmfModels.get(modelName);
  expect(model, `Model ${modelName} must exist`).toBeDefined();
  const field = model?.fields.find((item) => item.name === fieldName);
  expect(field, `Field ${modelName}.${fieldName} must exist`).toBeDefined();
  return field!;
}

describe("Prisma schema & generated client", () => {
  it("defines required enums with exact values from the plan", () => {
    expect(Object.values(Role)).toEqual(["ADMIN", "SELLER"]);
    expect(Object.values(MealType)).toEqual(["LUNCH", "DINNER"]);
    expect(Object.values(OrderStatus)).toEqual([
      "NEW",
      "COOKING",
      "READY",
      "SHIPPED",
      "CANCELLED",
    ]);
  });

  it("defines all required domain models", () => {
    const modelNames = Object.values(Prisma.ModelName);
    const requiredModels: Prisma.ModelName[] = [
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
    const moneyFieldsFound: string[] = [];

    for (const model of Prisma.dmmf.datamodel.models) {
      for (const field of model.fields) {
        expect(["Float", "Decimal"]).not.toContain(field.type);
        if (
          field.kind === "scalar" &&
          /(price|total|amount|fee|vnd)/i.test(field.name) &&
          !/Id$/.test(field.name) // khóa ngoại (priceTierId) không phải tiền
        ) {
          moneyFieldsFound.push(`${model.name}.${field.name}`);
          expect(field.type).toBe("Int");
          // Giá món có thể trống: giá cũ (không dùng) và đơn giá (chỉ bắt buộc với quán ITEM).
          if (!["Dish.priceVnd", "Dish.unitPriceVnd"].includes(`${model.name}.${field.name}`)) {
            expect(field.isRequired).toBe(true);
          }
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
    const shopImage = getField("Shop", "imageUrl");
    expect(shopImage.type).toBe("String");
    expect(shopImage.isRequired).toBe(false);
    expect(getField("Shop", "theme").type).toBe("String");
    expect(getField("Shop", "isLocked").type).toBe("Boolean");

    expect(getField("Account", "role").type).toBe("Role");
    expect(getField("Account", "isLocked").type).toBe("Boolean");
    expect(getField("Account", "passwordHash").type).toBe("String");
    const accountShopId = getField("Account", "shopId");
    expect(accountShopId.type).toBe("String");
    expect(accountShopId.isRequired).toBe(false);

    expect(getField("DeliveryPoint", "isHidden").type).toBe("Boolean");
    for (const model of ["Dish", "SetMeal"] as const) {
      const hidden = getField(model, "isHidden");
      expect(hidden.type).toBe("Boolean");
      expect(hidden.isRequired).toBe(true);
      expect(hidden.default).toBe(false);
    }
    expect(getField("DeliveryPoint", "sortOrder").type).toBe("Int");

    const mealWindowType = getField("MealWindow", "mealType");
    expect(mealWindowType.type).toBe("MealType");
    expect(mealWindowType.isUnique).toBe(true);
    expect(getField("MealWindow", "startTime").type).toBe("String");
    expect(getField("MealWindow", "endTime").type).toBe("String");

    const shopMeal = dmmfModels.get("ShopMeal");
    expect(getField("ShopMeal", "serviceDate").type).toBe("DateTime");
    expect(getField("ShopMeal", "openAt").type).toBe("DateTime");
    expect(getField("ShopMeal", "closeAt").type).toBe("DateTime");
    expect(shopMeal?.uniqueFields).toContainEqual([
      "shopId",
      "serviceDate",
      "mealType",
    ]);

    const orderStatus = getField("Order", "status");
    expect(orderStatus.type).toBe("OrderStatus");
    expect(orderStatus.default).toBe(OrderStatus.NEW);
    expect(getField("Order", "phoneNormalized").type).toBe("String");
    expect(getField("Order", "deliveryPointId").type).toBe("String");
    expect(getField("Order", "totalVnd").type).toBe("Int");

    expect(getField("OrderItem", "ordererName").type).toBe("String");
    expect(getField("OrderItem", "itemName").type).toBe("String");
    expect(getField("OrderItem", "unitPriceVnd").type).toBe("Int");
    expect(getField("OrderItem", "quantity").type).toBe("Int");
  });
});

describe("Initial Prisma migration", () => {
  it("contains postgresql migration lock and initial migration file", () => {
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
    expect(fs.existsSync(sqlPath)).toBe(true);
    expect(fs.statSync(sqlPath).size).toBeGreaterThan(0);
  });
});

describe("Hide-flags migration", () => {
  it("adds isHidden to Dish and SetMeal in its own migration", () => {
    const dirs = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((entry) => /^\d{14}_hide_flags$/.test(entry));
    expect(dirs).toHaveLength(1);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, dirs[0], "migration.sql"), "utf8");
    expect(sql).toMatch(/ALTER TABLE "Dish" ADD COLUMN\s+"isHidden" BOOLEAN NOT NULL DEFAULT false/);
    expect(sql).toMatch(/ALTER TABLE "SetMeal" ADD COLUMN\s+"isHidden" BOOLEAN NOT NULL DEFAULT false/);
  });
});

describe("Price tiers & dish categories", () => {
  it("makes Dish.priceVnd nullable and keeps Shop.theme", () => {
    expect(getField("Dish", "priceVnd").isRequired).toBe(false);
    expect(getField("Shop", "theme").type).toBe("String");
  });

  it("defines ShopPriceTier with soft delete", () => {
    expect(getField("ShopPriceTier", "shopId").isRequired).toBe(true);
    expect(getField("ShopPriceTier", "priceVnd").type).toBe("Int");
    expect(getField("ShopPriceTier", "sortOrder").type).toBe("Int");
    expect(getField("ShopPriceTier", "deletedAt").isRequired).toBe(false);
  });

  it("defines DishCategory with unique nameKey and ShopDishCategory join", () => {
    expect(getField("DishCategory", "name").type).toBe("String");
    expect(getField("DishCategory", "nameKey").isUnique).toBe(true);
    const join = dmmfModels.get("ShopDishCategory");
    expect(join?.primaryKey?.fields).toEqual(["shopId", "categoryId"]);
  });

  it("migration adds tables and partial unique index for active tiers", () => {
    const dirs = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((entry) => /^\d{14}_price_tiers_categories$/.test(entry));
    expect(dirs).toHaveLength(1);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, dirs[0], "migration.sql"), "utf8");
    expect(sql).toContain('CREATE TABLE "ShopPriceTier"');
    expect(sql).toContain('CREATE TABLE "DishCategory"');
    expect(sql).toContain('CREATE TABLE "ShopDishCategory"');
    expect(sql).toContain('ALTER TABLE "Dish" ALTER COLUMN "priceVnd" DROP NOT NULL');
    expect(sql).toMatch(/UNIQUE INDEX "[^"]+" ON "ShopPriceTier"\("shopId", "priceVnd"\) WHERE "deletedAt" IS NULL/);
    expect(sql).toMatch(/UNIQUE INDEX "DishCategory_nameKey_key"/);
    expect(sql).not.toMatch(/DROP COLUMN|DROP TABLE/);
  });

  it("defines shared PriceTier and ShopPriceTier.priceTierId (required reference)", () => {
    expect(getField("PriceTier", "priceVnd").type).toBe("Int");
    expect(getField("PriceTier", "sortOrder").type).toBe("Int");
    expect(getField("PriceTier", "deletedAt").isRequired).toBe(false);
    expect(getField("ShopPriceTier", "priceTierId").isRequired).toBe(true);
    expect(getField("ShopPriceTier", "priceTier").relationName).toBeTruthy();
  });

  it("shared price tier migration only adds, backfills and keeps every shop tick", () => {
    const dirs = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((entry) => /^\d{14}_shared_price_tiers$/.test(entry));
    expect(dirs).toHaveLength(1);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, dirs[0], "migration.sql"), "utf8");
    expect(sql).toContain('CREATE TABLE "PriceTier"');
    expect(sql).toMatch(/UNIQUE INDEX "[^"]+" ON "PriceTier"\("priceVnd"\) WHERE "deletedAt" IS NULL/);
    expect(sql).toMatch(
      /UNIQUE INDEX "[^"]+" ON "ShopPriceTier"\("shopId", "priceTierId"\) WHERE "deletedAt" IS NULL/,
    );
    expect(sql).toContain('INSERT INTO "PriceTier"');
    expect(sql).toContain('ALTER COLUMN "priceTierId" SET NOT NULL');
    expect(sql).not.toMatch(/DROP COLUMN|DROP TABLE|DELETE FROM|"OrderItem"/);
  });

  it("dish groups + per-tier limits: nullable Dish.groupId (SET NULL), limits keyed by shop + shared tier", () => {
    expect(getField("Dish", "groupId").isRequired).toBe(false);
    expect(getField("ShopDishGroup", "nameKey").type).toBe("String");
    expect(getField("ShopTierLimit", "priceTierId").isRequired).toBe(true);
    expect(getField("ShopTierLimit", "maxDishes").isRequired).toBe(false);
    expect(getField("ShopTierGroupLimit", "maxCount").type).toBe("Int");
    const dirs = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((entry) => /^\d{14}_dish_groups_tier_limits$/.test(entry));
    expect(dirs).toHaveLength(1);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, dirs[0], "migration.sql"), "utf8");
    expect(sql).toContain('ALTER TABLE "Dish" ADD COLUMN     "groupId" TEXT;');
    expect(sql).toMatch(/"Dish_groupId_fkey"[^;]*ON DELETE SET NULL/);
    expect(sql).toMatch(/UNIQUE INDEX "[^"]+" ON "ShopTierLimit"\("shopId", "priceTierId"\)/);
    expect(sql).toMatch(/UNIQUE INDEX "[^"]+" ON "ShopDishGroup"\("shopId", "nameKey"\)/);
    expect(sql).not.toMatch(/DROP COLUMN|DROP TABLE|DELETE FROM|UPDATE "/);
  });
});

describe("Prisma client singleton (src/lib/db.ts)", () => {
  it("exports a single PrismaClient instance cached on globalThis in non-production", () => {
    expect(typeof prisma.$connect).toBe("function");
    expect(typeof prisma.$disconnect).toBe("function");
    expect(typeof prisma.shop.findMany).toBe("function");
    expect(typeof prisma.order.create).toBe("function");
    expect(db === prisma).toBe(true);
    const globalForPrisma = globalThis as unknown as {
      prisma?: PrismaClient;
    };
    expect(globalForPrisma.prisma === prisma).toBe(true);
  });
});

describe("Shop.saleMode", () => {
  it("is an enum defaulting to ITEM, with a migration that backfills existing shops to COMBO", () => {
    const f = getField("Shop", "saleMode");
    expect(f.type).toBe("SaleMode");
    expect(f.isRequired).toBe(true);
    expect(f.default).toBe("ITEM");
    const dirs = fs.readdirSync(MIGRATIONS_DIR).filter((e) => /^\d{14}_shop_sale_mode$/.test(e));
    expect(dirs).toHaveLength(1);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, dirs[0], "migration.sql"), "utf8");
    expect(sql).toMatch(/ADD COLUMN\s+"saleMode" "SaleMode" NOT NULL DEFAULT 'COMBO'/);
    expect(sql).toMatch(/ALTER COLUMN "saleMode" SET DEFAULT 'ITEM'/);
  });
});

describe("Dish.unitPriceVnd", () => {
  it("is a new optional Int column added by its own migration, leaving the old priceVnd untouched", () => {
    const f = getField("Dish", "unitPriceVnd");
    expect(f.type).toBe("Int");
    expect(f.isRequired).toBe(false);
    expect(getField("Dish", "priceVnd").isRequired).toBe(false);
    const dirs = fs.readdirSync(MIGRATIONS_DIR).filter((e) => /^\d{14}_dish_unit_price$/.test(e));
    expect(dirs).toHaveLength(1);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, dirs[0], "migration.sql"), "utf8");
    expect(sql).toMatch(/ALTER TABLE "Dish" ADD COLUMN\s+"unitPriceVnd" INTEGER;/);
    const statements = sql.replace(/--.*$/gm, "");
    expect(statements).not.toMatch(/"priceVnd"/);
    expect(statements).not.toMatch(/UPDATE|DROP/i);
  });
});

describe("Order.clientRequestId", () => {
  it("is an optional column, unique per (shopMeal, phone, key), added by an add-only migration", () => {
    const f = getField("Order", "clientRequestId");
    expect(f.type).toBe("String");
    expect(f.isRequired).toBe(false);
    const merged = getField("Order", "clientRequestMerged");
    expect(merged.type).toBe("Boolean");
    expect(merged.default).toBe(false);
    const order = dmmfModels.get("Order")!;
    expect(order.uniqueFields).toContainEqual(["shopMealId", "phoneNormalized", "clientRequestId"]);

    const dirs = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((e) => /^\d{14}_order_client_request_id$/.test(e));
    expect(dirs).toHaveLength(1);
    // Chạy sau mọi migration đã có.
    expect(dirs[0] > "20261219100000").toBe(true);
    const all = fs.readdirSync(MIGRATIONS_DIR).filter((e) => /^\d{14}_/.test(e)).sort();
    expect(all).toContain(dirs[0]);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, dirs[0], "migration.sql"), "utf8");
    expect(sql).toMatch(/ALTER TABLE "Order" ADD COLUMN\s+"clientRequestId" TEXT/);
    expect(sql).toMatch(/ADD COLUMN\s+"clientRequestMerged" BOOLEAN NOT NULL DEFAULT false/);
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX "[^"]+" ON "Order"\("shopMealId", "phoneNormalized", "clientRequestId"\)/,
    );
    const statements = sql.replace(/--.*$/gm, "");
    expect(statements).not.toMatch(/UPDATE|DROP|DELETE/i);
  });
});

describe("Order.clientRequestSplit", () => {
  it("is a boolean defaulting to false, added by an add-only migration", () => {
    const f = getField("Order", "clientRequestSplit");
    expect(f.type).toBe("Boolean");
    expect(f.default).toBe(false);
    const dirs = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((e) => /^\d{14}_order_client_request_split$/.test(e));
    expect(dirs).toHaveLength(1);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, dirs[0], "migration.sql"), "utf8");
    expect(sql).toMatch(/ALTER TABLE "Order" ADD COLUMN\s+"clientRequestSplit" BOOLEAN NOT NULL DEFAULT false/);
    expect(sql.replace(/--.*$/gm, "")).not.toMatch(/UPDATE|DROP|DELETE/i);
  });
});

describe("Order cancel/undo columns", () => {
  it("are nullable and added by an add-only migration", () => {
    for (const n of ["cancelledBy", "cancelReason", "prevStatus", "statusChangedAt", "statusChangedBy"]) {
      expect(getField("Order", n).isRequired).toBe(false);
    }
    expect(getField("Order", "cancelledBy").type).toBe("OrderActor");
    expect(getField("Order", "statusChangedBy").type).toBe("OrderActor");
    expect(getField("Order", "prevStatus").type).toBe("OrderStatus");
    const sql = fs.readFileSync(
      path.join(MIGRATIONS_DIR, "20261221090000_order_cancel_undo", "migration.sql"),
      "utf8",
    );
    expect(sql).toMatch(/CREATE TYPE "OrderActor" AS ENUM \('CUSTOMER', 'SHOP'\)/);
    expect(sql.replace(/--.*$/gm, "")).not.toMatch(/UPDATE|DROP|DELETE/i);
  });
});

describe("Customer model and Order.customerId", () => {
  it("defines Customer fields", () => {
    expect(getField("Customer", "zaloId").isUnique).toBe(true);
    expect(getField("Customer", "name").isRequired).toBe(true);
    for (const n of ["pictureUrl", "phone", "lastDeliveryPointId"]) {
      expect(getField("Customer", n).isRequired).toBe(false);
    }
    expect(getField("Customer", "lastDeliveryPoint").relationOnDelete).toBe("SetNull");
  });

  it("adds nullable Order.customerId with SetNull relation and add-only migration", () => {
    expect(getField("Order", "customerId").isRequired).toBe(false);
    expect(getField("Order", "customer").relationOnDelete).toBe("SetNull");
    const sql = fs.readFileSync(
      path.join(MIGRATIONS_DIR, "20261223090000_customer", "migration.sql"),
      "utf8",
    );
    expect(sql).toMatch(/ALTER TABLE "Order" ADD COLUMN\s+"customerId" TEXT;/);
    expect(sql).toMatch(/"Order_customerId_createdAt_idx" ON "Order"\("customerId", "createdAt"\)/);
    expect(sql).toMatch(/"Order_customerId_fkey".*ON DELETE SET NULL/);
    expect(sql).toMatch(/"Customer_lastDeliveryPointId_fkey".*ON DELETE SET NULL/);
    expect(sql.replace(/--.*$/gm, "")).not.toMatch(/^\s*UPDATE\b|DROP|DELETE FROM/im);
  });
});
