import {
  MealType as DbMealType,
  OrderStatus,
  type PrismaClient,
} from "@prisma/client";
import { prisma } from "@/lib/db";
import { getMealWindows, type MealWindowDeps } from "@/lib/admin/meal-windows";
import { AuthError, requireSeller, type GuardDeps } from "@/lib/auth/guards";
import type { SessionDb } from "@/lib/auth/session";
import { vnServiceDate } from "@/lib/quan/shop-meal";
import {
  getCurrentMeal,
  getVnDateTimeParts,
  parseTimeToMinutes,
  type MealType,
  type MealWindows,
} from "@/lib/time";

/**
 * Đơn hôm nay (giờ VN) của quán đang đăng nhập, theo bữa trưa/tối.
 * shopId luôn lấy từ session ở tầng gọi, không nhận từ client.
 */

const DB_MEAL: Record<MealType, DbMealType> = {
  lunch: DbMealType.LUNCH,
  dinner: DbMealType.DINNER,
};

/** Trạng thái đã xong việc: xếp xuống cuối danh sách. */
export const DONE_STATUSES: readonly OrderStatus[] = [
  OrderStatus.SHIPPED,
  OrderStatus.CANCELLED,
];

export interface SellerOrderItem {
  id: string;
  ordererName: string;
  itemName: string;
  quantity: number;
  /** Giá đã chụp lúc đặt (đơn cũ giữ đúng giá cũ). */
  unitPriceVnd: number;
  /** Dòng món lẻ (hiển thị theo đơn giá). */
  retail: boolean;
  note: string | null;
}

export interface SellerOrder {
  id: string;
  code: string;
  status: OrderStatus;
  phone: string;
  deliveryPointName: string;
  deliveryChanged: boolean;
  totalVnd: number;
  /** Lần cuối khách sửa/hủy (null nếu chưa). */
  editedAt: Date | null;
  /** Tóm tắt tiếng Việt lần sửa/hủy cuối. */
  changeSummary: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** Có thông báo chưa xem cho đơn này. */
  unseen: boolean;
  /**
   * Id các thông báo chưa xem đã nạp vào trang. Đánh dấu đã xem chỉ áp cho
   * đúng các id này: thông báo gộp/sửa đơn đến sau vẫn giữ chấm "mới".
   */
  unseenNotificationIds: string[];
  portions: number;
  items: SellerOrderItem[];
}

export type SellerOrdersDb = Pick<PrismaClient, "order" | "notification">;

export interface SellerOrdersDeps {
  db?: SellerOrdersDb;
  now?: () => Date;
}

function resolve(deps?: SellerOrdersDeps) {
  return {
    db: deps?.db ?? prisma,
    now: deps?.now ?? (() => new Date()),
  };
}

export function isMealParam(value: unknown): value is MealType {
  return value === "lunch" || value === "dinner";
}

/**
 * Bữa mặc định khi quán chưa chọn: bữa có khung giờ chứa `now`; ngoài mọi khung
 * thì từ giờ bắt đầu bữa tối trở đi là tối, còn lại là trưa.
 */
export function defaultMeal(now: Date, windows: MealWindows): MealType {
  const current = getCurrentMeal(now, windows);
  if (current) return current;
  const { hour, minute } = getVnDateTimeParts(now);
  return hour * 60 + minute >= parseTimeToMinutes(windows.dinner.start)
    ? "dinner"
    : "lunch";
}

export async function resolveSellerMeal(
  requested: unknown,
  deps?: MealWindowDeps & { now?: () => Date },
): Promise<MealType> {
  if (isMealParam(requested)) return requested;
  const now = deps?.now?.() ?? new Date();
  const windows = await getMealWindows({ db: deps?.db });
  return defaultMeal(now, windows);
}

/** Đơn đang xử lý trước (cũ nhất lên đầu), rồi Ship, Đã hủy nằm cuối cùng. */
export function sortSellerOrders<T extends { status: OrderStatus; createdAt: Date; id: string }>(
  orders: readonly T[],
): T[] {
  const rank = (s: OrderStatus) =>
    s === OrderStatus.CANCELLED ? 2 : DONE_STATUSES.includes(s) ? 1 : 0;
  return [...orders].sort(
    (a, b) =>
      rank(a.status) - rank(b.status) ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

export async function listSellerOrders(
  shopId: string,
  meal: MealType,
  deps?: SellerOrdersDeps,
): Promise<SellerOrder[]> {
  if (!shopId) return [];
  const { db, now } = resolve(deps);
  const rows = await db.order.findMany({
    where: {
      shopId,
      shopMeal: {
        shopId,
        serviceDate: vnServiceDate(now()),
        mealType: DB_MEAL[meal],
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      code: true,
      status: true,
      phoneNormalized: true,
      deliveryChanged: true,
      totalVnd: true,
      editedAt: true,
      lastChangeSummary: true,
      createdAt: true,
      updatedAt: true,
      deliveryPoint: { select: { name: true } },
      items: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          kind: true,
          ordererName: true,
          itemName: true,
          quantity: true,
          unitPriceVnd: true,
          note: true,
        },
      },
      notifications: {
        where: { shopId, isRead: false },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true },
        take: MAX_SEEN_NOTIFICATION_IDS,
      },
    },
  });

  return sortSellerOrders(
    rows.map((r) => ({
      id: r.id,
      code: r.code,
      status: r.status,
      phone: r.phoneNormalized,
      deliveryPointName: r.deliveryPoint.name,
      deliveryChanged: r.deliveryChanged,
      totalVnd: r.totalVnd,
      editedAt: r.editedAt ?? null,
      changeSummary: r.lastChangeSummary ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      unseen: r.notifications.length > 0,
      unseenNotificationIds: r.notifications.map((n) => n.id),
      portions: r.items.reduce((sum, i) => sum + i.quantity, 0),
      items: r.items.map((i) => ({
        id: i.id,
        ordererName: i.ordererName,
        itemName: i.itemName,
        quantity: i.quantity,
        unitPriceVnd: i.unitPriceVnd,
        retail: i.kind === "RETAIL",
        note: i.note,
      })),
    })),
  );
}

/** Số đơn hôm nay (mọi bữa) của quán còn thông báo chưa xem. */
export async function countUnseenOrders(
  shopId: string,
  deps?: SellerOrdersDeps,
): Promise<number> {
  if (!shopId) return 0;
  const { db, now } = resolve(deps);
  return db.order.count({
    where: {
      shopId,
      shopMeal: { serviceDate: vnServiceDate(now()) },
      notifications: { some: { shopId, isRead: false } },
    },
  });
}

/** Số id thông báo tối đa nạp/nhận cho một đơn trong một lần đánh dấu. */
export const MAX_SEEN_NOTIFICATION_IDS = 50;

/** Lọc danh sách id thông báo client gửi lên; sai kiểu thì trả null. */
export function parseSeenNotificationIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_SEEN_NOTIFICATION_IDS) return null;
  const ids = new Set<string>();
  for (const id of value) {
    if (typeof id !== "string" || !id || id.length > 64) return null;
    ids.add(id);
  }
  return [...ids];
}

/**
 * Đánh dấu đã xem các thông báo `seenIds` (những cái quán đã thấy trên trang)
 * của một đơn thuộc quán này. Thông báo tạo sau lúc tải trang không nằm trong
 * `seenIds` nên vẫn còn chấm "mới".
 */
export async function markOrderSeen(
  shopId: string,
  orderId: string,
  seenIds: readonly string[],
  deps?: SellerOrdersDeps,
): Promise<number> {
  if (!shopId || typeof orderId !== "string" || !orderId || orderId.length > 64) {
    return 0;
  }
  const ids = parseSeenNotificationIds(seenIds);
  if (!ids || ids.length === 0) return 0;
  const { db, now } = resolve(deps);
  const { count } = await db.notification.updateMany({
    where: { id: { in: ids }, shopId, orderId, isRead: false, order: { shopId } },
    data: { isRead: true, readAt: now() },
  });
  return count;
}

export type MarkSeenActionDeps = Omit<GuardDeps, "db" | "now"> & {
  db?: SellerOrdersDb & SessionDb;
  now?: () => Date;
};

/** Thân server action đánh dấu đã xem; shop lấy từ session SELLER. */
export async function runMarkOrderSeenAction(
  orderId: unknown,
  seenIds: unknown,
  deps?: MarkSeenActionDeps,
): Promise<{ ok: boolean }> {
  let shopId: string;
  try {
    const session = await requireSeller(deps as GuardDeps | undefined);
    shopId = session.user.shopId;
  } catch (err) {
    if (err instanceof AuthError) return { ok: false };
    throw err;
  }
  if (typeof orderId !== "string") return { ok: false };
  const ids = parseSeenNotificationIds(seenIds);
  if (!ids) return { ok: false };
  await markOrderSeen(shopId, orderId, ids, { db: deps?.db, now: deps?.now });
  return { ok: true };
}
