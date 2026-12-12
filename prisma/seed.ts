import path from "node:path";
import { fileURLToPath } from "node:url";
import { MealType, PrismaClient, Role } from "@prisma/client";
import { hashPassword } from "../src/lib/auth/password";
import { normalizeUsername } from "../src/lib/auth/ratelimit";
import { DEFAULT_MEAL_WINDOWS } from "../src/lib/time";

export type SeedEnv = Record<string, string | undefined>;

export class SeedConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SeedConfigError";
  }
}

export interface SeedDb {
  account: Pick<PrismaClient["account"], "upsert">;
  shop: Pick<PrismaClient["shop"], "upsert">;
  deliveryPoint: Pick<PrismaClient["deliveryPoint"], "upsert">;
  mealWindow: Pick<PrismaClient["mealWindow"], "upsert">;
}

export interface SeedOptions {
  env?: SeedEnv;
  demo?: boolean;
  db: SeedDb;
  log?: (message: string) => void;
}

export interface SeedResult {
  adminUsername: string;
  demoSeeded: boolean;
  shopsCount: number;
  deliveryPointsCount: number;
  mealWindowsCount: number;
}

export const DEMO_SHOPS = [
  {
    slug: "com-nha-noi-bai",
    name: "Cơm Nhà Nội Bài",
    description: "Cơm văn phòng, món mặn truyền thống giao nhanh khu vực sân bay.",
    address: "Khu dịch vụ Nội Bài, Sóc Sơn, Hà Nội",
    phone: "0901000001",
  },
  {
    slug: "bun-pho-san-bay",
    name: "Bún Phở Sân Bay",
    description: "Bún bò, phở bò, bún chả nóng hổi phục vụ trưa và tối.",
    address: "Đường Võ Văn Kiệt, Nội Bài, Sóc Sơn, Hà Nội",
    phone: "0901000002",
  },
  {
    slug: "bep-xanh-healthy",
    name: "Bếp Xanh Healthy",
    description: "Cơm gạo lứt, salad, ức gà cho nhân viên hàng không.",
    address: "Cổng A Nhà ga T1, Nội Bài, Sóc Sơn, Hà Nội",
    phone: "0901000003",
  },
] as const;

export const DEMO_DELIVERY_POINTS = [
  {
    name: "Nhà ga T1 - Cổng nhân viên",
    description: "Khu vực cổng kiểm soát nhân viên nhà ga T1",
    sortOrder: 1,
  },
  {
    name: "Nhà ga T2 - Sảnh đến",
    description: "Cửa ra sảnh đến tầng 1 nhà ga quốc tế T2",
    sortOrder: 2,
  },
  {
    name: "Khu hàng hóa ALS / NCTS",
    description: "Cổng bảo vệ khu kho hàng hóa",
    sortOrder: 3,
  },
  {
    name: "Tòa nhà điều hành VAECO / VIAGS",
    description: "Sảnh lễ tân tòa nhà kỹ thuật",
    sortOrder: 4,
  },
] as const;

export const DEMO_MEAL_WINDOWS = [
  {
    mealType: MealType.LUNCH,
    startTime: DEFAULT_MEAL_WINDOWS.lunch.start,
    endTime: DEFAULT_MEAL_WINDOWS.lunch.end,
  },
  {
    mealType: MealType.DINNER,
    startTime: DEFAULT_MEAL_WINDOWS.dinner.start,
    endTime: DEFAULT_MEAL_WINDOWS.dinner.end,
  },
] as const;

export function parseSeedArgs(argv: string[]): { demo: boolean } {
  return {
    demo: argv.includes("--demo"),
  };
}

export function readAdminCredentials(env: SeedEnv): {
  username: string;
  password: string;
} {
  const username = normalizeUsername(env.ADMIN_USERNAME ?? "");
  const password = env.ADMIN_PASSWORD ?? "";

  const missing: string[] = [];
  if (!username) missing.push("ADMIN_USERNAME");
  if (!password) missing.push("ADMIN_PASSWORD");

  if (missing.length > 0) {
    throw new SeedConfigError(
      `Missing required environment variable(s): ${missing.join(", ")}`,
    );
  }

  return { username, password };
}

export async function seedDatabase(options: SeedOptions): Promise<SeedResult> {
  const env = options.env ?? process.env;
  const demo = options.demo ?? false;
  const log = options.log ?? ((msg: string) => console.log(msg));
  const { db } = options;

  const { username, password } = readAdminCredentials(env);
  const passwordHash = await hashPassword(password);

  await db.account.upsert({
    where: { username },
    update: {
      displayName: "Quản trị viên",
      passwordHash,
      role: Role.ADMIN,
      isLocked: false,
    },
    create: {
      username,
      displayName: "Quản trị viên",
      passwordHash,
      role: Role.ADMIN,
      isLocked: false,
    },
  });

  log(`Seeded ADMIN account: ${username}`);

  if (!demo) {
    return {
      adminUsername: username,
      demoSeeded: false,
      shopsCount: 0,
      deliveryPointsCount: 0,
      mealWindowsCount: 0,
    };
  }

  for (const shop of DEMO_SHOPS) {
    await db.shop.upsert({
      where: { slug: shop.slug },
      update: {
        name: shop.name,
        description: shop.description,
        address: shop.address,
        phone: shop.phone,
      },
      create: {
        slug: shop.slug,
        name: shop.name,
        description: shop.description,
        address: shop.address,
        phone: shop.phone,
      },
    });
  }

  for (const point of DEMO_DELIVERY_POINTS) {
    await db.deliveryPoint.upsert({
      where: { name: point.name },
      update: {
        description: point.description,
        sortOrder: point.sortOrder,
        isHidden: false,
      },
      create: {
        name: point.name,
        description: point.description,
        sortOrder: point.sortOrder,
        isHidden: false,
      },
    });
  }

  for (const window of DEMO_MEAL_WINDOWS) {
    await db.mealWindow.upsert({
      where: { mealType: window.mealType },
      update: {
        startTime: window.startTime,
        endTime: window.endTime,
      },
      create: {
        mealType: window.mealType,
        startTime: window.startTime,
        endTime: window.endTime,
      },
    });
  }

  log(
    `Seeded demo data: ${DEMO_SHOPS.length} shops, ${DEMO_DELIVERY_POINTS.length} delivery points, ${DEMO_MEAL_WINDOWS.length} meal windows`,
  );

  return {
    adminUsername: username,
    demoSeeded: true,
    shopsCount: DEMO_SHOPS.length,
    deliveryPointsCount: DEMO_DELIVERY_POINTS.length,
    mealWindowsCount: DEMO_MEAL_WINDOWS.length,
  };
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const { demo } = parseSeedArgs(argv);
  const prisma = new PrismaClient();
  try {
    await seedDatabase({ env: process.env, demo, db: prisma });
  } finally {
    await prisma.$disconnect();
  }
}

const isMain =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
