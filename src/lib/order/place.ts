import { randomInt } from "node:crypto";
import {
  MealType as DbMealType,
  OrderItemKind,
  OrderStatus,
  Prisma,
  SaleMode,
  type PrismaClient,
} from "@prisma/client";
import { prisma } from "@/lib/db";
import { getMealWindows, type MealWindowDb } from "@/lib/admin/meal-windows";
import { validatePhone } from "@/lib/phone";
import { vnServiceDate } from "@/lib/quan/shop-meal";
import { getCurrentMeal, type MealType } from "@/lib/time";
import { publishShopEvent } from "./events";
import { CUSTOM_PREFIX, formatPortionsAndItems } from "./custom-item";
import {
  PLACE_IP_LIMIT_MESSAGE,
  PLACE_PHONE_LIMIT_MESSAGE,
  PLACE_PHONE_ORDER_LIMIT,
} from "./place-limit";
import { checkTierLimits, tierLimitMessage, type TierLimitRule } from "./tier-limits";

/**
 * Đặt đơn của khách. Mọi kiểm tra và mọi lần ghi nằm trong một transaction,
 * khóa theo (ShopMeal, số điện thoại) bằng `pg_advisory_xact_lock`, nên hai lần
 * đặt cùng số gửi song song luôn gộp vào một đơn. Giá lấy từ DB; giá do client
 * gửi lên (nếu có) bị bỏ qua.
 *
 * Chống đặt trùng: client gửi `clientRequestId` (UUID mỗi lần bấm "Đặt đơn", giữ
 * nguyên khi thử lại). Đã có đơn cùng (bữa, số, khóa) thì trả lại kết quả lần trước,
 * không gộp thêm, không ghi gì.
 *
 * Đặt nhóm: đơn đang mở mới nhất cùng (bữa, số) mà gộp thêm sẽ vượt 50 suất thì lần
 * đặt này thành đơn mới cùng số (`splitFromFull`); đơn cũ không bị đổi gì. Các lần
 * đặt sau gộp vào đơn mới nhất còn mở.
 */

export const ORDER_MIN_PORTIONS = 1;
export const ORDER_MAX_PORTIONS = 50;
export const CUSTOMER_NAME_MAX = 60;
/** Độ dài tối đa của khóa chống đặt trùng (UUID là 36 ký tự). */
export const CLIENT_REQUEST_ID_MAX = 64;
/** Ghi chú tối đa cho mỗi suất (khớp NOTE_MAX của giỏ). */
export const ORDER_NOTE_MAX = 200;
/** Số món tối đa của một suất tự chọn (áp dụng cả khi mức giá có giới hạn riêng). */
export const MAX_CUSTOM_DISHES = 20;

/** Đơn còn gộp được: quán chưa nấu xong. READY/SHIPPED/CANCELLED thì tạo đơn mới. */
export const MERGEABLE_STATUSES: readonly OrderStatus[] = [OrderStatus.NEW, OrderStatus.COOKING];

export const NOTIFICATION_ORDER_NEW = "ORDER_NEW";
export const NOTIFICATION_ORDER_MERGED = "ORDER_MERGED";

/** Fixed error codes; the UI maps them to Vietnamese messages. */
export type PlaceOrderErrorCode =
  | "INVALID_INPUT"
  | "INVALID_NAME"
  | "INVALID_PHONE"
  | "INVALID_QUANTITY"
  | "SHOP_NOT_FOUND"
  | "SHOP_LOCKED"
  | "NOT_OPEN"
  | "DELIVERY_POINT_NOT_FOUND"
  | "ITEM_NOT_FOUND"
  | "ITEM_UNAVAILABLE"
  | "INVALID_NOTE"
  | "PRICE_TIER_NOT_FOUND"
  | "RETAIL_ONLY"
  | "DISH_NOT_PRICED"
  | "PRICED_DISH_IN_CUSTOM"
  | "PRICE_TIER_LIMIT"
  | "IP_RATE_LIMIT"
  | "PHONE_ORDER_LIMIT";

export const PLACE_ORDER_ERROR_MESSAGES: Record<PlaceOrderErrorCode, string> = {
  INVALID_INPUT: "Đơn hàng không hợp lệ.",
  INVALID_NAME: `Vui lòng nhập tên người đặt (tối đa ${CUSTOMER_NAME_MAX} ký tự).`,
  INVALID_PHONE: "Số điện thoại không hợp lệ. Vui lòng nhập 10 chữ số, bắt đầu bằng 0.",
  INVALID_QUANTITY: `Mỗi lần đặt từ ${ORDER_MIN_PORTIONS} đến ${ORDER_MAX_PORTIONS} suất.`,
  SHOP_NOT_FOUND: "Không tìm thấy quán.",
  SHOP_LOCKED: "Quán đang tạm khóa, không nhận đơn.",
  NOT_OPEN: "Quán chưa mở hoặc đã đóng nhận đơn cho bữa này.",
  DELIVERY_POINT_NOT_FOUND: "Điểm giao không hợp lệ.",
  ITEM_NOT_FOUND: "Có món hoặc suất không thuộc quán.",
  ITEM_UNAVAILABLE: "Có món đã hết hoặc không còn bán.",
  INVALID_NOTE: `Ghi chú mỗi suất tối đa ${ORDER_NOTE_MAX} ký tự.`,
  PRICE_TIER_NOT_FOUND: "Mức giá suất tự chọn không còn áp dụng. Vui lòng chọn lại mức giá.",
  RETAIL_ONLY: "Quán này chỉ bán món lẻ, không nhận suất. Vui lòng chọn món lẻ.",
  DISH_NOT_PRICED: "Có món chưa có giá bán lẻ nên chưa đặt lẻ được.",
  PRICED_DISH_IN_CUSTOM: "Món bán lẻ (có đơn giá) không chọn được trong suất tự chọn. Vui lòng đặt món đó riêng.",
  PRICE_TIER_LIMIT: "Suất tự chọn có nhiều món hơn mức giá cho phép. Vui lòng bỏ bớt món.",
  IP_RATE_LIMIT: PLACE_IP_LIMIT_MESSAGE,
  PHONE_ORDER_LIMIT: PLACE_PHONE_LIMIT_MESSAGE,
};

/**
 * Một dòng đặt. Suất tự chọn bắt buộc gửi `priceTierId` (mức giá của quán); giá
 * suất là giá của mức đó, không cộng giá món. Thiếu mức giá thì bị từ chối
 * (PRICE_TIER_NOT_FOUND). Món lẻ (`dishId`) lấy giá từ `Dish.unitPriceVnd`.
 * `note` là ghi chú của dòng (tùy chọn).
 *
 * Kiểu bán của quán: quán ITEM chỉ nhận món lẻ; quán COMBO nhận suất mẫu, suất tự
 * chọn và món lẻ (chỉ món có đơn giá). Món có đơn giá không được chọn vào suất tự chọn.
 */
export type PlaceOrderLineInput =
  | { setMealId: string; quantity: number; note?: string | null }
  | { dishIds: string[]; priceTierId?: string; quantity: number; note?: string | null }
  | { dishId: string; quantity: number; note?: string | null };

export interface PlaceOrderInput {
  shopId: string;
  customerName: string;
  phone: string;
  deliveryPointId: string;
  lines: PlaceOrderLineInput[];
  /**
   * Khóa chống đặt trùng do client tạo (chữ, số, `-`, `_`; tối đa 64 ký tự).
   * Không gửi thì mỗi lần gọi là một lần đặt mới.
   */
  clientRequestId?: string | null;
}

export type PlaceOrderFailure = {
  ok: false;
  code: PlaceOrderErrorCode;
  message: string;
  /** Tên món/suất bị hết hoặc ẩn (chỉ có với ITEM_UNAVAILABLE). */
  itemNames: string[];
};

export type PlaceOrderResult =
  | {
      ok: true;
      orderId: string;
      code: string;
      /** true khi lần đặt này được gộp vào đơn đang có. */
      merged: boolean;
      /**
       * true khi đơn đang mở cùng số đã đủ suất (gộp sẽ vượt 50) nên lần đặt này
       * được tách thành đơn mới.
       */
      splitFromFull: boolean;
      totalVnd: number;
      deliveryChanged: boolean;
      /** true khi đây là kết quả lần trước của cùng `clientRequestId` (không ghi gì thêm). */
      replayed?: boolean;
    }
  | PlaceOrderFailure;

export interface PlaceOrderTx {
  $executeRaw: PrismaClient["$executeRaw"];
  mealWindow: MealWindowDb["mealWindow"];
  shop: Pick<PrismaClient["shop"], "findUnique">;
  shopMeal: Pick<PrismaClient["shopMeal"], "findUnique">;
  deliveryPoint: Pick<PrismaClient["deliveryPoint"], "findUnique">;
  setMeal: Pick<PrismaClient["setMeal"], "findMany">;
  dish: Pick<PrismaClient["dish"], "findMany">;
  shopPriceTier: Pick<PrismaClient["shopPriceTier"], "findMany">;
  shopTierLimit: Pick<PrismaClient["shopTierLimit"], "findMany">;
  shopDishGroup: Pick<PrismaClient["shopDishGroup"], "findMany">;
  order: Pick<PrismaClient["order"], "findFirst" | "count" | "create" | "updateMany" | "findUniqueOrThrow">;
  orderItem: Pick<PrismaClient["orderItem"], "createMany" | "aggregate">;
  knownPhone: Pick<PrismaClient["knownPhone"], "upsert">;
  notification: Pick<PrismaClient["notification"], "create">;
}

export interface PlaceOrderDb {
  $transaction<T>(
    fn: (tx: PlaceOrderTx) => Promise<T>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<T>;
}

export interface PlaceOrderDeps {
  db?: PlaceOrderDb;
  now?: () => Date;
  /** Sinh mã đơn; mặc định 8 ký tự chữ hoa/số dễ đọc. */
  generateCode?: () => string;
  /**
   * Lấy một lượt giới hạn theo IP; false thì từ chối (IP_RATE_LIMIT). Chỉ gọi sau khi
   * loại lần gửi lại cùng `clientRequestId`, nên lần gửi lại không bị tính.
   */
  takeIpSlot?: () => boolean;
}

const DB_MEAL: Record<MealType, DbMealType> = {
  lunch: DbMealType.LUNCH,
  dinner: DbMealType.DINNER,
};

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateOrderCode(): string {
  let code = "";
  for (let i = 0; i < 8; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

function fail(
  code: PlaceOrderErrorCode,
  itemNames: string[] = [],
  message: string = PLACE_ORDER_ERROR_MESSAGES[code],
): PlaceOrderFailure {
  return { ok: false, code, message, itemNames };
}

/** Hủy transaction (rollback) và trả lỗi cố định. */
class PlaceOrderAbort extends Error {
  constructor(public readonly failure: PlaceOrderFailure) {
    super(failure.code);
  }
}

function cleanId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 64 ? trimmed : null;
}

/**
 * Ghi chú: xuống dòng thành dấu cách, bỏ ký tự điều khiển (U+0000–U+001F, U+007F),
 * trim, rồi mới kiểm độ dài. Chuỗi rỗng = không có ghi chú.
 */
export function cleanNote(value: unknown): { ok: true; note: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, note: null };
  if (typeof value !== "string") return { ok: false };
  const note = value
    .replace(/\r\n|\n/g, " ")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim();
  if (note.length > ORDER_NOTE_MAX) return { ok: false };
  return { ok: true, note: note.length > 0 ? note : null };
}

type ValidLine =
  | { kind: "set"; setMealId: string; quantity: number; note: string | null }
  | {
      kind: "custom";
      dishIds: string[];
      priceTierId: string;
      quantity: number;
      note: string | null;
    }
  | { kind: "retail"; dishId: string; quantity: number; note: string | null };

interface ValidInput {
  shopId: string;
  customerName: string;
  phone: string;
  deliveryPointId: string;
  lines: ValidLine[];
  clientRequestId: string | null;
}

const CLIENT_REQUEST_ID_RE = /^[A-Za-z0-9_-]+$/;

function cleanClientRequestId(value: unknown): { ok: true; id: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, id: null };
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > CLIENT_REQUEST_ID_MAX ||
    !CLIENT_REQUEST_ID_RE.test(value)
  ) {
    return { ok: false };
  }
  return { ok: true, id: value };
}

function validateInput(raw: PlaceOrderInput): { ok: true; data: ValidInput } | PlaceOrderFailure {
  const input = (raw ?? {}) as Partial<Record<keyof PlaceOrderInput, unknown>>;
  const shopId = cleanId(input.shopId);
  const deliveryPointId = cleanId(input.deliveryPointId);
  if (!shopId || !deliveryPointId || !Array.isArray(input.lines)) return fail("INVALID_INPUT");
  const clientRequestId = cleanClientRequestId(input.clientRequestId);
  if (!clientRequestId.ok) return fail("INVALID_INPUT");

  const customerName =
    typeof input.customerName === "string" ? input.customerName.trim().replace(/\s+/g, " ") : "";
  if (!customerName || customerName.length > CUSTOMER_NAME_MAX) return fail("INVALID_NAME");

  if (typeof input.phone !== "string") return fail("INVALID_PHONE");
  const phone = validatePhone(input.phone);
  if (!phone.ok) return fail("INVALID_PHONE");

  if (input.lines.length === 0) return fail("INVALID_QUANTITY");

  const lines: ValidLine[] = [];
  let portions = 0;
  for (const rawLine of input.lines as unknown[]) {
    if (!rawLine || typeof rawLine !== "object") return fail("INVALID_INPUT");
    const line = rawLine as Record<string, unknown>;
    const quantity = line.quantity;
    if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1) {
      return fail("INVALID_QUANTITY");
    }
    portions += quantity;
    if (portions > ORDER_MAX_PORTIONS) return fail("INVALID_QUANTITY");

    const note = cleanNote(line.note);
    if (!note.ok) return fail("INVALID_NOTE");

    const shapes = [line.setMealId, line.dishIds, line.dishId].filter((v) => v !== undefined);
    if (shapes.length !== 1) return fail("INVALID_INPUT");
    if (line.dishId !== undefined) {
      if (line.priceTierId !== undefined) return fail("INVALID_INPUT");
      const dishId = cleanId(line.dishId);
      if (!dishId) return fail("INVALID_INPUT");
      lines.push({ kind: "retail", dishId, quantity, note: note.note });
    } else if (line.setMealId !== undefined) {
      if (line.priceTierId !== undefined) return fail("INVALID_INPUT");
      const setMealId = cleanId(line.setMealId);
      if (!setMealId) return fail("INVALID_INPUT");
      lines.push({ kind: "set", setMealId, quantity, note: note.note });
    } else if (Array.isArray(line.dishIds)) {
      const dishIds: string[] = [];
      for (const value of line.dishIds) {
        const id = cleanId(value);
        if (!id) return fail("INVALID_INPUT");
        if (!dishIds.includes(id)) dishIds.push(id);
      }
      if (dishIds.length === 0 || dishIds.length > MAX_CUSTOM_DISHES) return fail("INVALID_INPUT");
      // Suất tự chọn luôn tính theo mức giá của quán; không còn đường cộng giá món.
      if (line.priceTierId === undefined || line.priceTierId === null) {
        return fail("PRICE_TIER_NOT_FOUND");
      }
      const priceTierId = cleanId(line.priceTierId);
      if (!priceTierId) return fail("INVALID_INPUT");
      lines.push({ kind: "custom", dishIds, priceTierId, quantity, note: note.note });
    } else {
      return fail("INVALID_INPUT");
    }
  }
  if (portions < ORDER_MIN_PORTIONS) return fail("INVALID_QUANTITY");

  return {
    ok: true,
    data: {
      shopId,
      customerName,
      phone: phone.phone,
      deliveryPointId,
      lines,
      clientRequestId: clientRequestId.id,
    },
  };
}

interface PricedItem {
  kind: OrderItemKind | null;
  setMealId: string | null;
  dishId: string | null;
  customDishIds: string[];
  itemName: string;
  unitPriceVnd: number;
  quantity: number;
  note: string | null;
}

function assertVnd(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Giá không phải số nguyên VND");
  return value;
}

export type AvailabilityLine =
  | { kind: "set"; setMealId: string }
  | { kind: "custom"; dishIds: string[] }
  | { kind: "retail"; dishId: string };

export interface AvailabilityTx {
  setMeal: Pick<PrismaClient["setMeal"], "findMany">;
  dish: Pick<PrismaClient["dish"], "findMany">;
}

async function loadCatalog(tx: AvailabilityTx, shopId: string, lines: AvailabilityLine[]) {
  const setMealIds = [
    ...new Set(lines.flatMap((l) => (l.kind === "set" ? [l.setMealId] : []))),
  ];
  const dishIds = [
    ...new Set(
      lines.flatMap((l) =>
        l.kind === "custom" ? l.dishIds : l.kind === "retail" ? [l.dishId] : [],
      ),
    ),
  ];

  const setMeals = setMealIds.length
    ? await tx.setMeal.findMany({
        where: { id: { in: setMealIds }, shopId },
        select: {
          id: true,
          name: true,
          priceVnd: true,
          isAvailable: true,
          isHidden: true,
          items: {
            orderBy: { id: "asc" },
            select: {
              dish: {
                select: { id: true, name: true, isAvailable: true, isHidden: true, shopId: true },
              },
            },
          },
        },
      })
    : [];
  const dishes = dishIds.length
    ? await tx.dish.findMany({
        where: { id: { in: dishIds }, shopId },
        select: {
          id: true,
          name: true,
          isAvailable: true,
          isHidden: true,
          unitPriceVnd: true,
          groupId: true,
        },
      })
    : [];
  return {
    setMealById: new Map(setMeals.map((s) => [s.id, s])),
    dishById: new Map(dishes.map((d) => [d.id, d])),
  };
}

type Catalog = Awaited<ReturnType<typeof loadCatalog>>;

/** Quy tắc "còn bán" của một dòng: tên các món/suất đã hết hoặc bị ẩn. */
function unavailableIn(line: AvailabilityLine, catalog: Catalog, shopId: string): string[] {
  const names: string[] = [];
  if (line.kind === "set") {
    const set = catalog.setMealById.get(line.setMealId)!;
    if (set.isHidden || !set.isAvailable || set.items.length === 0) {
      names.push(set.name);
    } else {
      for (const { dish } of set.items) {
        if (!dish.isAvailable || dish.isHidden || dish.shopId !== shopId) names.push(dish.name);
      }
    }
  } else {
    const ids = line.kind === "retail" ? [line.dishId] : line.dishIds;
    for (const id of ids) {
      const dish = catalog.dishById.get(id)!;
      if (!dish.isAvailable || dish.isHidden) names.push(dish.name);
    }
  }
  return names;
}

function hasAll(line: AvailabilityLine, catalog: Catalog): boolean {
  if (line.kind === "set") return catalog.setMealById.has(line.setMealId);
  if (line.kind === "retail") return catalog.dishById.has(line.dishId);
  return line.dishIds.every((id) => catalog.dishById.has(id));
}

/**
 * Kiểm từng dòng còn bán ở quán `shopId` (dùng chung cho đặt đơn và tăng suất khi
 * sửa đơn). Với mỗi dòng trả `null` nếu còn bán, `"missing"` nếu suất/món không
 * thuộc quán, hoặc danh sách tên món/suất đã hết/bị ẩn.
 */
export async function checkLinesAvailability(
  tx: AvailabilityTx,
  shopId: string,
  lines: AvailabilityLine[],
): Promise<(null | "missing" | string[])[]> {
  const catalog = await loadCatalog(tx, shopId, lines);
  return lines.map((line) => {
    if (!hasAll(line, catalog)) return "missing";
    const names = unavailableIn(line, catalog, shopId);
    return names.length > 0 ? names : null;
  });
}

interface ActiveTier {
  priceVnd: number;
  /** Mức giá chung (PriceTier) mà giới hạn món gắn theo. */
  priceTierId: string | null;
}

/** Mức giá còn hiệu lực (chưa xóa mềm) của quán, theo id. */
async function loadPriceTiers(
  tx: Pick<PlaceOrderTx, "shopPriceTier">,
  shopId: string,
  lines: ValidLine[],
): Promise<Map<string, ActiveTier>> {
  const ids = [
    ...new Set(lines.flatMap((l) => (l.kind === "custom" ? [l.priceTierId] : []))),
  ];
  if (ids.length === 0) return new Map();
  const tiers = await tx.shopPriceTier.findMany({
    where: { id: { in: ids }, shopId, deletedAt: null },
    select: { id: true, priceVnd: true, priceTierId: true },
  });
  return new Map(
    tiers.map((t) => [t.id, { priceVnd: t.priceVnd, priceTierId: t.priceTierId ?? null }]),
  );
}

export interface TierLimitTx {
  shopTierLimit: Pick<PrismaClient["shopTierLimit"], "findMany">;
  shopDishGroup: Pick<PrismaClient["shopDishGroup"], "findMany">;
}

/** Giới hạn món đang lưu của quán theo mức giá chung (PriceTier id). Mức không có = không giới hạn. */
export async function loadTierLimitRules(
  tx: TierLimitTx,
  shopId: string,
  sharedTierIds: (string | null)[],
): Promise<Map<string, TierLimitRule>> {
  const ids = [...new Set(sharedTierIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();
  const limits = await tx.shopTierLimit.findMany({
    where: { shopId, priceTierId: { in: ids } },
    select: { priceTierId: true, maxDishes: true, groups: { select: { groupId: true, maxCount: true } } },
  });
  return new Map(
    limits.map((l) => [
      l.priceTierId,
      {
        maxTotal: l.maxDishes,
        groupMax: Object.fromEntries(l.groups.map((g) => [g.groupId, g.maxCount])),
      },
    ]),
  );
}

/**
 * Kiểm một suất tự chọn với giới hạn của mức giá. Trả câu báo lỗi tiếng Việt nêu
 * nhóm bị vượt (đọc tên nhóm trong cùng transaction), hoặc `null` nếu hợp lệ.
 */
export async function tierLimitError(
  tx: TierLimitTx,
  shopId: string,
  priceVnd: number,
  dishes: { groupId: string | null }[],
  rule: TierLimitRule | undefined,
): Promise<string | null> {
  const check = checkTierLimits(dishes, rule);
  if (check.ok) return null;
  const groupIds = check.violations.flatMap((v) => (v.kind === "group" ? [v.groupId] : []));
  const groups = groupIds.length
    ? await tx.shopDishGroup.findMany({
        where: { shopId, id: { in: groupIds } },
        select: { id: true, name: true },
      })
    : [];
  return tierLimitMessage(
    priceVnd,
    check.violations,
    Object.fromEntries(groups.map((g) => [g.id, g.name])),
  );
}

/**
 * Tính giá từ DB cho từng dòng. Suất mẫu lấy giá suất; suất tự chọn lấy giá của
 * mức giá (không đọc giá món); món lẻ lấy `Dish.unitPriceVnd`. Trả lỗi
 * ITEM_NOT_FOUND nếu id không thuộc quán, DISH_NOT_PRICED (kèm tên) nếu món lẻ chưa
 * có đơn giá, PRICED_DISH_IN_CUSTOM (kèm tên) nếu suất tự chọn có món đã có đơn
 * giá, PRICE_TIER_NOT_FOUND nếu mức giá không thuộc quán hoặc đã xóa,
 * ITEM_UNAVAILABLE (kèm tên) nếu món/suất đã hết hoặc bị ẩn.
 */
async function priceLines(
  tx: PlaceOrderTx,
  shopId: string,
  lines: ValidLine[],
): Promise<{ ok: true; items: PricedItem[] } | PlaceOrderFailure> {
  const catalog = await loadCatalog(tx, shopId, lines);
  if (lines.some((line) => !hasAll(line, catalog))) return fail("ITEM_NOT_FOUND");

  const unpriced: string[] = [];
  const pricedInCustom: string[] = [];
  for (const line of lines) {
    if (line.kind === "retail") {
      const dish = catalog.dishById.get(line.dishId)!;
      if (dish.unitPriceVnd === null && !unpriced.includes(dish.name)) unpriced.push(dish.name);
    } else if (line.kind === "custom") {
      for (const id of line.dishIds) {
        const dish = catalog.dishById.get(id)!;
        if (dish.unitPriceVnd !== null && !pricedInCustom.includes(dish.name)) {
          pricedInCustom.push(dish.name);
        }
      }
    }
  }
  if (unpriced.length > 0) return fail("DISH_NOT_PRICED", unpriced);
  if (pricedInCustom.length > 0) return fail("PRICED_DISH_IN_CUSTOM", pricedInCustom);

  const tiers = await loadPriceTiers(tx, shopId, lines);
  if (lines.some((l) => l.kind === "custom" && !tiers.has(l.priceTierId))) {
    return fail("PRICE_TIER_NOT_FOUND");
  }

  const unavailable: string[] = [];
  const items: PricedItem[] = [];

  for (const line of lines) {
    for (const name of unavailableIn(line, catalog, shopId)) {
      if (!unavailable.includes(name)) unavailable.push(name);
    }
    if (line.kind === "set") {
      const set = catalog.setMealById.get(line.setMealId)!;
      items.push({
        kind: null,
        setMealId: set.id,
        dishId: null,
        customDishIds: [],
        itemName: set.name,
        unitPriceVnd: assertVnd(set.priceVnd),
        quantity: line.quantity,
        note: line.note,
      });
    } else if (line.kind === "retail") {
      const dish = catalog.dishById.get(line.dishId)!;
      items.push({
        kind: OrderItemKind.RETAIL,
        setMealId: null,
        dishId: dish.id,
        customDishIds: [],
        itemName: dish.name,
        unitPriceVnd: assertVnd(dish.unitPriceVnd!),
        quantity: line.quantity,
        note: line.note,
      });
    } else {
      const picked = line.dishIds.map((id) => catalog.dishById.get(id)!);
      const unitPriceVnd = tiers.get(line.priceTierId)!.priceVnd;
      items.push({
        kind: null,
        setMealId: null,
        dishId: picked.length === 1 ? picked[0].id : null,
        customDishIds: picked.map((d) => d.id),
        itemName:
          picked.length === 1
            ? picked[0].name
            : `${CUSTOM_PREFIX}${picked.map((d) => d.name).join(" + ")}`,
        unitPriceVnd: assertVnd(unitPriceVnd),
        quantity: line.quantity,
        note: line.note,
      });
    }
  }

  if (unavailable.length > 0) return fail("ITEM_UNAVAILABLE", unavailable);

  // Giới hạn số món theo nhóm của mức giá (đọc trong transaction, nên đúng với
  // giới hạn lúc đặt). Chỉ món thuộc nhóm được đếm; MAX_CUSTOM_DISHES đã kiểm ở trên.
  const customLines = lines.filter((l) => l.kind === "custom");
  if (customLines.length > 0) {
    const rules = await loadTierLimitRules(
      tx,
      shopId,
      customLines.map((l) => tiers.get(l.priceTierId)!.priceTierId),
    );
    for (const line of customLines) {
      const tier = tiers.get(line.priceTierId)!;
      const rule = tier.priceTierId ? rules.get(tier.priceTierId) : undefined;
      if (!rule) continue;
      const message = await tierLimitError(
        tx,
        shopId,
        tier.priceVnd,
        line.dishIds.map((id) => ({ groupId: catalog.dishById.get(id)!.groupId ?? null })),
        rule,
      );
      if (message) return fail("PRICE_TIER_LIMIT", [], message);
    }
  }
  return { ok: true, items };
}

function isCodeConflict(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") return false;
  const target = (err.meta as { target?: unknown } | undefined)?.target;
  return Array.isArray(target) ? target.includes("code") : String(target ?? "").includes("code");
}

const ORDER_RESULT_SELECT = {
  id: true,
  code: true,
  totalVnd: true,
  deliveryChanged: true,
  clientRequestMerged: true,
  clientRequestSplit: true,
} as const;

/**
 * Kết quả lần đặt trước có cùng khóa (cùng quán, số, khóa), hoặc `null`. Đơn có
 * thể đã đổi sau đó (sửa, gộp tiếp): trả tình trạng hiện tại của đơn đó.
 */
async function findReplay(
  tx: PlaceOrderTx,
  where: { shopId: string; phoneNormalized: string; clientRequestId: string | null; shopMealId?: string },
): Promise<PlaceOrderResult | null> {
  if (!where.clientRequestId) return null;
  const prev = await tx.order.findFirst({ where, select: ORDER_RESULT_SELECT });
  if (!prev) return null;
  return {
    ok: true,
    orderId: prev.id,
    code: prev.code,
    merged: prev.clientRequestMerged,
    splitFromFull: prev.clientRequestSplit,
    totalVnd: prev.totalVnd,
    deliveryChanged: prev.deliveryChanged,
    replayed: true,
  };
}

async function placeInTx(
  tx: PlaceOrderTx,
  input: ValidInput,
  current: Date,
  generateCode: () => string,
  takeIpSlot?: () => boolean,
): Promise<PlaceOrderResult> {
  const { shopId, customerName, phone, deliveryPointId, lines, clientRequestId } = input;

  // Thử lại cùng khóa (vd. mạng rớt sau khi server đã nhận): trả kết quả cũ, kể cả
  // khi quán đã khóa hoặc bữa đã đóng.
  const earlier = await findReplay(tx, { shopId, phoneNormalized: phone, clientRequestId });
  if (earlier) return earlier;

  const shop = await tx.shop.findUnique({
    where: { id: shopId },
    select: { id: true, isLocked: true, saleMode: true },
  });
  if (!shop) return fail("SHOP_NOT_FOUND");
  if (shop.isLocked) return fail("SHOP_LOCKED");
  // Quán bán món lẻ (ITEM) không nhận suất mẫu/suất tự chọn.
  if (shop.saleMode === SaleMode.ITEM && lines.some((l) => l.kind !== "retail")) {
    return fail("RETAIL_ONLY");
  }

  const windows = await getMealWindows({ db: tx });
  const meal = getCurrentMeal(current, windows);
  if (!meal) return fail("NOT_OPEN");
  const shopMeal = await tx.shopMeal.findUnique({
    where: {
      shopId_serviceDate_mealType: {
        shopId,
        serviceDate: vnServiceDate(current),
        mealType: DB_MEAL[meal],
      },
    },
    select: { id: true, isOpen: true, openAt: true, closeAt: true },
  });
  if (
    !shopMeal ||
    !shopMeal.isOpen ||
    current.getTime() < shopMeal.openAt.getTime() ||
    current.getTime() >= shopMeal.closeAt.getTime()
  ) {
    return fail("NOT_OPEN");
  }

  // Khóa theo (bữa của quán, số): mọi lần đặt cùng số vào cùng bữa chạy lần lượt.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${shopMeal.id}), hashtext(${phone}))`;

  // Kiểm lại sau khi khóa: hai lần gửi cùng khóa song song chạy lần lượt, lần sau thấy đơn của lần trước.
  const replay = await findReplay(tx, {
    shopId,
    shopMealId: shopMeal.id,
    phoneNormalized: phone,
    clientRequestId,
  });
  if (replay) return replay;

  // Lượt IP bị tính cả khi lần đặt này thất bại vì lý do khác sau đó (hết món, PHONE_ORDER_LIMIT): chấp nhận được.
  if (takeIpSlot && !takeIpSlot()) return fail("IP_RATE_LIMIT");

  const deliveryPoint = await tx.deliveryPoint.findUnique({
    where: { id: deliveryPointId },
    select: { id: true, isHidden: true },
  });
  if (!deliveryPoint || deliveryPoint.isHidden) return fail("DELIVERY_POINT_NOT_FOUND");

  const priced = await priceLines(tx, shopId, lines);
  if (!priced.ok) return priced;
  const addedVnd = assertVnd(
    priced.items.reduce((sum, item) => sum + item.unitPriceVnd * item.quantity, 0),
  );
  const ordered = formatPortionsAndItems(priced.items);

  const addedPortions = priced.items.reduce((sum, item) => sum + item.quantity, 0);
  const mergeable = { in: [...MERGEABLE_STATUSES] };
  const existing = await tx.order.findFirst({
    where: { shopMealId: shopMeal.id, phoneNormalized: phone, status: mergeable },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, deliveryPointId: true },
  });

  let merged = false;
  let splitFromFull = false;
  if (existing) {
    // Món của đơn chỉ đổi khi đặt (ở đây) hoặc khi khách sửa đơn (amend.ts), cả hai
    // đều giữ khóa (bữa, số) này, nên tổng suất đọc ở đây không đổi tới lúc commit.
    // Đọc trước khi ghi: đơn đã đủ suất thì không bị đổi gì.
    const sum = await tx.orderItem.aggregate({
      where: { orderId: existing.id },
      _sum: { quantity: true },
    });
    if ((sum._sum.quantity ?? 0) + addedPortions > ORDER_MAX_PORTIONS) {
      // Đặt nhóm: đơn chung đã đủ suất, lần đặt này thành đơn mới cùng số.
      splitFromFull = true;
    } else {
      // Gộp có điều kiện trạng thái: quán có thể vừa bấm "Làm xong" sau khi đọc ở
      // trên. Postgres kiểm lại WHERE sau khi lấy khóa dòng, nên đơn đã READY cho
      // count = 0 và lần đặt này thành đơn mới. Khi count = 1 thì dòng đơn bị khóa
      // tới lúc commit: lệnh đổi trạng thái chạy sau và thấy cả món đặt thêm.
      const moved = existing.deliveryPointId !== deliveryPointId;
      const { count } = await tx.order.updateMany({
        where: { id: existing.id, status: mergeable },
        data: {
          totalVnd: { increment: addedVnd },
          ...(moved ? { deliveryPointId, deliveryChanged: true } : {}),
          // Đơn giữ khóa của lần gộp mới nhất (một cột cho mỗi đơn).
          ...(clientRequestId
            ? { clientRequestId, clientRequestMerged: true, clientRequestSplit: false }
            : {}),
        },
      });
      merged = count === 1;
    }
  }

  if (!merged) {
    // Đếm dưới cùng khóa (bữa, số) với việc tạo đơn nên không lệch khi đặt song song.
    const orderCount = await tx.order.count({
      where: { shopMealId: shopMeal.id, phoneNormalized: phone },
    });
    if (orderCount >= PLACE_PHONE_ORDER_LIMIT) return fail("PHONE_ORDER_LIMIT");
  }

  const orderSelect = ORDER_RESULT_SELECT;
  const order = merged
    ? await tx.order.findUniqueOrThrow({ where: { id: existing!.id }, select: orderSelect })
    : await tx.order.create({
        data: {
          code: generateCode(),
          shopId,
          shopMealId: shopMeal.id,
          deliveryPointId,
          phoneNormalized: phone,
          totalVnd: addedVnd,
          clientRequestId,
          // Chỉ cần khi có khóa: để lần gửi lại trả đúng `splitFromFull`.
          ...(clientRequestId && splitFromFull ? { clientRequestSplit: true } : {}),
        },
        select: orderSelect,
      });

  await tx.orderItem.createMany({
    data: priced.items.map((item) => ({
      orderId: order.id,
      kind: item.kind,
      setMealId: item.setMealId,
      dishId: item.dishId,
      customDishIds: item.customDishIds,
      ordererName: customerName,
      itemName: item.itemName,
      unitPriceVnd: item.unitPriceVnd,
      quantity: item.quantity,
      note: item.note,
    })),
  });

  await tx.knownPhone.upsert({
    where: { phoneNormalized: phone },
    create: {
      phoneNormalized: phone,
      lastCustomerName: customerName,
      lastDeliveryPointId: deliveryPointId,
      orderCount: 1,
      lastOrderAt: current,
    },
    update: {
      lastCustomerName: customerName,
      lastDeliveryPointId: deliveryPointId,
      orderCount: { increment: 1 },
      lastOrderAt: current,
    },
  });

  await tx.notification.create({
    data: {
      shopId,
      orderId: order.id,
      type: merged ? NOTIFICATION_ORDER_MERGED : NOTIFICATION_ORDER_NEW,
      title: merged ? `Đơn ${order.code} được đặt thêm` : `Đơn mới ${order.code}`,
      body: `${customerName} đặt ${ordered} (${addedVnd.toLocaleString("vi-VN")} đ).`,
    },
  });

  return {
    ok: true,
    orderId: order.id,
    code: order.code,
    merged,
    splitFromFull,
    totalVnd: order.totalVnd,
    deliveryChanged: order.deliveryChanged,
    replayed: false,
  };
}

export async function placeOrder(
  raw: PlaceOrderInput,
  deps?: PlaceOrderDeps,
): Promise<PlaceOrderResult> {
  const validated = validateInput(raw);
  if (!validated.ok) return validated;
  const db: PlaceOrderDb = deps?.db ?? prisma;
  const now = deps?.now ?? (() => new Date());
  const generateCode = deps?.generateCode ?? generateOrderCode;

  for (let attempt = 0; ; attempt++) {
    try {
      const placed = await db.$transaction(
        async (tx) => {
          const result = await placeInTx(
            tx,
            validated.data,
            now(),
            generateCode,
            deps?.takeIpSlot,
          );
          // Lỗi sau khi đã khóa: rollback để chắc chắn không ghi gì.
          if (!result.ok) throw new PlaceOrderAbort(result);
          return result;
        },
        { maxWait: 10_000, timeout: 15_000 },
      );
      // Đã commit: báo cho trang Đơn của quán đang mở (SSE).
      if (placed.ok && !placed.replayed) {
        publishShopEvent(
          validated.data.shopId,
          placed.merged ? NOTIFICATION_ORDER_MERGED : NOTIFICATION_ORDER_NEW,
          placed.orderId,
        );
      }
      return placed;
    } catch (err) {
      if (err instanceof PlaceOrderAbort) return err.failure;
      if (attempt < 2 && isCodeConflict(err)) continue;
      throw err;
    }
  }
}

/** Fields that are safe to write to the server log when placing an order fails. */
export interface PlaceOrderErrorLog {
  /** Error class name, e.g. `PrismaClientKnownRequestError`. */
  name: string;
  /** Prisma/driver error code such as `P2002`, when there is one. */
  code?: string;
  /** Order code, when the failure happened after it was known. */
  orderCode?: string;
}

/**
 * Reduces a place-order error to its name and code. The message and `meta` of a
 * Prisma error can echo query arguments (customer phone, name), so neither is
 * kept. Pass `orderCode` only when the failure concerns an existing order.
 */
export function placeOrderErrorLog(err: unknown, orderCode?: string): PlaceOrderErrorLog {
  const e = (typeof err === "object" && err !== null ? err : {}) as {
    name?: unknown;
    code?: unknown;
    errorCode?: unknown;
  };
  const name =
    typeof e.name === "string" && /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(e.name) ? e.name : typeof err;
  const rawCode = typeof e.code === "string" ? e.code : typeof e.errorCode === "string" ? e.errorCode : undefined;
  const code = rawCode && /^[A-Za-z0-9_-]{1,40}$/.test(rawCode) ? rawCode : undefined;
  const log: PlaceOrderErrorLog = { name };
  if (code) log.code = code;
  if (orderCode && /^[A-Za-z0-9-]{1,40}$/.test(orderCode)) log.orderCode = orderCode;
  return log;
}
