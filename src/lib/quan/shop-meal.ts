import { MealType as DbMealType, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getMealWindows } from "@/lib/admin/meal-windows";
import { AuthError, requireSeller, type GuardDeps } from "@/lib/auth/guards";
import type { SessionDb } from "@/lib/auth/session";
import {
  getCurrentMeal,
  getVnDate,
  type MealType,
  type MealWindows,
  type TimeWindow,
} from "@/lib/time";

export type ShopMealDb = Pick<PrismaClient, "shop" | "mealWindow" | "shopMeal">;

export interface ShopMealDeps {
  db?: ShopMealDb;
  now?: () => Date;
}

/** Fixed error codes; the UI maps them to Vietnamese messages. */
export type ShopMealErrorCode =
  | "UNAUTHORIZED"
  | "INVALID_INPUT"
  | "OUTSIDE_WINDOW"
  | "SHOP_NOT_FOUND"
  | "SHOP_LOCKED"
  | "NOT_OPEN";

export const SHOP_MEAL_ERROR_MESSAGES: Record<ShopMealErrorCode, string> = {
  UNAUTHORIZED: "Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.",
  INVALID_INPUT: "Yêu cầu không hợp lệ.",
  OUTSIDE_WINDOW: "Hiện không trong khung giờ nhận đơn của bữa này.",
  SHOP_NOT_FOUND: "Không tìm thấy quán.",
  SHOP_LOCKED: "Quán đang bị khóa, không thể nhận đơn.",
  NOT_OPEN: "Bữa này chưa mở nhận đơn.",
};

export interface ShopMealState {
  isOpen: boolean;
  openAt: Date;
  /** While open: planned close (window end). After closing: actual close time. */
  closeAt: Date;
}

export type ShopMealResult =
  | { ok: true; meal: MealType; state: ShopMealState }
  | { ok: false; code: ShopMealErrorCode };

export interface ShopMealStatus {
  /** Meal whose window contains now, or null when outside every window. */
  meal: MealType | null;
  /** Today's ShopMeal for that meal, if one exists. */
  state: ShopMealState | null;
}

const DB_MEAL: Record<MealType, DbMealType> = {
  lunch: DbMealType.LUNCH,
  dinner: DbMealType.DINNER,
};

function resolve(deps: ShopMealDeps | undefined) {
  return {
    db: deps?.db ?? prisma,
    now: deps?.now ?? (() => new Date()),
  };
}

/** Postgres DATE for the VN calendar day of `now`. */
export function vnServiceDate(now: Date): Date {
  return new Date(`${getVnDate(now)}T00:00:00.000Z`);
}

/** The instant at which `window` ends on the VN calendar day of `now`. */
export function windowEndAt(now: Date, window: TimeWindow): Date {
  return new Date(`${getVnDate(now)}T${window.end}:00+07:00`);
}

async function loadContext(db: ShopMealDb, now: Date) {
  const windows: MealWindows = await getMealWindows({ db });
  return { windows, meal: getCurrentMeal(now, windows) };
}

function toState(row: { isOpen: boolean; openAt: Date; closeAt: Date }): ShopMealState {
  return { isOpen: row.isOpen, openAt: row.openAt, closeAt: row.closeAt };
}

export async function getShopMealStatus(
  shopId: string,
  deps?: ShopMealDeps,
): Promise<ShopMealStatus> {
  const { db, now } = resolve(deps);
  const current = now();
  const { meal } = await loadContext(db, current);
  if (!meal) return { meal: null, state: null };
  const row = await db.shopMeal.findUnique({
    where: {
      shopId_serviceDate_mealType: {
        shopId,
        serviceDate: vnServiceDate(current),
        mealType: DB_MEAL[meal],
      },
    },
  });
  return { meal, state: row ? toState(row) : null };
}

/**
 * Opens (or re-opens) `meal` for today. Only allowed while `meal` is the meal
 * whose admin window contains now.
 */
export async function openShopMeal(
  shopId: string,
  meal: MealType,
  deps?: ShopMealDeps,
): Promise<ShopMealResult> {
  const { db, now } = resolve(deps);
  const current = now();
  const { windows, meal: active } = await loadContext(db, current);
  if (active !== meal) return { ok: false, code: "OUTSIDE_WINDOW" };

  const shop = await db.shop.findUnique({
    where: { id: shopId },
    select: { id: true, isLocked: true },
  });
  if (!shop) return { ok: false, code: "SHOP_NOT_FOUND" };
  if (shop.isLocked) return { ok: false, code: "SHOP_LOCKED" };

  const serviceDate = vnServiceDate(current);
  const mealType = DB_MEAL[meal];
  const closeAt = windowEndAt(current, windows[meal]);
  const row = await db.shopMeal.upsert({
    where: { shopId_serviceDate_mealType: { shopId, serviceDate, mealType } },
    create: { shopId, serviceDate, mealType, openAt: current, closeAt, isOpen: true },
    update: { isOpen: true, openAt: current, closeAt },
  });
  return { ok: true, meal, state: toState(row) };
}

/** Closes today's `meal` and records the close time in `closeAt`. */
export async function closeShopMeal(
  shopId: string,
  meal: MealType,
  deps?: ShopMealDeps,
): Promise<ShopMealResult> {
  const { db, now } = resolve(deps);
  const current = now();
  const { meal: active } = await loadContext(db, current);
  if (active !== meal) return { ok: false, code: "OUTSIDE_WINDOW" };

  const serviceDate = vnServiceDate(current);
  const mealType = DB_MEAL[meal];
  const { count } = await db.shopMeal.updateMany({
    where: { shopId, serviceDate, mealType, isOpen: true },
    data: { isOpen: false, closeAt: current },
  });
  if (count === 0) return { ok: false, code: "NOT_OPEN" };
  const row = await db.shopMeal.findUnique({
    where: { shopId_serviceDate_mealType: { shopId, serviceDate, mealType } },
  });
  if (!row) return { ok: false, code: "NOT_OPEN" };
  return { ok: true, meal, state: toState(row) };
}

export type ShopMealActionDeps = Omit<GuardDeps, "db" | "now"> & {
  db?: ShopMealDb & SessionDb;
  now?: () => Date;
};

export interface ShopMealActionInput {
  intent: unknown;
  meal: unknown;
}

function isMeal(value: unknown): value is MealType {
  return value === "lunch" || value === "dinner";
}

/**
 * Body of the seller's open/close server action. The shop always comes from
 * the signed-in seller's session, never from the request, so one shop cannot
 * change another shop's meals.
 */
export async function runShopMealAction(
  input: ShopMealActionInput,
  deps?: ShopMealActionDeps,
): Promise<ShopMealResult> {
  let shopId: string;
  try {
    const session = await requireSeller(deps);
    shopId = session.user.shopId;
  } catch (err) {
    if (err instanceof AuthError) return { ok: false, code: "UNAUTHORIZED" };
    throw err;
  }
  if (!isMeal(input.meal)) return { ok: false, code: "INVALID_INPUT" };
  const shopDeps: ShopMealDeps = { db: deps?.db, now: deps?.now };
  if (input.intent === "open") return openShopMeal(shopId, input.meal, shopDeps);
  if (input.intent === "close") return closeShopMeal(shopId, input.meal, shopDeps);
  return { ok: false, code: "INVALID_INPUT" };
}
