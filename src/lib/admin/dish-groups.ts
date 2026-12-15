import { Prisma, type PrismaClient, type ShopDishGroup } from "@prisma/client";
import { prisma } from "@/lib/db";
import { categoryKey, cleanCategoryName } from "./category-match";
import {
  DISH_GROUP_LIMIT_MAX,
  DISH_GROUP_LIMIT_MIN,
  DISH_GROUP_MAX_PER_SHOP,
  DISH_GROUP_NAME_MAX,
} from "./dish-group-rules";

export {
  DISH_GROUP_LIMIT_MAX,
  DISH_GROUP_LIMIT_MIN,
  DISH_GROUP_MAX_PER_SHOP,
  DISH_GROUP_NAME_MAX,
} from "./dish-group-rules";

/**
 * Nhóm món của quán (ví dụ "Mặn", "Rau") và giới hạn chọn món theo mức giá.
 *
 * Chỉ quản trị viên gọi các hàm ghi ở đây (action kiểm tra `requireAdmin`), và
 * chỉ cho quán bán suất (COMBO). Món không thuộc nhóm nào là "Không tính".
 * Xóa nhóm: mọi món của nhóm về "Không tính" và giới hạn của nhóm bị xóa, trong
 * cùng transaction.
 *
 * Giới hạn gắn theo (quán + mức giá chung `PriceTier`), không theo dấu tick
 * `ShopPriceTier`, nên quán bỏ tick rồi tick lại một mức vẫn giữ giới hạn cũ.
 * Mỗi giới hạn: số món tối đa từng nhóm (để trống = không giới hạn nhóm đó) và
 * tổng số món tối đa (không bắt buộc). Việc kiểm tra khi khách đặt đơn nằm ngoài
 * module này.
 */

export type DishGroupErrorCode =
  | "khong-tim-thay-quan"
  | "chi-quan-suat"
  | "khong-tim-thay-nhom"
  | "ten-trong"
  | "ten-qua-dai"
  | "trung-ten"
  | "qua-nhieu-nhom"
  | "khong-tim-thay-muc"
  | "gioi-han-khong-hop-le";

export const DISH_GROUP_ERROR_MESSAGES: Readonly<Record<DishGroupErrorCode, string>> = {
  "khong-tim-thay-quan": "Không tìm thấy quán.",
  "chi-quan-suat": "Nhóm món và giới hạn chỉ dùng cho quán bán suất/combo.",
  "khong-tim-thay-nhom": "Không tìm thấy nhóm món (có thể đã bị xóa).",
  "ten-trong": "Vui lòng nhập tên nhóm.",
  "ten-qua-dai": `Tên nhóm tối đa ${DISH_GROUP_NAME_MAX} ký tự.`,
  "trung-ten": "Quán đã có nhóm tên này.",
  "qua-nhieu-nhom": `Mỗi quán tối đa ${DISH_GROUP_MAX_PER_SHOP} nhóm món.`,
  "khong-tim-thay-muc": "Không tìm thấy mức giá (có thể đã bị ẩn).",
  "gioi-han-khong-hop-le": `Số món tối đa phải là số nguyên từ ${DISH_GROUP_LIMIT_MIN} đến ${DISH_GROUP_LIMIT_MAX}, hoặc để trống.`,
};

export type DishGroupFailure = {
  ok: false;
  code: DishGroupErrorCode;
  message: string;
  /** Lỗi theo ô: "name", "maxTotal" hoặc "group:<id>". */
  fieldErrors: Record<string, string>;
};

type TxClient = Pick<
  PrismaClient,
  "shop" | "shopDishGroup" | "dish" | "priceTier" | "shopPriceTier" | "shopTierLimit" | "shopTierGroupLimit"
>;

export interface DishGroupDb extends TxClient {
  $transaction<T>(fn: (tx: TxClient) => Promise<T>): Promise<T>;
}

export interface DishGroupDeps {
  db?: DishGroupDb;
}

function getDb(deps?: DishGroupDeps): DishGroupDb {
  return deps?.db ?? (prisma as unknown as DishGroupDb);
}

function fail(code: DishGroupErrorCode, fieldErrors: Record<string, string> = {}): DishGroupFailure {
  return { ok: false, code, message: DISH_GROUP_ERROR_MESSAGES[code], fieldErrors };
}

function cleanId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 64 ? trimmed : null;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/** Quán tồn tại và bán suất; trả lỗi nếu không. */
async function checkComboShop(
  db: Pick<TxClient, "shop">,
  shopId: string | null,
): Promise<DishGroupFailure | null> {
  if (!shopId) return fail("khong-tim-thay-quan");
  const shop = await db.shop.findUnique({ where: { id: shopId }, select: { saleMode: true } });
  if (!shop) return fail("khong-tim-thay-quan");
  if (shop.saleMode !== "COMBO") return fail("chi-quan-suat");
  return null;
}

type NameCheck = { ok: true; name: string; nameKey: string } | DishGroupFailure;

export function validateDishGroupName(raw: unknown): NameCheck {
  const name = cleanCategoryName(typeof raw === "string" ? raw : "");
  if (!name) return fail("ten-trong", { name: DISH_GROUP_ERROR_MESSAGES["ten-trong"] });
  if (name.length > DISH_GROUP_NAME_MAX) {
    return fail("ten-qua-dai", { name: DISH_GROUP_ERROR_MESSAGES["ten-qua-dai"] });
  }
  return { ok: true, name, nameKey: categoryKey(name) };
}

const GROUP_ORDER = [{ sortOrder: "asc" as const }, { createdAt: "asc" as const }, { id: "asc" as const }];

export interface DishGroupWithCount {
  id: string;
  name: string;
  dishCount: number;
}

/** Nhóm món của quán theo thứ tự tạo, kèm số món đang hiện trong nhóm. */
export async function listDishGroupsWithCount(
  shopId: string,
  deps?: DishGroupDeps,
): Promise<DishGroupWithCount[]> {
  const shop = cleanId(shopId);
  if (!shop) return [];
  const db = getDb(deps);
  const groups = await db.shopDishGroup.findMany({ where: { shopId: shop }, orderBy: GROUP_ORDER });
  if (groups.length === 0) return [];
  const counts = await db.dish.groupBy({
    by: ["groupId"],
    where: { shopId: shop, isHidden: false, groupId: { in: groups.map((g) => g.id) } },
    _count: { _all: true },
  });
  const byId = new Map(counts.map((c) => [c.groupId, c._count._all]));
  return groups.map((g) => ({ id: g.id, name: g.name, dishCount: byId.get(g.id) ?? 0 }));
}

export type DishGroupResult = { ok: true; group: ShopDishGroup } | DishGroupFailure;

export async function createDishGroup(
  shopId: string,
  input: { name: unknown },
  deps?: DishGroupDeps,
): Promise<DishGroupResult> {
  const shop = cleanId(shopId);
  const db = getDb(deps);
  const shopError = await checkComboShop(db, shop);
  if (shopError) return shopError;
  const checked = validateDishGroupName(input?.name);
  if (!checked.ok) return checked;
  try {
    const result = await db.$transaction(async (tx) => {
      const existing = await tx.shopDishGroup.findMany({
        where: { shopId: shop! },
        select: { nameKey: true, sortOrder: true },
      });
      if (existing.some((g) => g.nameKey === checked.nameKey)) return "trung-ten" as const;
      if (existing.length >= DISH_GROUP_MAX_PER_SHOP) return "qua-nhieu-nhom" as const;
      const sortOrder = existing.reduce((max, g) => Math.max(max, g.sortOrder + 1), 0);
      return tx.shopDishGroup.create({
        data: { shopId: shop!, name: checked.name, nameKey: checked.nameKey, sortOrder },
      });
    });
    if (result === "trung-ten") return fail("trung-ten", { name: DISH_GROUP_ERROR_MESSAGES["trung-ten"] });
    if (result === "qua-nhieu-nhom") return fail("qua-nhieu-nhom");
    return { ok: true, group: result };
  } catch (err) {
    if (isUniqueViolation(err)) return fail("trung-ten", { name: DISH_GROUP_ERROR_MESSAGES["trung-ten"] });
    throw err;
  }
}

export async function renameDishGroup(
  shopId: string,
  groupId: string,
  input: { name: unknown },
  deps?: DishGroupDeps,
): Promise<DishGroupResult> {
  const shop = cleanId(shopId);
  const id = cleanId(groupId);
  const db = getDb(deps);
  const shopError = await checkComboShop(db, shop);
  if (shopError) return shopError;
  if (!id) return fail("khong-tim-thay-nhom");
  const checked = validateDishGroupName(input?.name);
  if (!checked.ok) return checked;
  try {
    const result = await db.$transaction(async (tx) => {
      const current = await tx.shopDishGroup.findFirst({ where: { id, shopId: shop! } });
      if (!current) return "khong-tim-thay-nhom" as const;
      const dup = await tx.shopDishGroup.findFirst({
        where: { shopId: shop!, nameKey: checked.nameKey, NOT: { id } },
        select: { id: true },
      });
      if (dup) return "trung-ten" as const;
      return tx.shopDishGroup.update({
        where: { id },
        data: { name: checked.name, nameKey: checked.nameKey },
      });
    });
    if (result === "khong-tim-thay-nhom") return fail("khong-tim-thay-nhom");
    if (result === "trung-ten") return fail("trung-ten", { name: DISH_GROUP_ERROR_MESSAGES["trung-ten"] });
    return { ok: true, group: result };
  } catch (err) {
    if (isUniqueViolation(err)) return fail("trung-ten", { name: DISH_GROUP_ERROR_MESSAGES["trung-ten"] });
    throw err;
  }
}

/**
 * Xóa nhóm: các món của nhóm về "Không tính" (groupId = null) và giới hạn của
 * nhóm bị xóa, cùng một transaction. Trả số món được đưa về "Không tính".
 */
export async function deleteDishGroup(
  shopId: string,
  groupId: string,
  deps?: DishGroupDeps,
): Promise<{ ok: true; movedDishes: number } | DishGroupFailure> {
  const shop = cleanId(shopId);
  const id = cleanId(groupId);
  const db = getDb(deps);
  const shopError = await checkComboShop(db, shop);
  if (shopError) return shopError;
  if (!id) return fail("khong-tim-thay-nhom");
  const moved = await db.$transaction(async (tx) => {
    const current = await tx.shopDishGroup.findFirst({ where: { id, shopId: shop! }, select: { id: true } });
    if (!current) return null;
    const dishes = await tx.dish.updateMany({ where: { groupId: id }, data: { groupId: null } });
    await tx.shopTierGroupLimit.deleteMany({ where: { groupId: id } });
    await tx.shopDishGroup.delete({ where: { id } });
    return dishes.count;
  });
  if (moved === null) return fail("khong-tim-thay-nhom");
  return { ok: true, movedDishes: moved };
}

/* ---------------------------- Giới hạn theo mức giá ---------------------------- */

export interface TierLimitView {
  priceTierId: string;
  priceVnd: number;
  /** null = không giới hạn tổng. */
  maxTotal: number | null;
  /** groupId → số món tối đa; nhóm không có trong map = không giới hạn. */
  groupMax: Record<string, number>;
}

/**
 * Các mức giá quán đang tick (mức chung đang hiện), kèm giới hạn đã lưu. Giới
 * hạn của mức quán đã bỏ tick vẫn nằm trong DB và hiện lại khi quán tick lại.
 */
export async function listShopTierLimits(
  shopId: string,
  deps?: DishGroupDeps,
): Promise<TierLimitView[]> {
  const shop = cleanId(shopId);
  if (!shop) return [];
  const db = getDb(deps);
  const ticks = await db.shopPriceTier.findMany({
    where: { shopId: shop, deletedAt: null, priceTier: { deletedAt: null } },
    orderBy: [{ sortOrder: "asc" }, { priceVnd: "asc" }],
    select: { priceTierId: true, priceVnd: true },
  });
  if (ticks.length === 0) return [];
  const limits = await db.shopTierLimit.findMany({
    where: { shopId: shop, priceTierId: { in: ticks.map((t) => t.priceTierId) } },
    include: { groups: true },
  });
  const byTier = new Map(limits.map((l) => [l.priceTierId, l]));
  return ticks.map((t) => {
    const limit = byTier.get(t.priceTierId);
    return {
      priceTierId: t.priceTierId,
      priceVnd: t.priceVnd,
      maxTotal: limit?.maxDishes ?? null,
      groupMax: Object.fromEntries((limit?.groups ?? []).map((g) => [g.groupId, g.maxCount])),
    };
  });
}

/** Một ô số món tối đa: trống = null (không giới hạn). */
export function parseLimitValue(raw: unknown): { ok: true; value: number | null } | { ok: false } {
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  if (text === "") return { ok: true, value: null };
  if (!/^\d{1,3}$/.test(text)) return { ok: false };
  const value = Number(text);
  if (value < DISH_GROUP_LIMIT_MIN || value > DISH_GROUP_LIMIT_MAX) return { ok: false };
  return { ok: true, value };
}

export interface TierLimitInput {
  maxTotal: unknown;
  /** groupId → chữ người dùng nhập. */
  groupMax: Record<string, unknown>;
}

export async function saveShopTierLimit(
  shopId: string,
  priceTierId: string,
  input: TierLimitInput,
  deps?: DishGroupDeps,
): Promise<{ ok: true; limit: TierLimitView } | DishGroupFailure> {
  const shop = cleanId(shopId);
  const tierId = cleanId(priceTierId);
  const db = getDb(deps);
  const shopError = await checkComboShop(db, shop);
  if (shopError) return shopError;
  if (!tierId) return fail("khong-tim-thay-muc");

  const fieldErrors: Record<string, string> = {};
  const total = parseLimitValue(input?.maxTotal);
  if (!total.ok) fieldErrors.maxTotal = DISH_GROUP_ERROR_MESSAGES["gioi-han-khong-hop-le"];
  const groupValues: [string, number][] = [];
  for (const [rawId, raw] of Object.entries(input?.groupMax ?? {})) {
    const groupId = cleanId(rawId);
    if (!groupId) return fail("khong-tim-thay-nhom");
    const parsed = parseLimitValue(raw);
    if (!parsed.ok) fieldErrors[`group:${groupId}`] = DISH_GROUP_ERROR_MESSAGES["gioi-han-khong-hop-le"];
    else if (parsed.value !== null) groupValues.push([groupId, parsed.value]);
  }
  if (Object.keys(fieldErrors).length > 0) return fail("gioi-han-khong-hop-le", fieldErrors);
  const maxTotal = total.ok ? total.value : null;

  const result = await db.$transaction(async (tx) => {
    const tier = await tx.priceTier.findFirst({
      where: { id: tierId, deletedAt: null },
      select: { id: true, priceVnd: true },
    });
    if (!tier) return "khong-tim-thay-muc" as const;
    const ids = groupValues.map(([id]) => id);
    if (ids.length > 0) {
      const owned = await tx.shopDishGroup.findMany({
        where: { shopId: shop!, id: { in: ids } },
        select: { id: true },
      });
      if (owned.length !== new Set(ids).size) return "khong-tim-thay-nhom" as const;
    }
    const limit = await tx.shopTierLimit.upsert({
      where: { shopId_priceTierId: { shopId: shop!, priceTierId: tier.id } },
      create: { shopId: shop!, priceTierId: tier.id, maxDishes: maxTotal },
      update: { maxDishes: maxTotal },
    });
    await tx.shopTierGroupLimit.deleteMany({ where: { limitId: limit.id } });
    if (groupValues.length > 0) {
      await tx.shopTierGroupLimit.createMany({
        data: groupValues.map(([groupId, maxCount]) => ({ limitId: limit.id, groupId, maxCount })),
      });
    }
    return {
      priceTierId: tier.id,
      priceVnd: tier.priceVnd,
      maxTotal,
      groupMax: Object.fromEntries(groupValues),
    } satisfies TierLimitView;
  });
  if (result === "khong-tim-thay-muc") return fail("khong-tim-thay-muc");
  if (result === "khong-tim-thay-nhom") return fail("khong-tim-thay-nhom");
  return { ok: true, limit: result };
}
