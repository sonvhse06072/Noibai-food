import { Prisma, type PriceTier, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
export { findOrCreatePriceTier } from "@/lib/shared-price-tier";
import { parsePriceVnd } from "@/lib/quan/dishes";
import { PRICE_TIER_MAX_VND, PRICE_TIER_MIN_VND, PRICE_TIER_STEP_VND } from "@/lib/quan/format";

/**
 * Danh sách mức giá chung (ví dụ 35.000 / 40.000 / 45.000 đ) do quản trị đặt.
 *
 * Quán chỉ tick chọn trong danh sách này (`ShopPriceTier.priceTierId`). Mỗi mức
 * 10.000–500.000 đ, bội số của 1.000 đ, không trùng với mức đang hiện khác.
 * Ẩn mức = xóa mềm (`deletedAt`) và bỏ tick ở mọi quán trong cùng transaction,
 * nên không quán/khách nào dùng được mức đó nữa. Sửa mức thì giá/thứ tự được
 * chép sang các tick đang dùng; đơn cũ giữ giá đã chụp.
 */

export const PRICE_TIER_SORT_MAX = 999;

export type AdminPriceTierErrorCode =
  | "khong-tim-thay"
  | "gia-khong-hop-le"
  | "ngoai-khoang-gia"
  | "khong-chia-het"
  | "trung-muc"
  | "thu-tu-khong-hop-le";

const vnd = (n: number) => n.toLocaleString("vi-VN");

export const ADMIN_PRICE_TIER_ERROR_MESSAGES: Readonly<Record<AdminPriceTierErrorCode, string>> = {
  "khong-tim-thay": "Không tìm thấy mức giá (có thể đã bị ẩn).",
  "gia-khong-hop-le": "Giá phải là số nguyên, ví dụ 35000.",
  "ngoai-khoang-gia": `Giá phải từ ${vnd(PRICE_TIER_MIN_VND)} đến ${vnd(PRICE_TIER_MAX_VND)} đ.`,
  "khong-chia-het": `Giá phải là bội số của ${vnd(PRICE_TIER_STEP_VND)} đ.`,
  "trung-muc": "Mức giá này đã có trong danh sách.",
  "thu-tu-khong-hop-le": `Thứ tự phải là số nguyên từ 0 đến ${PRICE_TIER_SORT_MAX}.`,
};

export interface AdminPriceTierInput {
  priceVnd: unknown;
  sortOrder?: unknown;
}

export interface AdminPriceTierFieldErrors {
  priceVnd?: string;
  sortOrder?: string;
}

export type AdminPriceTierFailure = {
  ok: false;
  code: AdminPriceTierErrorCode;
  message: string;
  fieldErrors: AdminPriceTierFieldErrors;
};

export type AdminPriceTierResult = { ok: true; tier: PriceTier } | AdminPriceTierFailure;

export interface PriceTierWithUsage extends PriceTier {
  /** Số quán đang tick mức này. */
  shopCount: number;
}

type ShopTierTable = Pick<PrismaClient["shopPriceTier"], "updateMany" | "groupBy">;
type GlobalTierTable = Pick<
  PrismaClient["priceTier"],
  "findMany" | "findFirst" | "create" | "update" | "updateMany" | "aggregate"
>;

export interface AdminPriceTierTx {
  priceTier: GlobalTierTable;
  shopPriceTier: ShopTierTable;
}

export interface AdminPriceTierDb extends AdminPriceTierTx {
  $transaction<T>(fn: (tx: AdminPriceTierTx) => Promise<T>): Promise<T>;
}

export interface AdminPriceTierDeps {
  db?: AdminPriceTierDb;
  now?: () => Date;
}

function getDb(deps?: AdminPriceTierDeps): AdminPriceTierDb {
  return deps?.db ?? prisma;
}

function fail(
  code: AdminPriceTierErrorCode,
  fieldErrors: AdminPriceTierFieldErrors = {},
): AdminPriceTierFailure {
  return { ok: false, code, message: ADMIN_PRICE_TIER_ERROR_MESSAGES[code], fieldErrors };
}

function cleanId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 64 ? trimmed : null;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export type PriceValidation =
  | { ok: true; priceVnd: number }
  | { ok: false; code: Extract<AdminPriceTierErrorCode, "gia-khong-hop-le" | "ngoai-khoang-gia" | "khong-chia-het"> };

/** Kiểm tra một giá dạng chữ/số ("35000", "35.000", 35000). */
export function validateTierPrice(raw: unknown): PriceValidation {
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw : "";
  const price = parsePriceVnd(text);
  if (price === null) return { ok: false, code: "gia-khong-hop-le" };
  if (price < PRICE_TIER_MIN_VND || price > PRICE_TIER_MAX_VND) {
    return { ok: false, code: "ngoai-khoang-gia" };
  }
  if (price % PRICE_TIER_STEP_VND !== 0) return { ok: false, code: "khong-chia-het" };
  return { ok: true, priceVnd: price };
}

type ParsedInput =
  | { ok: true; priceVnd: number; sortOrder: number | null }
  | AdminPriceTierFailure;

function parseInput(input: AdminPriceTierInput): ParsedInput {
  const fieldErrors: AdminPriceTierFieldErrors = {};
  let firstCode: AdminPriceTierErrorCode | null = null;

  const price = validateTierPrice(input?.priceVnd);
  if (!price.ok) {
    fieldErrors.priceVnd = ADMIN_PRICE_TIER_ERROR_MESSAGES[price.code];
    firstCode = price.code;
  }

  let sortOrder: number | null = null;
  const rawSort = input?.sortOrder;
  const sortText = typeof rawSort === "number" ? String(rawSort) : typeof rawSort === "string" ? rawSort.trim() : "";
  if (sortText !== "") {
    if (!/^\d{1,3}$/.test(sortText) || Number(sortText) > PRICE_TIER_SORT_MAX) {
      fieldErrors.sortOrder = ADMIN_PRICE_TIER_ERROR_MESSAGES["thu-tu-khong-hop-le"];
      firstCode ??= "thu-tu-khong-hop-le";
    } else {
      sortOrder = Number(sortText);
    }
  }

  if (firstCode || !price.ok) return fail(firstCode ?? "gia-khong-hop-le", fieldErrors);
  return { ok: true, priceVnd: price.priceVnd, sortOrder };
}

const ACTIVE_ORDER = [{ sortOrder: "asc" as const }, { priceVnd: "asc" as const }];

/** Các mức chung đang hiện, theo thứ tự quản trị đặt rồi theo giá. */
export async function listActivePriceTiers(deps?: AdminPriceTierDeps): Promise<PriceTier[]> {
  return getDb(deps).priceTier.findMany({ where: { deletedAt: null }, orderBy: ACTIVE_ORDER });
}

/** Mức chung đang hiện kèm số quán đang tick (trang quản trị). */
export async function listPriceTiersWithUsage(
  deps?: AdminPriceTierDeps,
): Promise<PriceTierWithUsage[]> {
  const db = getDb(deps);
  const tiers = await listActivePriceTiers(deps);
  if (tiers.length === 0) return [];
  const counts = await db.shopPriceTier.groupBy({
    by: ["priceTierId"],
    where: { deletedAt: null, priceTierId: { in: tiers.map((t) => t.id) } },
    _count: { _all: true },
  });
  const byId = new Map(counts.map((c) => [c.priceTierId, c._count._all]));
  return tiers.map((t) => ({ ...t, shopCount: byId.get(t.id) ?? 0 }));
}

export async function createPriceTier(
  input: AdminPriceTierInput,
  deps?: AdminPriceTierDeps,
): Promise<AdminPriceTierResult> {
  const parsed = parseInput(input);
  if (!parsed.ok) return parsed;
  const db = getDb(deps);
  try {
    const tier = await db.$transaction(async (tx) => {
      const dup = await tx.priceTier.findFirst({
        where: { priceVnd: parsed.priceVnd, deletedAt: null },
        select: { id: true },
      });
      if (dup) return null;
      let sortOrder = parsed.sortOrder;
      if (sortOrder === null) {
        const agg = await tx.priceTier.aggregate({
          where: { deletedAt: null },
          _max: { sortOrder: true },
        });
        sortOrder = Math.min((agg._max.sortOrder ?? -1) + 1, PRICE_TIER_SORT_MAX);
      }
      return tx.priceTier.create({ data: { priceVnd: parsed.priceVnd, sortOrder } });
    });
    if (!tier) return fail("trung-muc", { priceVnd: ADMIN_PRICE_TIER_ERROR_MESSAGES["trung-muc"] });
    return { ok: true, tier };
  } catch (err) {
    if (isUniqueViolation(err)) {
      return fail("trung-muc", { priceVnd: ADMIN_PRICE_TIER_ERROR_MESSAGES["trung-muc"] });
    }
    throw err;
  }
}

/**
 * Sửa giá/thứ tự một mức đang hiện. Các tick đang dùng của mọi quán nhận giá
 * và thứ tự mới trong cùng transaction (đơn cũ giữ giá đã chụp).
 */
export async function updatePriceTier(
  id: string,
  input: AdminPriceTierInput,
  deps?: AdminPriceTierDeps,
): Promise<AdminPriceTierResult> {
  const tierId = cleanId(id);
  if (!tierId) return fail("khong-tim-thay");
  const parsed = parseInput(input);
  if (!parsed.ok) return parsed;
  const db = getDb(deps);
  try {
    const result = await db.$transaction(async (tx) => {
      const current = await tx.priceTier.findFirst({ where: { id: tierId, deletedAt: null } });
      if (!current) return "khong-tim-thay" as const;
      const dup = await tx.priceTier.findFirst({
        where: { priceVnd: parsed.priceVnd, deletedAt: null, NOT: { id: tierId } },
        select: { id: true },
      });
      if (dup) return "trung-muc" as const;
      const sortOrder = parsed.sortOrder ?? current.sortOrder;
      const tier = await tx.priceTier.update({
        where: { id: tierId },
        data: { priceVnd: parsed.priceVnd, sortOrder },
      });
      await tx.shopPriceTier.updateMany({
        where: { priceTierId: tierId, deletedAt: null },
        data: { priceVnd: parsed.priceVnd, sortOrder },
      });
      return tier;
    });
    if (result === "khong-tim-thay") return fail("khong-tim-thay");
    if (result === "trung-muc") {
      return fail("trung-muc", { priceVnd: ADMIN_PRICE_TIER_ERROR_MESSAGES["trung-muc"] });
    }
    return { ok: true, tier: result };
  } catch (err) {
    if (isUniqueViolation(err)) {
      return fail("trung-muc", { priceVnd: ADMIN_PRICE_TIER_ERROR_MESSAGES["trung-muc"] });
    }
    throw err;
  }
}

/**
 * Ẩn (xóa mềm) một mức chung và bỏ tick ở mọi quán trong cùng transaction:
 * từ đó quán không chọn được, khách không thấy, đơn mới không dùng được mức này.
 */
export async function hidePriceTier(
  id: string,
  deps?: AdminPriceTierDeps,
): Promise<{ ok: true; shopCount: number } | AdminPriceTierFailure> {
  const tierId = cleanId(id);
  if (!tierId) return fail("khong-tim-thay");
  const now = (deps?.now ?? (() => new Date()))();
  const shopCount = await getDb(deps).$transaction(async (tx) => {
    const hidden = await tx.priceTier.updateMany({
      where: { id: tierId, deletedAt: null },
      data: { deletedAt: now },
    });
    if (hidden.count === 0) return null;
    const ticks = await tx.shopPriceTier.updateMany({
      where: { priceTierId: tierId, deletedAt: null },
      data: { deletedAt: now },
    });
    return ticks.count;
  });
  if (shopCount === null) return fail("khong-tim-thay");
  return { ok: true, shopCount };
}
