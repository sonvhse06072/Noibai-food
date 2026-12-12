import path from "node:path";
import { fileURLToPath } from "node:url";
import { MealType, PrismaClient, Role } from "@prisma/client";
import { hashPassword } from "../src/lib/auth/password";
import { normalizeUsername } from "../src/lib/auth/username";
import { DEFAULT_MEAL_WINDOWS } from "../src/lib/time";

export type SeedEnv = Record<string, string | undefined>;

export class SeedConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SeedConfigError";
  }
}

export interface SeedDb {
  account: Pick<
    PrismaClient["account"],
    "findUnique" | "findMany" | "create" | "update"
  >;
  session: Pick<PrismaClient["session"], "deleteMany">;
  shop: Pick<PrismaClient["shop"], "upsert">;
  deliveryPoint: Pick<PrismaClient["deliveryPoint"], "upsert">;
  mealWindow: Pick<PrismaClient["mealWindow"], "upsert">;
}

export interface SeedOptions {
  env?: SeedEnv;
  demo?: boolean;
  db: SeedDb;
  log?: (message: string) => void;
  warn?: (message: string) => void;
}

export interface SeedResult {
  adminUsername: string;
  adminAction: "created" | "reset";
  otherAdmins: string[];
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
    phone: null,
  },
  {
    slug: "bun-pho-san-bay",
    name: "Bún Phở Sân Bay",
    description: "Bún bò, phở bò, bún chả nóng hổi phục vụ trưa và tối.",
    address: "Đường Võ Văn Kiệt, Nội Bài, Sóc Sơn, Hà Nội",
    phone: null,
  },
  {
    slug: "bep-xanh-healthy",
    name: "Bếp Xanh Healthy",
    description: "Cơm gạo lứt, salad, ức gà cho nhân viên hàng không.",
    address: "Cổng A Nhà ga T1, Nội Bài, Sóc Sơn, Hà Nội",
    phone: null,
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
      `Thiếu biến môi trường bắt buộc: ${missing.join(", ")}.`,
    );
  }

  return { username, password };
}

export async function seedDatabase(options: SeedOptions): Promise<SeedResult> {
  const env = options.env ?? process.env;
  const demo = options.demo ?? false;
  const log = options.log ?? ((msg: string) => console.log(msg));
  const warn = options.warn ?? ((msg: string) => console.warn(msg));
  const { db } = options;

  const { username, password } = readAdminCredentials(env);

  const existing = await db.account.findUnique({ where: { username } });
  if (existing && existing.role !== Role.ADMIN) {
    throw new SeedConfigError(
      `Tài khoản "${username}" đã tồn tại với vai trò ${existing.role}, không thể ghi đè thành ADMIN.`,
    );
  }

  const allAdmins = await db.account.findMany({
    where: { role: Role.ADMIN },
    select: { username: true },
  });
  const otherAdmins = allAdmins
    .map((a) => a.username)
    .filter((u) => u !== username);

  if (otherAdmins.length > 0) {
    warn(
      `Cảnh báo: Đã tồn tại tài khoản ADMIN khác trong hệ thống: ${otherAdmins.join(", ")}.`,
    );
  }

  const passwordHash = await hashPassword(password);
  let adminAction: "created" | "reset";

  if (existing) {
    await db.account.update({
      where: { id: existing.id },
      data: {
        displayName: "Quản trị viên",
        passwordHash,
        isLocked: false,
      },
    });
    await db.session.deleteMany({ where: { accountId: existing.id } });
    adminAction = "reset";
    log(
      `Đã đặt lại mật khẩu cho tài khoản ADMIN: ${username} (và đã xóa các phiên đăng nhập cũ).`,
    );
  } else {
    await db.account.create({
      data: {
        username,
        displayName: "Quản trị viên",
        passwordHash,
        role: Role.ADMIN,
        isLocked: false,
      },
    });
    adminAction = "created";
    log(`Đã tạo tài khoản ADMIN mới: ${username}.`);
  }

  if (!demo) {
    return {
      adminUsername: username,
      adminAction,
      otherAdmins,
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
    `Đã khởi tạo dữ liệu mẫu: ${DEMO_SHOPS.length} quán, ${DEMO_DELIVERY_POINTS.length} điểm giao, ${DEMO_MEAL_WINDOWS.length} khung giờ.`,
  );

  return {
    adminUsername: username,
    adminAction,
    otherAdmins,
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
