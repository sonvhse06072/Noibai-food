import { randomInt } from "node:crypto";
import {
  MealType as DbMealType,
  OrderStatus,
  Prisma,
  type PrismaClient,
} from "@prisma/client";
import { prisma } from "@/lib/db";
import { getMealWindows, type MealWindowDb } from "@/lib/admin/meal-windows";
import { validatePhone } from "@/lib/phone";
import { vnServiceDate } from "@/lib/quan/shop-meal";
import { getCurrentMeal, type MealType } from "@/lib/time";
import { publishShopEvent } from "./events";

/**
 * Đặt đơn của khách. Mọi kiểm tra và mọi lần ghi nằm trong một transaction,
 * khóa theo (ShopMeal, số điện thoại) bằng `pg_advisory_xact_lock`, nên hai lần
 * đặt cùng số gửi song song luôn gộp vào một đơn. Giá lấy từ DB; giá do client
 * gửi lên (nếu có) bị bỏ qua.
 */

export const ORDER_MIN_PORTIONS = 1;
export const ORDER_MAX_PORTIONS = 50;
export const CUSTOMER_NAME_MAX = 60;
/** Ghi chú tối đa cho mỗi suất (khớp NOTE_MAX của giỏ). */
export const ORDER_NOTE_MAX = 200;
const MAX_CUSTOM_DISHES = 20;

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
  | "PRICE_TIER_NOT_FOUND";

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
};

/**
 * Một dòng đặt. Suất tự chọn gửi `priceTierId` (mức giá của quán); giá suất là
 * giá của mức đó, không cộng giá món. `note` là ghi chú của suất (tùy chọn).
 */
export type PlaceOrderLineInput =
  | { setMealId: string; quantity: number; note?: string | null }
  | { dishIds: string[]; priceTierId?: string; quantity: number; note?: string | null };

export interface PlaceOrderInput {
  shopId: string;
  customerName: string;
  phone: string;
  deliveryPointId: string;
  lines: PlaceOrderLineInput[];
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
      totalVnd: number;
      deliveryChanged: boolean;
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
  shopPriceTier: Pick<PrismaClient["shopPriceTier"], "findMany" | "findFirst">;
  order: Pick<PrismaClient["order"], "findFirst" | "create" | "update">;
  orderItem: Pick<PrismaClient["orderItem"], "createMany">;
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

function fail(code: PlaceOrderErrorCode, itemNames: string[] = []): PlaceOrderFailure {
  return { ok: false, code, message: PLACE_ORDER_ERROR_MESSAGES[code], itemNames };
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
      /** null = dòng kiểu cũ: chỉ nhận khi quán chưa có mức giá nào còn hiệu lực. */
      priceTierId: string | null;
      quantity: number;
      note: string | null;
    };

interface ValidInput {
  shopId: string;
  customerName: string;
  phone: string;
  deliveryPointId: string;
  lines: ValidLine[];
}

function validateInput(raw: PlaceOrderInput): { ok: true; data: ValidInput } | PlaceOrderFailure {
  const input = (raw ?? {}) as Partial<Record<keyof PlaceOrderInput, unknown>>;
  const shopId = cleanId(input.shopId);
  const deliveryPointId = cleanId(input.deliveryPointId);
  if (!shopId || !deliveryPointId || !Array.isArray(input.lines)) return fail("INVALID_INPUT");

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

    if (line.setMealId !== undefined && line.dishIds !== undefined) return fail("INVALID_INPUT");
    if (line.setMealId !== undefined) {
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
      let priceTierId: string | null = null;
      if (line.priceTierId !== undefined) {
        priceTierId = cleanId(line.priceTierId);
        if (!priceTierId) return fail("INVALID_INPUT");
      }
      lines.push({ kind: "custom", dishIds, priceTierId, quantity, note: note.note });
    } else {
      return fail("INVALID_INPUT");
    }
  }
  if (portions < ORDER_MIN_PORTIONS) return fail("INVALID_QUANTITY");

  return {
    ok: true,
    data: { shopId, customerName, phone: phone.phone, deliveryPointId, lines },
  };
}

interface PricedItem {
  setMealId: string | null;
  dishId: string | null;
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
  | { kind: "custom"; dishIds: string[] };

export interface AvailabilityTx {
  setMeal: Pick<PrismaClient["setMeal"], "findMany">;
  dish: Pick<PrismaClient["dish"], "findMany">;
}

async function loadCatalog(tx: AvailabilityTx, shopId: string, lines: AvailabilityLine[]) {
  const setMealIds = [
    ...new Set(lines.flatMap((l) => (l.kind === "set" ? [l.setMealId] : []))),
  ];
  const dishIds = [
    ...new Set(lines.flatMap((l) => (l.kind === "custom" ? l.dishIds : []))),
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
        select: { id: true, name: true, priceVnd: true, isAvailable: true, isHidden: true },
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
    for (const id of line.dishIds) {
      const dish = catalog.dishById.get(id)!;
      if (!dish.isAvailable || dish.isHidden) names.push(dish.name);
    }
  }
  return names;
}

function hasAll(line: AvailabilityLine, catalog: Catalog): boolean {
  return line.kind === "set"
    ? catalog.setMealById.has(line.setMealId)
    : line.dishIds.every((id) => catalog.dishById.has(id));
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

/** Mức giá còn hiệu lực (chưa xóa mềm) của quán, theo id. */
async function loadPriceTiers(
  tx: Pick<PlaceOrderTx, "shopPriceTier">,
  shopId: string,
  lines: ValidLine[],
): Promise<Map<string, number>> {
  const ids = [
    ...new Set(lines.flatMap((l) => (l.kind === "custom" && l.priceTierId ? [l.priceTierId] : []))),
  ];
  if (ids.length === 0) return new Map();
  const tiers = await tx.shopPriceTier.findMany({
    where: { id: { in: ids }, shopId, deletedAt: null },
    select: { id: true, priceVnd: true },
  });
  return new Map(tiers.map((t) => [t.id, t.priceVnd]));
}

/** Quán có ít nhất một mức giá còn hiệu lực (đọc trong cùng transaction). */
async function shopHasActiveTier(
  tx: Pick<PlaceOrderTx, "shopPriceTier">,
  shopId: string,
): Promise<boolean> {
  const tier = await tx.shopPriceTier.findFirst({
    where: { shopId, deletedAt: null },
    select: { id: true },
  });
  return tier !== null;
}

/**
 * Tính giá từ DB cho từng dòng. Suất mẫu lấy giá suất; suất tự chọn lấy giá của
 * mức giá (không đọc giá món). Trả lỗi ITEM_NOT_FOUND nếu id không thuộc quán,
 * PRICE_TIER_NOT_FOUND nếu mức giá không thuộc quán hoặc đã xóa, ITEM_UNAVAILABLE
 * (kèm tên) nếu món/suất đã hết hoặc bị ẩn.
 */
async function priceLines(
  tx: PlaceOrderTx,
  shopId: string,
  lines: ValidLine[],
): Promise<{ ok: true; items: PricedItem[] } | PlaceOrderFailure> {
  const catalog = await loadCatalog(tx, shopId, lines);
  if (lines.some((line) => !hasAll(line, catalog))) return fail("ITEM_NOT_FOUND");
  const tierPrice = await loadPriceTiers(tx, shopId, lines);
  if (lines.some((l) => l.kind === "custom" && l.priceTierId && !tierPrice.has(l.priceTierId))) {
    return fail("PRICE_TIER_NOT_FOUND");
  }
  // Quán đã có mức giá thì suất tự chọn bắt buộc chọn mức giá: không cho bỏ
  // priceTierId để tính theo giá món (có thể rẻ hơn mức thấp nhất).
  if (
    lines.some((l) => l.kind === "custom" && !l.priceTierId) &&
    (await shopHasActiveTier(tx, shopId))
  ) {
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
        setMealId: set.id,
        dishId: null,
        itemName: set.name,
        unitPriceVnd: assertVnd(set.priceVnd),
        quantity: line.quantity,
        note: line.note,
      });
    } else {
      const picked = line.dishIds.map((id) => catalog.dishById.get(id)!);
      let unitPriceVnd: number;
      if (line.priceTierId) {
        unitPriceVnd = tierPrice.get(line.priceTierId)!;
      } else {
        // Quán chưa có mức giá nào: cộng giá món như trước. Món chưa có giá thì
        // không bán theo cách này, tránh suất 0 đ.
        for (const d of picked) {
          if (d.priceVnd === null && !unavailable.includes(d.name)) unavailable.push(d.name);
        }
        unitPriceVnd = picked.reduce((sum, d) => sum + (d.priceVnd ?? 0), 0);
      }
      items.push({
        setMealId: null,
        dishId: picked.length === 1 ? picked[0].id : null,
        itemName:
          picked.length === 1
            ? picked[0].name
            : `Suất tự chọn: ${picked.map((d) => d.name).join(" + ")}`,
        unitPriceVnd: assertVnd(unitPriceVnd),
        quantity: line.quantity,
        note: line.note,
      });
    }
  }

  if (unavailable.length > 0) return fail("ITEM_UNAVAILABLE", unavailable);
  return { ok: true, items };
}

function isCodeConflict(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") return false;
  const target = (err.meta as { target?: unknown } | undefined)?.target;
  return Array.isArray(target) ? target.includes("code") : String(target ?? "").includes("code");
}

async function placeInTx(
  tx: PlaceOrderTx,
  input: ValidInput,
  current: Date,
  generateCode: () => string,
): Promise<PlaceOrderResult> {
  const { shopId, customerName, phone, deliveryPointId, lines } = input;

  const shop = await tx.shop.findUnique({
    where: { id: shopId },
    select: { id: true, isLocked: true },
  });
  if (!shop) return fail("SHOP_NOT_FOUND");
  if (shop.isLocked) return fail("SHOP_LOCKED");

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
  const portions = priced.items.reduce((sum, item) => sum + item.quantity, 0);

  const existing = await tx.order.findFirst({
    where: {
      shopMealId: shopMeal.id,
      phoneNormalized: phone,
      status: { in: [...MERGEABLE_STATUSES] },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, deliveryPointId: true, deliveryChanged: true },
  });

  let order: { id: string; code: string; totalVnd: number; deliveryChanged: boolean };
  if (existing) {
    const moved = existing.deliveryPointId !== deliveryPointId;
    order = await tx.order.update({
      where: { id: existing.id },
      data: {
        totalVnd: { increment: addedVnd },
        ...(moved ? { deliveryPointId, deliveryChanged: true } : {}),
      },
      select: { id: true, code: true, totalVnd: true, deliveryChanged: true },
    });
  } else {
    order = await tx.order.create({
      data: {
        code: generateCode(),
        shopId,
        shopMealId: shopMeal.id,
        deliveryPointId,
        phoneNormalized: phone,
        totalVnd: addedVnd,
      },
      select: { id: true, code: true, totalVnd: true, deliveryChanged: true },
    });
  }

  await tx.orderItem.createMany({
    data: priced.items.map((item) => ({
      orderId: order.id,
      setMealId: item.setMealId,
      dishId: item.dishId,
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

  const merged = Boolean(existing);
  await tx.notification.create({
    data: {
      shopId,
      orderId: order.id,
      type: merged ? NOTIFICATION_ORDER_MERGED : NOTIFICATION_ORDER_NEW,
      title: merged ? `Đơn ${order.code} được đặt thêm` : `Đơn mới ${order.code}`,
      body: `${customerName} đặt ${portions} suất (${addedVnd.toLocaleString("vi-VN")} đ).`,
    },
  });

  return {
    ok: true,
    orderId: order.id,
    code: order.code,
    merged,
    totalVnd: order.totalVnd,
    deliveryChanged: order.deliveryChanged,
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
          const result = await placeInTx(tx, validated.data, now(), generateCode);
          // Lỗi sau khi đã khóa: rollback để chắc chắn không ghi gì.
          if (!result.ok) throw new PlaceOrderAbort(result);
          return result;
        },
        { maxWait: 10_000, timeout: 15_000 },
      );
      // Đã commit: báo cho trang Đơn của quán đang mở (SSE).
      if (placed.ok) {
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
