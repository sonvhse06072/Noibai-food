import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MealType, PrismaClient, Role, type SaleMode } from "@prisma/client";
import sharp from "sharp";
import { hashPassword } from "../src/lib/auth/password";
import { categoryKey, cleanCategoryName } from "../src/lib/admin/category-match";
import { normalizeUsername } from "../src/lib/auth/username";
import { getCurrentMeal, getVnDate, type MealWindows } from "../src/lib/time";
import { findOrCreatePriceTier } from "../src/lib/shared-price-tier";
import { UPLOAD_NAME_PATTERN } from "../src/lib/upload";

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

/** Extra tables the demo seed writes (dishes, set meals, today's meal). */
export interface DemoSeedDb extends SeedDb {
  dish: Pick<PrismaClient["dish"], "findFirst" | "create" | "update">;
  setMeal: Pick<PrismaClient["setMeal"], "findFirst" | "create" | "update">;
  setMealItem: Pick<PrismaClient["setMealItem"], "deleteMany" | "createMany">;
  shopMeal: Pick<PrismaClient["shopMeal"], "upsert">;
  shopPriceTier: Pick<
    PrismaClient["shopPriceTier"],
    "findFirst" | "create" | "update"
  >;
  priceTier: Pick<PrismaClient["priceTier"], "findFirst" | "create" | "update">;
  dishCategory: Pick<PrismaClient["dishCategory"], "upsert">;
  shopDishCategory: Pick<PrismaClient["shopDishCategory"], "upsert">;
  shopDishGroup: Pick<PrismaClient["shopDishGroup"], "findFirst" | "create" | "update">;
  shopTierLimit: Pick<PrismaClient["shopTierLimit"], "upsert">;
  shopTierGroupLimit: Pick<PrismaClient["shopTierGroupLimit"], "deleteMany" | "createMany">;
}

/** Tables wiped by `--demo --reset`, in an order that respects foreign keys. */
export const RESET_TABLES = [
  "notification",
  "order",
  "shopMeal",
  "setMeal",
  "dish",
  "shopPriceTier",
  "priceTier",
  "shopDishCategory",
  "dishCategory",
  "session",
  "account",
  "shop",
  "deliveryPoint",
  "mealWindow",
  "knownPhone",
  "loginAttempt",
] as const;

export type ResetTable = (typeof RESET_TABLES)[number];

export type ResetDb = {
  [K in ResetTable]: Pick<PrismaClient[K], "deleteMany">;
};

export interface SeedOptions {
  env?: SeedEnv;
  demo?: boolean;
  /** With `demo`: wipe every table first, then seed again. */
  reset?: boolean;
  db: SeedDb | (DemoSeedDb & ResetDb);
  /** Where demo images are written; defaults to `UPLOAD_DIR` or `./uploads`. */
  uploadDir?: string;
  now?: () => Date;
  log?: (message: string) => void;
  warn?: (message: string) => void;
}

export interface SeedResult {
  adminUsername: string;
  adminAction: "created" | "reset";
  otherAdmins: string[];
  demoSeeded: boolean;
  reset: boolean;
  shopsCount: number;
  sellerUsernames: string[];
  dishesCount: number;
  setMealsCount: number;
  deliveryPointsCount: number;
  mealWindowsCount: number;
  imagesCount: number;
  /** Meal opened for today in every demo shop, or null outside every window. */
  openedMeal: "lunch" | "dinner" | null;
}

/** Price tiers every demo shop offers; set meal prices must be one of them. */
export const DEMO_PRICE_TIERS = [35_000, 40_000, 45_000, 50_000] as const;

export interface DemoDish {
  name: string;
  description: string;
  /** Background colour of the generated sample image. */
  color: string;
  /** Đơn giá bán lẻ (bội số 1.000); bỏ trống = món chỉ nằm trong suất. */
  unitPriceVnd?: number;
  /** Tên nhóm món (một trong `DemoShop.groups`); bỏ trống = "Không tính". */
  group?: string;
}

/** Giới hạn chọn món của một mức giá: số món tối đa theo nhóm và tổng. */
export interface DemoTierLimit {
  priceVnd: number;
  groups: Readonly<Record<string, number>>;
  maxDishes?: number;
}

export interface DemoSetMeal {
  name: string;
  description: string;
  /** One of `DEMO_PRICE_TIERS`. */
  priceVnd: number;
  /** Background colour of the generated sample image. */
  color: string;
  dishNames: readonly string[];
}

export interface DemoShop {
  slug: string;
  name: string;
  description: string;
  address: string;
  phone: string;
  /** Dish categories shown on the home page. */
  categories: readonly string[];
  color: string;
  seller: { username: string; displayName: string };
  /** Kiểu bán: ITEM = món lẻ theo đơn giá, COMBO = suất. */
  saleMode: SaleMode;
  /** Nhóm món của quán, theo thứ tự hiện. */
  groups?: readonly string[];
  /** Giới hạn chọn món theo mức giá (chỉ cho quán có nhóm). */
  limits?: readonly DemoTierLimit[];
  dishes: readonly DemoDish[];
  setMeals: readonly DemoSetMeal[];
}

export const DEMO_SHOPS: readonly DemoShop[] = [
  {
    slug: "com-nha-noi-bai",
    name: "Cơm Nhà Nội Bài",
    description: "Cơm văn phòng, món mặn truyền thống giao nhanh khu vực sân bay.",
    address: "Khu dịch vụ Nội Bài, Sóc Sơn, Hà Nội",
    phone: "0901234561",
    categories: ["Cơm văn phòng", "Món mặn"],
    color: "#c2410c",
    seller: { username: "comnha", displayName: "Chủ quán Cơm Nhà" },
    saleMode: "COMBO",
    groups: ["Mặn", "Rau"],
    limits: [
      { priceVnd: 35_000, groups: { Mặn: 2, Rau: 1 } },
      { priceVnd: 40_000, groups: { Mặn: 3, Rau: 2 }, maxDishes: 4 },
      { priceVnd: 45_000, groups: { Mặn: 3, Rau: 2 }, maxDishes: 4 },
    ],
    dishes: [
      { name: "Cơm trắng", description: "Một bát cơm trắng.", color: "#f5f5f4" },
      { name: "Thịt kho trứng", description: "Thịt ba chỉ kho trứng vịt.", color: "#92400e", group: "Mặn" },
      { name: "Cá rô phi sốt cà chua", description: "Cá rô phi chiên sốt cà chua.", color: "#dc2626", group: "Mặn" },
      { name: "Gà rang gừng", description: "Gà ta rang gừng.", color: "#b45309", group: "Mặn" },
      { name: "Rau muống xào tỏi", description: "Rau muống xào tỏi giòn.", color: "#16a34a", group: "Rau" },
      { name: "Canh bí nấu tôm", description: "Canh bí xanh nấu tôm khô.", color: "#65a30d", group: "Rau" },
      { name: "Trà đá", description: "Một cốc trà đá.", color: "#78716c", unitPriceVnd: 5_000 },
    ],
    setMeals: [
      {
        name: "Suất thịt kho",
        description: "Cơm, thịt kho trứng, rau muống, canh bí.",
        priceVnd: 45_000,
        color: "#b45309",
        dishNames: ["Cơm trắng", "Thịt kho trứng", "Rau muống xào tỏi", "Canh bí nấu tôm"],
      },
      {
        name: "Suất cá sốt",
        description: "Cơm, cá rô phi sốt cà chua, rau muống.",
        priceVnd: 50_000,
        color: "#ea580c",
        dishNames: ["Cơm trắng", "Cá rô phi sốt cà chua", "Rau muống xào tỏi"],
      },
    ],
  },
  {
    slug: "bun-pho-san-bay",
    name: "Bún Phở Sân Bay",
    description: "Bún bò, phở bò, bún chả nóng hổi phục vụ trưa và tối.",
    address: "Đường Võ Văn Kiệt, Nội Bài, Sóc Sơn, Hà Nội",
    phone: "0901234562",
    categories: ["Bún phở", "Món nước"],
    color: "#b45309",
    seller: { username: "bunpho", displayName: "Chủ quán Bún Phở" },
    saleMode: "ITEM",
    dishes: [
      { name: "Phở bò tái", description: "Phở bò tái nước dùng xương.", color: "#ca8a04", unitPriceVnd: 50_000 },
      { name: "Bún chả Hà Nội", description: "Bún chả nướng than hoa.", color: "#a16207", unitPriceVnd: 45_000 },
      { name: "Bún bò Huế", description: "Bún bò Huế cay nhẹ.", color: "#b91c1c", unitPriceVnd: 45_000 },
      { name: "Quẩy", description: "Hai chiếc quẩy giòn.", color: "#eab308", unitPriceVnd: 5_000 },
      { name: "Trà đá", description: "Một cốc trà đá.", color: "#78716c", unitPriceVnd: 5_000 },
    ],
    setMeals: [],
  },
  {
    slug: "bep-xanh-healthy",
    name: "Bếp Xanh Healthy",
    description: "Cơm gạo lứt, salad, ức gà cho nhân viên hàng không.",
    address: "Cổng A Nhà ga T1, Nội Bài, Sóc Sơn, Hà Nội",
    phone: "0901234563",
    categories: ["Healthy", "Salad"],
    color: "#15803d",
    seller: { username: "bepxanh", displayName: "Chủ quán Bếp Xanh" },
    saleMode: "COMBO",
    dishes: [
      { name: "Cơm gạo lứt", description: "Một hộp cơm gạo lứt.", color: "#78350f" },
      { name: "Ức gà áp chảo", description: "Ức gà áp chảo sốt tiêu đen.", color: "#d97706" },
      { name: "Cá hồi nướng", description: "Cá hồi nướng chanh dây.", color: "#f97316" },
      { name: "Salad rau củ", description: "Salad xà lách, cà chua, dưa chuột.", color: "#22c55e" },
      { name: "Nước ép cam", description: "Nước ép cam nguyên chất.", color: "#fb923c" },
    ],
    setMeals: [
      {
        name: "Suất ức gà",
        description: "Cơm gạo lứt, ức gà áp chảo, salad rau củ.",
        priceVnd: 40_000,
        color: "#d97706",
        dishNames: ["Cơm gạo lứt", "Ức gà áp chảo", "Salad rau củ"],
      },
      {
        name: "Suất cá hồi",
        description: "Cơm gạo lứt, cá hồi nướng, nước ép cam.",
        priceVnd: 50_000,
        color: "#f97316",
        dishNames: ["Cơm gạo lứt", "Cá hồi nướng", "Nước ép cam"],
      },
    ],
  },
];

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
  {
    name: "Cảng vụ hàng không miền Bắc",
    description: "Sảnh tầng 1 tòa nhà Cảng vụ",
    sortOrder: 5,
  },
] as const;

/**
 * Demo windows cover the whole day so a shop can open a meal at any time:
 * lunch [00:00, 12:00), dinner [12:00, 23:59). Both are valid same-day
 * windows for the admin form; only the last minute of the day is uncovered.
 */
export const DEMO_MEAL_WINDOWS = [
  { mealType: MealType.LUNCH, startTime: "00:00", endTime: "12:00" },
  { mealType: MealType.DINNER, startTime: "12:00", endTime: "23:59" },
] as const;

/** Same minimum as admin-created seller accounts. */
export const DEMO_PASSWORD_MIN_LENGTH = 8;

export function parseSeedArgs(argv: string[]): { demo: boolean; reset: boolean } {
  return {
    demo: argv.includes("--demo"),
    reset: argv.includes("--reset"),
  };
}

/** Sample passwords from `.env.example`; never acceptable on a real deployment. */
export const SAMPLE_PASSWORDS: readonly string[] = [
  "change-me-admin-password",
  "change-me-demo-seller-password",
  "change-me-local-dev-only",
];

/** Minimum length of a seed password on a real deployment. */
export const REAL_PASSWORD_MIN_LENGTH = 12;

/**
 * The seed counts as a real run when NODE_ENV=production, TRUSTED_PROXY_HOPS >= 1
 * or APP_BASE_URL points anywhere other than localhost / 127.0.0.1.
 */
export function isRealDeployment(env: SeedEnv): boolean {
  if (env.NODE_ENV === "production") return true;
  const hops = Number.parseInt((env.TRUSTED_PROXY_HOPS ?? "").trim(), 10);
  if (Number.isFinite(hops) && hops >= 1) return true;
  const base = (env.APP_BASE_URL ?? "").trim();
  if (base) {
    try {
      const host = new URL(base).hostname;
      if (!["localhost", "127.0.0.1", "[::1]", "::1"].includes(host)) return true;
    } catch {
      return true;
    }
  }
  return false;
}

/** Real run: throw on a sample or short password. Otherwise only warn. */
export function checkSeedPassword(
  name: string,
  password: string,
  env: SeedEnv,
  warn: (message: string) => void = () => {},
): void {
  const sample = SAMPLE_PASSWORDS.includes(password);
  const short = password.length < REAL_PASSWORD_MIN_LENGTH;
  if (!sample && !short) return;
  const problem = sample
    ? `${name} đang dùng mật khẩu mẫu trong .env.example`
    : `${name} ngắn hơn ${REAL_PASSWORD_MIN_LENGTH} ký tự`;
  if (isRealDeployment(env)) {
    throw new SeedConfigError(
      `${problem}. Môi trường chạy thật (NODE_ENV=production, TRUSTED_PROXY_HOPS ≥ 1 hoặc APP_BASE_URL không phải localhost) bắt buộc đặt mật khẩu riêng, dài ít nhất ${REAL_PASSWORD_MIN_LENGTH} ký tự.`,
    );
  }
  warn(`Cảnh báo: ${problem}. Chỉ chấp nhận khi chạy thử trên máy cục bộ.`);
}

export function readAdminCredentials(
  env: SeedEnv,
  warn?: (message: string) => void,
): {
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

  checkSeedPassword("ADMIN_PASSWORD", password, env, warn);
  return { username, password };
}

/** Password of every demo seller account, from `DEMO_SELLER_PASSWORD`. */
export function readDemoSellerPassword(
  env: SeedEnv,
  warn?: (message: string) => void,
): string {
  const password = env.DEMO_SELLER_PASSWORD ?? "";
  if (!password) {
    throw new SeedConfigError(
      "Thiếu biến môi trường bắt buộc cho --demo: DEMO_SELLER_PASSWORD.",
    );
  }
  if (password.length < DEMO_PASSWORD_MIN_LENGTH) {
    throw new SeedConfigError(
      `DEMO_SELLER_PASSWORD phải có ít nhất ${DEMO_PASSWORD_MIN_LENGTH} ký tự.`,
    );
  }
  checkSeedPassword("DEMO_SELLER_PASSWORD", password, env, warn);
  return password;
}

/** Small solid-colour PNG used as a sample dish image. */
export async function renderDemoImage(color: string): Promise<Buffer> {
  return sharp({
    create: { width: 320, height: 240, channels: 3, background: color },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * Stored name for a demo image: the upload naming rule (32 hex characters and
 * a known extension) derived from the content, so a re-run reuses the file.
 */
export function demoImageName(data: Buffer): string {
  return `${createHash("sha256").update(data).digest("hex").slice(0, 32)}.png`;
}

async function writeDemoImage(dir: string, color: string): Promise<string> {
  const data = await renderDemoImage(color);
  const name = demoImageName(data);
  try {
    await writeFile(path.join(dir, name), data, { flag: "wx" });
  } catch (error) {
    // Same name means same bytes: the file from a previous run is kept.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  return name;
}

function isDemoDb(db: SeedOptions["db"]): db is DemoSeedDb & ResetDb {
  return "dish" in db && "setMeal" in db && "shopMeal" in db;
}

/**
 * Deletes previously uploaded images: only regular files whose names follow the
 * upload naming rule. Symlinks, directories and any other file are left alone.
 * Returns the number of files removed; a missing directory counts as empty.
 */
export async function removeUploadedImages(dir: string): Promise<number> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  let removed = 0;
  for (const name of names) {
    if (!UPLOAD_NAME_PATTERN.test(name)) continue;
    const filePath = path.join(dir, name);
    // lstat does not follow symlinks, so a link is never a regular file here.
    const stats = await lstat(filePath);
    if (!stats.isFile()) continue;
    await unlink(filePath);
    removed += 1;
  }
  return removed;
}

async function resetAll(db: ResetDb): Promise<void> {
  for (const table of RESET_TABLES) {
    // Each delegate's deleteMany has its own args type; `{}` matches all rows.
    await (db[table].deleteMany as (args: object) => Promise<unknown>)({});
  }
}

async function upsertSeller(
  db: SeedDb,
  shopId: string,
  seller: DemoShop["seller"],
  password: string,
): Promise<void> {
  const username = normalizeUsername(seller.username);
  const existing = await db.account.findUnique({ where: { username } });
  if (existing && existing.role !== Role.SELLER) {
    throw new SeedConfigError(
      `Tài khoản "${username}" đã tồn tại với vai trò ${existing.role}, không dùng làm tài khoản quán mẫu được.`,
    );
  }
  const passwordHash = await hashPassword(password);
  if (existing) {
    await db.account.update({
      where: { id: existing.id },
      data: {
        displayName: seller.displayName,
        passwordHash,
        shopId,
        isLocked: false,
      },
    });
    await db.session.deleteMany({ where: { accountId: existing.id } });
  } else {
    await db.account.create({
      data: {
        username,
        displayName: seller.displayName,
        passwordHash,
        role: Role.SELLER,
        shopId,
        isLocked: false,
      },
    });
  }
}

async function upsertDish(
  db: DemoSeedDb,
  shopId: string,
  dish: DemoDish,
  sortOrder: number,
  imageUrl: string,
  groupId: string | null,
): Promise<string> {
  const data = {
    description: dish.description,
    priceVnd: null,
    unitPriceVnd: dish.unitPriceVnd ?? null,
    groupId,
    imageUrl,
    isAvailable: true,
    isHidden: false,
    sortOrder,
  };
  const existing = await db.dish.findFirst({
    where: { shopId, name: dish.name },
    select: { id: true },
  });
  if (existing) {
    await db.dish.update({ where: { id: existing.id }, data });
    return existing.id;
  }
  const created = await db.dish.create({
    data: { ...data, shopId, name: dish.name },
  });
  return created.id;
}

async function upsertSetMeal(
  db: DemoSeedDb,
  shopId: string,
  setMeal: DemoSetMeal,
  sortOrder: number,
  dishIds: Map<string, string>,
  imageUrl: string,
): Promise<void> {
  if (!(DEMO_PRICE_TIERS as readonly number[]).includes(setMeal.priceVnd)) {
    throw new Error(
      `Suất mẫu "${setMeal.name}" có giá ${setMeal.priceVnd} không thuộc mức giá của quán.`,
    );
  }
  const data = {
    description: setMeal.description,
    imageUrl,
    priceVnd: setMeal.priceVnd,
    isAvailable: true,
    isHidden: false,
    sortOrder,
  };
  const existing = await db.setMeal.findFirst({
    where: { shopId, name: setMeal.name },
    select: { id: true },
  });
  let setMealId: string;
  if (existing) {
    await db.setMeal.update({ where: { id: existing.id }, data });
    setMealId = existing.id;
  } else {
    const created = await db.setMeal.create({
      data: { ...data, shopId, name: setMeal.name },
    });
    setMealId = created.id;
  }
  await db.setMealItem.deleteMany({ where: { setMealId } });
  await db.setMealItem.createMany({
    data: setMeal.dishNames.map((name) => {
      const dishId = dishIds.get(name);
      if (!dishId) {
        throw new Error(`Suất mẫu "${setMeal.name}" dùng món không có: ${name}`);
      }
      return { setMealId, dishId, quantity: 1 };
    }),
  });
}

/**
 * Ticks `DEMO_PRICE_TIERS` for the shop: each price is a shared PriceTier
 * (found or created), and the shop's tick points to it.
 */
async function upsertPriceTiers(db: DemoSeedDb, shopId: string): Promise<void> {
  for (const [index, priceVnd] of DEMO_PRICE_TIERS.entries()) {
    const shared = await findOrCreatePriceTier(db, priceVnd, index + 1);
    const existing = await db.shopPriceTier.findFirst({
      where: { shopId, priceTierId: shared.id, deletedAt: null },
      select: { id: true },
    });
    if (existing) {
      await db.shopPriceTier.update({
        where: { id: existing.id },
        data: { priceVnd: shared.priceVnd, sortOrder: shared.sortOrder },
      });
    } else {
      await db.shopPriceTier.create({
        data: { shopId, priceTierId: shared.id, priceVnd, sortOrder: shared.sortOrder },
      });
    }
  }
}

/** Tạo/cập nhật nhóm món của quán; trả về id theo tên nhóm. */
async function upsertDishGroups(
  db: DemoSeedDb,
  shopId: string,
  names: readonly string[],
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const [index, raw] of names.entries()) {
    const name = cleanCategoryName(raw);
    const nameKey = categoryKey(name);
    const existing = await db.shopDishGroup.findFirst({
      where: { shopId, nameKey },
      select: { id: true },
    });
    if (existing) {
      await db.shopDishGroup.update({
        where: { id: existing.id },
        data: { name, sortOrder: index },
      });
      ids.set(raw, existing.id);
    } else {
      const created = await db.shopDishGroup.create({
        data: { shopId, name, nameKey, sortOrder: index },
        select: { id: true },
      });
      ids.set(raw, created.id);
    }
  }
  return ids;
}

/** Giới hạn chọn món theo mức giá; mức giá phải nằm trong `DEMO_PRICE_TIERS`. */
async function upsertTierLimits(
  db: DemoSeedDb,
  shopId: string,
  limits: readonly DemoTierLimit[],
  groupIds: Map<string, string>,
): Promise<void> {
  for (const limit of limits) {
    if (!(DEMO_PRICE_TIERS as readonly number[]).includes(limit.priceVnd)) {
      throw new Error(`Giới hạn món có mức giá ${limit.priceVnd} không thuộc mức giá của quán.`);
    }
    const shared = await findOrCreatePriceTier(db, limit.priceVnd);
    const maxDishes = limit.maxDishes ?? null;
    const row = await db.shopTierLimit.upsert({
      where: { shopId_priceTierId: { shopId, priceTierId: shared.id } },
      update: { maxDishes },
      create: { shopId, priceTierId: shared.id, maxDishes },
      select: { id: true },
    });
    await db.shopTierGroupLimit.deleteMany({ where: { limitId: row.id } });
    await db.shopTierGroupLimit.createMany({
      data: Object.entries(limit.groups).map(([name, maxCount]) => {
        const groupId = groupIds.get(name);
        if (!groupId) throw new Error(`Giới hạn món dùng nhóm không có: ${name}`);
        return { limitId: row.id, groupId, maxCount };
      }),
    });
  }
}

async function upsertShopCategories(
  db: DemoSeedDb,
  shopId: string,
  names: readonly string[],
): Promise<void> {
  for (const raw of names) {
    const name = cleanCategoryName(raw);
    const nameKey = categoryKey(name);
    const category = await db.dishCategory.upsert({
      where: { nameKey },
      update: {},
      create: { name, nameKey },
      select: { id: true },
    });
    await db.shopDishCategory.upsert({
      where: { shopId_categoryId: { shopId, categoryId: category.id } },
      update: {},
      create: { shopId, categoryId: category.id },
    });
  }
}

function demoWindows(): MealWindows {
  const [lunch, dinner] = DEMO_MEAL_WINDOWS;
  return {
    lunch: { start: lunch.startTime, end: lunch.endTime },
    dinner: { start: dinner.startTime, end: dinner.endTime },
  };
}

export async function seedDatabase(options: SeedOptions): Promise<SeedResult> {
  const env = options.env ?? process.env;
  const demo = options.demo ?? false;
  const reset = options.reset ?? false;
  const log = options.log ?? ((msg: string) => console.log(msg));
  const warn = options.warn ?? ((msg: string) => console.warn(msg));
  const now = options.now ?? (() => new Date());
  const { db } = options;

  if (reset && !demo) {
    throw new SeedConfigError("--reset chỉ dùng cùng --demo.");
  }

  const { username, password } = readAdminCredentials(env, warn);
  const sellerPassword = demo ? readDemoSellerPassword(env, warn) : "";
  if (demo && !isDemoDb(db)) {
    throw new Error("seedDatabase: --demo cần client có đủ bảng món, suất và bữa.");
  }

  const uploadDir = path.resolve(
    options.uploadDir ?? (env.UPLOAD_DIR?.trim() || "./uploads"),
  );

  if (reset && isDemoDb(db)) {
    await resetAll(db);
    const removed = await removeUploadedImages(uploadDir);
    warn(
      `Đã xóa toàn bộ dữ liệu và ${removed} ảnh đã tải lên (--reset) trước khi seed lại.`,
    );
  }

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

  if (!demo || !isDemoDb(db)) {
    return {
      adminUsername: username,
      adminAction,
      otherAdmins,
      demoSeeded: false,
      reset: false,
      shopsCount: 0,
      sellerUsernames: [],
      dishesCount: 0,
      setMealsCount: 0,
      deliveryPointsCount: 0,
      mealWindowsCount: 0,
      imagesCount: 0,
      openedMeal: null,
    };
  }

  await mkdir(uploadDir, { recursive: true });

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

  const current = now();
  const windows = demoWindows();
  const openedMeal = getCurrentMeal(current, windows);
  const vnDate = getVnDate(current);
  const images = new Set<string>();
  const sellerUsernames: string[] = [];
  let dishesCount = 0;
  let setMealsCount = 0;

  for (const shop of DEMO_SHOPS) {
    const shopImage = await writeDemoImage(uploadDir, shop.color);
    images.add(shopImage);
    const fields = {
      name: shop.name,
      description: shop.description,
      address: shop.address,
      phone: shop.phone,
      imageUrl: `/uploads/${shopImage}`,
      isLocked: false,
      saleMode: shop.saleMode,
    };
    const row = await db.shop.upsert({
      where: { slug: shop.slug },
      update: fields,
      create: { ...fields, slug: shop.slug },
    });

    await upsertSeller(db, row.id, shop.seller, sellerPassword);
    sellerUsernames.push(normalizeUsername(shop.seller.username));

    const groupIds = await upsertDishGroups(db, row.id, shop.groups ?? []);
    const dishIds = new Map<string, string>();
    for (const [index, dish] of shop.dishes.entries()) {
      const image = await writeDemoImage(uploadDir, dish.color);
      images.add(image);
      dishIds.set(
        dish.name,
        await upsertDish(
          db,
          row.id,
          dish,
          index + 1,
          `/uploads/${image}`,
          dish.group ? (groupIds.get(dish.group) ?? null) : null,
        ),
      );
      dishesCount += 1;
    }

    await upsertPriceTiers(db, row.id);
    await upsertTierLimits(db, row.id, shop.limits ?? [], groupIds);
    await upsertShopCategories(db, row.id, shop.categories);

    for (const [index, setMeal] of shop.setMeals.entries()) {
      const image = await writeDemoImage(uploadDir, setMeal.color);
      images.add(image);
      await upsertSetMeal(
        db,
        row.id,
        setMeal,
        index + 1,
        dishIds,
        `/uploads/${image}`,
      );
      setMealsCount += 1;
    }

    if (openedMeal) {
      const mealType = openedMeal === "lunch" ? MealType.LUNCH : MealType.DINNER;
      const serviceDate = new Date(`${vnDate}T00:00:00.000Z`);
      const closeAt = new Date(`${vnDate}T${windows[openedMeal].end}:00+07:00`);
      await db.shopMeal.upsert({
        where: {
          shopId_serviceDate_mealType: { shopId: row.id, serviceDate, mealType },
        },
        create: {
          shopId: row.id,
          serviceDate,
          mealType,
          openAt: current,
          closeAt,
          isOpen: true,
        },
        update: { isOpen: true, openAt: current, closeAt },
      });
    }
  }

  log(
    `Đã khởi tạo dữ liệu mẫu: ${DEMO_SHOPS.length} quán (tài khoản: ${sellerUsernames.join(", ")}), ${dishesCount} món, ${setMealsCount} suất, ${DEMO_DELIVERY_POINTS.length} điểm giao, ${DEMO_MEAL_WINDOWS.length} khung giờ, ${images.size} ảnh mẫu.`,
  );
  log(
    openedMeal
      ? `Đã mở bữa ${openedMeal === "lunch" ? "trưa" : "tối"} hôm nay cho cả ${DEMO_SHOPS.length} quán.`
      : "Hiện ngoài mọi khung giờ, chưa mở bữa nào.",
  );

  return {
    adminUsername: username,
    adminAction,
    otherAdmins,
    demoSeeded: true,
    reset,
    shopsCount: DEMO_SHOPS.length,
    sellerUsernames,
    dishesCount,
    setMealsCount,
    deliveryPointsCount: DEMO_DELIVERY_POINTS.length,
    mealWindowsCount: DEMO_MEAL_WINDOWS.length,
    imagesCount: images.size,
    openedMeal,
  };
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const { demo, reset } = parseSeedArgs(argv);
  const prisma = new PrismaClient();
  try {
    await seedDatabase({ env: process.env, demo, reset, db: prisma });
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
