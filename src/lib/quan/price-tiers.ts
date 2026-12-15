import { Prisma, type PrismaClient, type ShopPriceTier } from "@prisma/client";
import { prisma } from "@/lib/db";
import { PRICE_TIER_MAX_COUNT, PRICE_TIER_MIN_COUNT } from "./format";

/**
 * Mức giá suất của một quán: quán tick chọn trong danh sách mức giá chung do
 * quản trị đặt (`PriceTier`), không tự nhập giá.
 *
 * Mỗi lần lưu là cả danh sách tick: 1–6 mức, mỗi mức phải đang hiện trong danh
 * sách chung. Mỗi tick là một dòng `ShopPriceTier` trỏ vào mức chung
 * (`priceTierId`) và chép giá/thứ tự của mức đó. Bỏ tick = xóa mềm
 * (`deletedAt`); tick lại cùng mức tạo dòng mới trỏ cùng mức chung. `shopId`
 * luôn lấy từ phiên đăng nhập, không bao giờ từ dữ liệu client gửi lên.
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
  | "muc-khong-hop-le"
  | "trung-muc";

export const PRICE_TIER_ERROR_MESSAGES: Readonly<Record<PriceTierErrorCode, string>> = {
  "khong-tim-thay": "Không tìm thấy quán.",
  "khong-co-muc": `Vui lòng chọn ít nhất ${PRICE_TIER_MIN_COUNT} mức giá.`,
  "qua-nhieu-muc": `Mỗi quán tối đa ${PRICE_TIER_MAX_COUNT} mức giá.`,
  "muc-khong-hop-le": "Có mức giá không còn trong danh sách chung. Vui lòng tải lại trang.",
  "trung-muc": "Mức giá vừa được lưu ở nơi khác. Vui lòng thử lại.",
};

export type PriceTierFailure = {
  ok: false;
  code: PriceTierErrorCode;
  message: string;
};

export type PriceTierResult = { ok: true; tiers: ShopPriceTier[] } | PriceTierFailure;

/** Một mức chung đang hiện và quán đã tick hay chưa (trang của quán). */
export interface ShopPriceTierChoice {
  priceTierId: string;
  priceVnd: number;
  checked: boolean;
}

export interface PriceTierTx {
  shopPriceTier: Pick<
    PrismaClient["shopPriceTier"],
    "findMany" | "updateMany" | "createMany"
  >;
  priceTier: Pick<PrismaClient["priceTier"], "findMany">;
}

export interface PriceTierDb extends PriceTierTx {
  $transaction<T>(fn: (tx: PriceTierTx) => Promise<T>): Promise<T>;
}

export interface PriceTierDeps {
  db?: PriceTierDb;
  now?: () => Date;
}

function fail(code: PriceTierErrorCode): PriceTierFailure {
  return { ok: false, code, message: PRICE_TIER_ERROR_MESSAGES[code] };
}

function getDb(deps?: PriceTierDeps): PriceTierDb {
  return deps?.db ?? prisma;
}

function cleanId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 64 ? trimmed : null;
}

const TIER_ORDER = [{ sortOrder: "asc" as const }, { priceVnd: "asc" as const }];

/**
 * Kiểm tra danh sách id mức chung được tick (từ form). Bỏ trùng, giữ thứ tự.
 * Chỉ kiểm tra hình thức; mức có còn trong danh sách chung không thì
 * `saveShopPriceTiers` kiểm tra trong transaction.
 */
export function validatePriceTierIds(
  raw: unknown,
): { ok: true; ids: string[] } | PriceTierFailure {
  if (!Array.isArray(raw)) return fail("khong-co-muc");
  const ids: string[] = [];
  for (const value of raw) {
    const id = cleanId(value);
    if (!id) return fail("muc-khong-hop-le");
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length < PRICE_TIER_MIN_COUNT) return fail("khong-co-muc");
  if (ids.length > PRICE_TIER_MAX_COUNT) return fail("qua-nhieu-muc");
  return { ok: true, ids };
}

/** Mọi mức chung đang hiện, đánh dấu mức quán đang tick. */
export async function listShopPriceTierChoices(
  shopId: string,
  deps?: PriceTierDeps,
): Promise<ShopPriceTierChoice[]> {
  const db = getDb(deps);
  const shop = cleanId(shopId);
  const [all, ticked] = await Promise.all([
    db.priceTier.findMany({ where: { deletedAt: null }, orderBy: TIER_ORDER }),
    shop
      ? db.shopPriceTier.findMany({ where: { shopId: shop, deletedAt: null } })
      : Promise.resolve([] as ShopPriceTier[]),
  ]);
  const tickedIds = new Set(ticked.map((t) => t.priceTierId));
  return all.map((t) => ({ priceTierId: t.id, priceVnd: t.priceVnd, checked: tickedIds.has(t.id) }));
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
    orderBy: TIER_ORDER,
  });
}

/**
 * Thay toàn bộ danh sách tick của quán trong một transaction: mức bỏ tick bị
 * xóa mềm, mức mới tick tạo dòng trỏ vào mức chung, mức giữ lại được chép lại
 * giá/thứ tự của mức chung. Mức không còn hiện trong danh sách chung bị từ chối.
 */
export async function saveShopPriceTiers(
  shopId: string,
  raw: unknown,
  deps?: PriceTierDeps,
): Promise<PriceTierResult> {
  const shop = cleanId(shopId);
  if (!shop) return fail("khong-tim-thay");
  const validated = validatePriceTierIds(raw);
  if (!validated.ok) return validated;
  const { ids } = validated;
  const now = (deps?.now ?? (() => new Date()))();

  try {
    const tiers = await getDb(deps).$transaction(async (tx) => {
      const shared = await tx.priceTier.findMany({
        where: { id: { in: ids }, deletedAt: null },
        select: { id: true, priceVnd: true, sortOrder: true },
      });
      if (shared.length !== ids.length) return null;
      const wanted = new Map(shared.map((t) => [t.id, t]));

      const active = await tx.shopPriceTier.findMany({
        where: { shopId: shop, deletedAt: null },
        select: { id: true, priceTierId: true },
      });
      const removedIds = active.filter((t) => !wanted.has(t.priceTierId)).map((t) => t.id);
      // Xóa mềm trước để các chỉ mục duy nhất một phần không bị đụng.
      if (removedIds.length > 0) {
        await tx.shopPriceTier.updateMany({
          where: { id: { in: removedIds }, shopId: shop, deletedAt: null },
          data: { deletedAt: now },
        });
      }
      const kept = new Map(
        active.filter((t) => wanted.has(t.priceTierId)).map((t) => [t.priceTierId, t.id]),
      );
      const toCreate: { shopId: string; priceTierId: string; priceVnd: number; sortOrder: number }[] = [];
      for (const tier of shared) {
        const id = kept.get(tier.id);
        if (id) {
          await tx.shopPriceTier.updateMany({
            where: { id, shopId: shop, deletedAt: null },
            data: { priceVnd: tier.priceVnd, sortOrder: tier.sortOrder },
          });
        } else {
          toCreate.push({
            shopId: shop,
            priceTierId: tier.id,
            priceVnd: tier.priceVnd,
            sortOrder: tier.sortOrder,
          });
        }
      }
      if (toCreate.length > 0) {
        await tx.shopPriceTier.createMany({ data: toCreate });
      }
      return tx.shopPriceTier.findMany({
        where: { shopId: shop, deletedAt: null },
        orderBy: TIER_ORDER,
      });
    });
    if (!tiers) return fail("muc-khong-hop-le");
    return { ok: true, tiers };
  } catch (err) {
    // Hai lần lưu cùng lúc tạo trùng một tick: chỉ mục duy nhất chặn lại.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return fail("trung-muc");
    }
    throw err;
  }
}
