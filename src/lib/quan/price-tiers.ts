import { Prisma, type PrismaClient, type ShopPriceTier } from "@prisma/client";
import { prisma } from "@/lib/db";
import { parsePriceVnd } from "./dishes";
import {
  PRICE_TIER_MAX_COUNT,
  PRICE_TIER_MAX_VND,
  PRICE_TIER_MIN_COUNT,
  PRICE_TIER_MIN_VND,
  PRICE_TIER_STEP_VND,
} from "./format";

/**
 * Mức giá suất của một quán (ví dụ 35.000 / 40.000 / 45.000 đ).
 *
 * Người bán lưu cả danh sách một lần: mỗi quán 1–6 mức, mỗi mức
 * 10.000–500.000 đ và là bội số của 1.000 đ, không trùng nhau. Mức bị bỏ khỏi
 * danh sách chỉ bị xóa mềm (`deletedAt`), không xóa bản ghi. `shopId` luôn lấy
 * từ phiên đăng nhập, không bao giờ từ dữ liệu client gửi lên.
 */

export {
  PRICE_TIER_MAX_COUNT,
  PRICE_TIER_MAX_VND,
  PRICE_TIER_MIN_COUNT,
  PRICE_TIER_MIN_VND,
  PRICE_TIER_STEP_VND,
} from "./format";

export type PriceTierErrorCode =
  | "khong-tim-thay"
  | "khong-co-muc"
  | "qua-nhieu-muc"
  | "gia-khong-hop-le"
  | "ngoai-khoang-gia"
  | "khong-chia-het"
  | "trung-muc";

const vnd = (n: number) => n.toLocaleString("vi-VN");

export const PRICE_TIER_ERROR_MESSAGES: Readonly<Record<PriceTierErrorCode, string>> = {
  "khong-tim-thay": "Không tìm thấy quán.",
  "khong-co-muc": `Vui lòng nhập ít nhất ${PRICE_TIER_MIN_COUNT} mức giá.`,
  "qua-nhieu-muc": `Mỗi quán tối đa ${PRICE_TIER_MAX_COUNT} mức giá.`,
  "gia-khong-hop-le": "Giá phải là số nguyên, ví dụ 35000.",
  "ngoai-khoang-gia": `Giá phải từ ${vnd(PRICE_TIER_MIN_VND)} đến ${vnd(PRICE_TIER_MAX_VND)} đ.`,
  "khong-chia-het": `Giá phải là bội số của ${vnd(PRICE_TIER_STEP_VND)} đ.`,
  "trung-muc": "Có mức giá bị trùng.",
};

/** Lỗi theo từng dòng nhập (chỉ số trong danh sách gửi lên). */
export type PriceTierRowErrors = Record<number, string>;

export type PriceTierFailure = {
  ok: false;
  code: PriceTierErrorCode;
  message: string;
  rowErrors: PriceTierRowErrors;
};

export type PriceTierValidationResult = { ok: true; prices: number[] } | PriceTierFailure;

export type PriceTierResult = { ok: true; tiers: ShopPriceTier[] } | PriceTierFailure;

export interface PriceTierTx {
  shopPriceTier: Pick<
    PrismaClient["shopPriceTier"],
    "findMany" | "updateMany" | "createMany"
  >;
}

export interface PriceTierDb extends PriceTierTx {
  $transaction<T>(fn: (tx: PriceTierTx) => Promise<T>): Promise<T>;
}

export interface PriceTierDeps {
  db?: PriceTierDb;
  now?: () => Date;
}

function fail(code: PriceTierErrorCode, rowErrors: PriceTierRowErrors = {}): PriceTierFailure {
  return { ok: false, code, message: PRICE_TIER_ERROR_MESSAGES[code], rowErrors };
}

function getDb(deps?: PriceTierDeps): PriceTierDb {
  return deps?.db ?? prisma;
}

function cleanId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 64 ? trimmed : null;
}

/**
 * Kiểm tra danh sách giá dạng chữ từ form (ví dụ "35000", "35.000").
 * Dòng để trống bị bỏ qua. Trả về các mức đã sắp tăng dần.
 */
export function validatePriceTierPrices(raw: unknown): PriceTierValidationResult {
  if (!Array.isArray(raw)) return fail("khong-co-muc");

  const rowErrors: PriceTierRowErrors = {};
  let firstCode: PriceTierErrorCode | null = null;
  const setError = (index: number, code: PriceTierErrorCode) => {
    rowErrors[index] = PRICE_TIER_ERROR_MESSAGES[code];
    firstCode ??= code;
  };

  const seen = new Map<number, number>();
  const prices: number[] = [];
  raw.forEach((value, index) => {
    const text = typeof value === "number" ? String(value) : typeof value === "string" ? value : null;
    if (text === null) return setError(index, "gia-khong-hop-le");
    if (text.trim() === "") return;
    const price = parsePriceVnd(text);
    if (price === null) return setError(index, "gia-khong-hop-le");
    if (price < PRICE_TIER_MIN_VND || price > PRICE_TIER_MAX_VND) {
      return setError(index, "ngoai-khoang-gia");
    }
    if (price % PRICE_TIER_STEP_VND !== 0) return setError(index, "khong-chia-het");
    if (seen.has(price)) return setError(index, "trung-muc");
    seen.set(price, index);
    prices.push(price);
  });

  if (firstCode) return fail(firstCode, rowErrors);
  if (prices.length < PRICE_TIER_MIN_COUNT) return fail("khong-co-muc");
  if (prices.length > PRICE_TIER_MAX_COUNT) return fail("qua-nhieu-muc");
  return { ok: true, prices: prices.sort((a, b) => a - b) };
}

/** Các mức giá đang dùng của quán, tăng dần. */
export async function listShopPriceTiers(
  shopId: string,
  deps?: PriceTierDeps,
): Promise<ShopPriceTier[]> {
  const shop = cleanId(shopId);
  if (!shop) return [];
  return getDb(deps).shopPriceTier.findMany({
    where: { shopId: shop, deletedAt: null },
    orderBy: [{ sortOrder: "asc" }, { priceVnd: "asc" }],
  });
}

/**
 * Thay toàn bộ danh sách mức giá của quán trong một transaction:
 * mức không còn trong danh sách bị xóa mềm, mức mới được tạo, mức giữ lại
 * được cập nhật thứ tự. Sửa một mức = bỏ giá cũ, thêm giá mới.
 */
export async function saveShopPriceTiers(
  shopId: string,
  raw: unknown,
  deps?: PriceTierDeps,
): Promise<PriceTierResult> {
  const shop = cleanId(shopId);
  if (!shop) return fail("khong-tim-thay");
  const validated = validatePriceTierPrices(raw);
  if (!validated.ok) return validated;
  const { prices } = validated;
  const now = (deps?.now ?? (() => new Date()))();

  try {
    const tiers = await getDb(deps).$transaction(async (tx) => {
      const active = await tx.shopPriceTier.findMany({
        where: { shopId: shop, deletedAt: null },
        select: { id: true, priceVnd: true },
      });
      const wanted = new Set(prices);
      const removedIds = active.filter((t) => !wanted.has(t.priceVnd)).map((t) => t.id);
      // Xóa mềm trước để chỉ mục duy nhất (shopId, priceVnd) không bị đụng.
      if (removedIds.length > 0) {
        await tx.shopPriceTier.updateMany({
          where: { id: { in: removedIds }, shopId: shop, deletedAt: null },
          data: { deletedAt: now },
        });
      }
      const kept = new Map(
        active.filter((t) => wanted.has(t.priceVnd)).map((t) => [t.priceVnd, t.id]),
      );
      const toCreate: { shopId: string; priceVnd: number; sortOrder: number }[] = [];
      for (const [sortOrder, priceVnd] of prices.entries()) {
        const id = kept.get(priceVnd);
        if (id) {
          await tx.shopPriceTier.updateMany({
            where: { id, shopId: shop, deletedAt: null },
            data: { sortOrder },
          });
        } else {
          toCreate.push({ shopId: shop, priceVnd, sortOrder });
        }
      }
      if (toCreate.length > 0) {
        await tx.shopPriceTier.createMany({ data: toCreate });
      }
      return tx.shopPriceTier.findMany({
        where: { shopId: shop, deletedAt: null },
        orderBy: [{ sortOrder: "asc" }, { priceVnd: "asc" }],
      });
    });
    return { ok: true, tiers };
  } catch (err) {
    // Hai lần lưu cùng lúc tạo trùng một mức: chỉ mục duy nhất chặn lại.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return fail("trung-muc");
    }
    throw err;
  }
}
