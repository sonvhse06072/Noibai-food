import { MealType as DbMealType, OrderStatus, Prisma, type SaleMode, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getMealWindows } from "@/lib/admin/meal-windows";
import { getCurrentMeal, getVnDate, type MealType } from "@/lib/time";

/**
 * Dữ liệu cho trang khách (không cần đăng nhập). Quán bị khóa (`isLocked`)
 * được xử lý như không tồn tại.
 */

export type KhachShopDb = Pick<PrismaClient, "shop" | "mealWindow" | "shopMeal" | "$queryRaw">;

export interface KhachDeps {
  db?: KhachShopDb;
  now?: () => Date;
}

export interface KhachShopSummary {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  address: string | null;
  phone: string | null;
  /** Kiểu bán: ITEM (món lẻ) hoặc COMBO (suất/combo). */
  saleMode: SaleMode;
  /** Tên các loại món của quán. */
  categories: string[];
  /** Tổng số phần (quantity) đã bán trong 7 ngày VN gần nhất, không tính đơn hủy. */
  soldLast7Days: number;
  /** Quán đang mở nhận đơn bữa hiện tại. */
  isAcceptingOrders: boolean;
}

/** Số ngày lịch (giờ VN) tính số suất bán, gồm cả hôm nay. */
export const SOLD_WINDOW_DAYS = 7;

const DB_MEAL: Record<MealType, DbMealType> = {
  lunch: DbMealType.LUNCH,
  dinner: DbMealType.DINNER,
};

function resolve(deps?: KhachDeps) {
  return { db: deps?.db ?? prisma, now: deps?.now ?? (() => new Date()) };
}

/** 00:00 giờ VN (UTC+7, không có giờ mùa hè) của ngày VN cách hôm nay `daysAgo` ngày. */
export function vnDayStart(now: Date, daysAgo = 0): Date {
  const midnight = new Date(`${getVnDate(now)}T00:00:00.000+07:00`);
  return new Date(midnight.getTime() - daysAgo * 24 * 60 * 60 * 1000);
}

/** Mốc bắt đầu tính "7 ngày gần nhất": 00:00 giờ VN của ngày (hôm nay − 6). */
export function soldWindowStart(now: Date): Date {
  return vnDayStart(now, SOLD_WINDOW_DAYS - 1);
}

/** Postgres DATE của ngày VN chứa `now`. */
function vnServiceDate(now: Date): Date {
  return new Date(`${getVnDate(now)}T00:00:00.000Z`);
}

/** Định dạng UTC không múi giờ (`YYYY-MM-DD HH:mm:ss.sss`) khớp cột `TIMESTAMP(3)` của Prisma. */
function toUtcTimestampString(date: Date): string {
  return date.toISOString().replace("T", " ").replace("Z", "");
}

type SoldCountRow = {
  shopId: string;
  sold: bigint | number;
};

/** Số suất bán 7 ngày gần nhất theo quán (đơn CANCELLED không tính). */
export async function countSoldLast7Days(
  shopIds: string[],
  deps?: KhachDeps,
): Promise<Map<string, number>> {
  const { db, now } = resolve(deps);
  const result = new Map<string, number>(shopIds.map((id) => [id, 0]));
  const uniqueIds = [...result.keys()];
  if (uniqueIds.length === 0) return result;
  // Prisma lưu cột `TIMESTAMP(3)` (không múi giờ) theo UTC; ép kiểu chuỗi UTC
  // sang `timestamp(3)` để không phụ thuộc `TimeZone` của phiên Postgres và vẫn dùng chỉ mục.
  const sinceUtc = toUtcTimestampString(soldWindowStart(now()));
  const rows = await db.$queryRaw<SoldCountRow[]>(Prisma.sql`
    SELECT o."shopId" AS "shopId", COALESCE(SUM(oi."quantity"), 0) AS "sold"
    FROM "Order" o
    INNER JOIN "OrderItem" oi ON oi."orderId" = o."id"
    WHERE o."shopId" IN (${Prisma.join(uniqueIds)})
      AND o."status" <> CAST(${OrderStatus.CANCELLED} AS "OrderStatus")
      AND o."createdAt" >= CAST(${sinceUtc} AS timestamp(3))
    GROUP BY o."shopId"
  `);
  for (const row of rows) {
    result.set(row.shopId, Number(row.sold));
  }
  return result;
}

/** Id các quán (trong `shopIds`) đang mở nhận đơn cho bữa hiện tại. */
export async function findAcceptingShopIds(
  shopIds: string[],
  deps?: KhachDeps,
): Promise<Set<string>> {
  const { db, now } = resolve(deps);
  if (shopIds.length === 0) return new Set();
  const current = now();
  const meal = getCurrentMeal(current, await getMealWindows({ db }));
  if (!meal) return new Set();
  const rows = await db.shopMeal.findMany({
    where: {
      shopId: { in: shopIds },
      serviceDate: vnServiceDate(current),
      mealType: DB_MEAL[meal],
      isOpen: true,
      closeAt: { gt: current },
    },
    select: { shopId: true },
  });
  return new Set(rows.map((r) => r.shopId));
}

/** Danh sách quán cho khách: bỏ quán khóa, kèm số suất 7 ngày và trạng thái nhận đơn. */
export async function listKhachShops(deps?: KhachDeps): Promise<KhachShopSummary[]> {
  const { db } = resolve(deps);
  const shops = await db.shop.findMany({
    where: { isLocked: false },
    select: { id: true, name: true, description: true, imageUrl: true,
      address: true,
      phone: true,
      saleMode: true,
      dishCategories: {
        select: { category: { select: { name: true } } },
        orderBy: { category: { name: "asc" } },
      },
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  const ids = shops.map((s) => s.id);
  const [sold, accepting] = await Promise.all([
    countSoldLast7Days(ids, deps),
    findAcceptingShopIds(ids, deps),
  ]);
  return shops.map(({ dishCategories, ...s }) => ({
    ...s,
    categories: (dishCategories ?? []).map((c) => c.category.name),
    soldLast7Days: sold.get(s.id) ?? 0,
    isAcceptingOrders: accepting.has(s.id),
  }));
}
