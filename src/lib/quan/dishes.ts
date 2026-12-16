import type { Dish, PrismaClient, SaleMode } from "@prisma/client";
import { prisma } from "@/lib/db";
import { UPLOAD_NAME_PATTERN } from "@/lib/upload";

/**
 * Món của một quán. Mọi hàm nhận `shopId` lấy từ phiên đăng nhập (không bao
 * giờ từ dữ liệu client gửi lên) và chỉ đụng tới món của đúng quán đó; món
 * của quán khác được xử lý như không tồn tại. Không có xóa cứng: "Ẩn với khách"
 * chỉ bật cờ `isHidden` (khách không thấy, không đặt được), "Hiện lại" tắt cờ;
 * các đơn cũ vẫn giữ nguyên liên kết tới món. Quán vẫn thấy và sửa được món đã
 * ẩn (xếp cuối danh sách của quán).
 *
 * Đơn giá món nằm ở cột `unitPriceVnd` (1.000–1.000.000, bội số 1.000): bắt
 * buộc với quán bán món lẻ (ITEM), không bắt buộc với quán bán suất (COMBO).
 * Kiểu bán luôn đọc từ DB theo `shopId`. Cột `priceVnd` cũ vẫn còn trong DB
 * nhưng không được đọc hay ghi ở đây.
 *
 * Quán bán suất (COMBO) gắn món vào một nhóm món của chính quán (`groupId`,
 * null = "Không tính"). Nhóm và giới hạn do quản trị đặt; quán chỉ chọn nhóm.
 */

import { DISH_DESCRIPTION_MAX, DISH_NAME_MAX } from "./format";

export { DISH_DESCRIPTION_MAX, DISH_NAME_MAX, formatPriceVnd } from "./format";

export type DishErrorCode =
  | "khong-tim-thay"
  | "du-lieu-khong-hop-le"
  | "anh-khong-hop-le"
  | "nhom-khong-hop-le";

export const DISH_ERROR_MESSAGES: Readonly<Record<DishErrorCode, string>> = {
  "khong-tim-thay": "Không tìm thấy món.",
  "du-lieu-khong-hop-le": "Vui lòng kiểm tra lại thông tin món.",
  "anh-khong-hop-le": "Ảnh món không hợp lệ.",
  "nhom-khong-hop-le": "Nhóm món không hợp lệ (có thể đã bị xóa). Vui lòng chọn lại.",
};

export const DISH_UNIT_PRICE_MIN = 1_000;
export const DISH_UNIT_PRICE_MAX = 1_000_000;
export const DISH_UNIT_PRICE_STEP = 1_000;

export const DISH_UNIT_PRICE_MESSAGES = {
  required: "Vui lòng nhập đơn giá món.",
  invalid: "Đơn giá từ 1.000 đ đến 1.000.000 đ và là bội số của 1.000 đ.",
} as const;

export type DishFieldName = "name" | "description" | "unitPrice" | "image" | "group";
export type DishFieldErrors = Partial<Record<DishFieldName, string>>;

export interface DishInput {
  name: string;
  description?: string | null;
  /** Đơn giá dạng chữ người bán nhập ("35.000", "35000"...); rỗng = không có. */
  unitPrice?: string | null;
  /**
   * Nhóm món (chỉ quán COMBO). `undefined` = giữ nguyên; "" hoặc null = "Không
   * tính". Quán bán món lẻ (ITEM) bỏ qua trường này.
   */
  groupId?: string | null;
}

export interface ValidatedDishInput {
  name: string;
  description: string | null;
  unitPriceVnd: number | null;
}

export type DishFailure = {
  ok: false;
  code: DishErrorCode;
  message: string;
  fieldErrors: DishFieldErrors;
};

export type DishResult = { ok: true; dish: Dish } | DishFailure;

export type DishValidationResult =
  | { ok: true; data: ValidatedDishInput }
  | DishFailure;

export interface DishDb {
  dish: Pick<
    PrismaClient["dish"],
    "findMany" | "findFirst" | "create" | "updateMany"
  >;
  shop: Pick<PrismaClient["shop"], "findUnique">;
  shopDishGroup?: Pick<PrismaClient["shopDishGroup"], "findFirst" | "findMany">;
}

export interface DishDeps {
  db?: DishDb;
}

function fail(code: DishErrorCode, fieldErrors: DishFieldErrors = {}): DishFailure {
  return { ok: false, code, message: DISH_ERROR_MESSAGES[code], fieldErrors };
}

function getDb(deps?: DishDeps): DishDb {
  return deps?.db ?? prisma;
}

function cleanId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 64 ? trimmed : null;
}

/** "35.000", "35,000", "35 000 đ" → 35000; null nếu không phải số nguyên. */
export function parsePriceVnd(raw: string): number | null {
  const compact = (raw ?? "").replace(/[\s.,]/g, "").replace(/(vnd|vnđ|đ)$/i, "");
  if (!/^\d{1,9}$/.test(compact)) return null;
  return Number(compact);
}

/** Ảnh món là `/uploads/<tên ngẫu nhiên>` do chính server tạo, hoặc không có. */
export function imageUrlFromUploadName(name: string): string | null {
  return UPLOAD_NAME_PATTERN.test(name) ? `/uploads/${name}` : null;
}

/** Đơn giá hợp lệ: số nguyên 1.000–1.000.000, bội số 1.000. */
export function isValidDishUnitPrice(value: number): boolean {
  return (
    Number.isInteger(value) &&
    value >= DISH_UNIT_PRICE_MIN &&
    value <= DISH_UNIT_PRICE_MAX &&
    value % DISH_UNIT_PRICE_STEP === 0
  );
}

/**
 * Kiểm tra dữ liệu món. `saleMode` là kiểu bán của quán (đọc từ DB): quán ITEM
 * bắt buộc có đơn giá, quán COMBO được để trống.
 */
export function validateDishInput(raw: DishInput, saleMode: SaleMode): DishValidationResult {
  const fieldErrors: DishFieldErrors = {};

  const name = (raw.name ?? "").trim();
  if (!name) fieldErrors.name = "Vui lòng nhập tên món.";
  else if (name.length > DISH_NAME_MAX)
    fieldErrors.name = `Tên món tối đa ${DISH_NAME_MAX} ký tự.`;

  const descriptionText = (raw.description ?? "").trim();
  const description = descriptionText.length > 0 ? descriptionText : null;
  if (description && description.length > DISH_DESCRIPTION_MAX) {
    fieldErrors.description = `Chú thích tối đa ${DISH_DESCRIPTION_MAX} ký tự.`;
  }

  const unitPriceText = typeof raw.unitPrice === "string" ? raw.unitPrice.trim() : "";
  let unitPriceVnd: number | null = null;
  if (unitPriceText.length > 0) {
    const parsed = parsePriceVnd(unitPriceText);
    if (parsed === null || !isValidDishUnitPrice(parsed)) {
      fieldErrors.unitPrice = DISH_UNIT_PRICE_MESSAGES.invalid;
    } else {
      unitPriceVnd = parsed;
    }
  } else if (saleMode === "ITEM") {
    fieldErrors.unitPrice = DISH_UNIT_PRICE_MESSAGES.required;
  }

  if (Object.keys(fieldErrors).length > 0) {
    return fail("du-lieu-khong-hop-le", fieldErrors);
  }
  return { ok: true, data: { name, description, unitPriceVnd } };
}

export interface DishGroupOption {
  id: string;
  name: string;
}

/**
 * Nhóm món của quán để quán gắn cho món (chỉ tên; quán không thấy giới hạn).
 * `shopId` lấy từ phiên.
 */
export async function listDishGroupOptions(
  shopId: string,
  deps?: DishDeps,
): Promise<DishGroupOption[]> {
  const shop = cleanId(shopId);
  const table = getDb(deps).shopDishGroup;
  if (!shop || !table) return [];
  return table.findMany({
    where: { shopId: shop },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, name: true },
  });
}

type GroupResolution = { ok: true; groupId: string | null | undefined } | DishFailure;

/**
 * Nhóm gửi lên phải là nhóm của chính quán. Quán ITEM: luôn bỏ qua (undefined).
 */
async function resolveDishGroup(
  db: DishDb,
  shopId: string,
  saleMode: SaleMode,
  raw: string | null | undefined,
): Promise<GroupResolution> {
  if (raw === undefined || saleMode !== "COMBO") return { ok: true, groupId: undefined };
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { ok: true, groupId: null };
  const id = cleanId(text);
  const group =
    id && db.shopDishGroup
      ? await db.shopDishGroup.findFirst({ where: { id, shopId }, select: { id: true } })
      : null;
  if (!group) {
    return fail("nhom-khong-hop-le", { group: DISH_ERROR_MESSAGES["nhom-khong-hop-le"] });
  }
  return { ok: true, groupId: group.id };
}

/** Kiểm tra nhóm trước khi lưu ảnh (action), để không để lại file thừa. */
export async function checkDishGroup(
  shopId: string,
  saleMode: SaleMode,
  raw: string | null | undefined,
  deps?: DishDeps,
): Promise<{ ok: true } | DishFailure> {
  const shop = cleanId(shopId);
  if (!shop) return fail("khong-tim-thay");
  const result = await resolveDishGroup(getDb(deps), shop, saleMode, raw);
  return result.ok ? { ok: true } : result;
}

/** Kiểu bán của quán; null nếu quán không tồn tại. */
async function shopSaleMode(db: DishDb, shopId: string): Promise<SaleMode | null> {
  const shop = await db.shop.findUnique({ where: { id: shopId }, select: { saleMode: true } });
  return shop?.saleMode ?? null;
}

/** Số món đang hiện của quán chưa có đơn giá (để cảnh báo khi đổi sang ITEM). */
export async function countDishesWithoutUnitPrice(
  shopId: string,
  db: { dish: Pick<PrismaClient["dish"], "count"> } = prisma,
): Promise<number> {
  const shop = cleanId(shopId);
  if (!shop) return 0;
  return db.dish.count({ where: { shopId: shop, isHidden: false, unitPriceVnd: null } });
}

/** Món đang hiện của quán (món đã ẩn không trả về) — dùng để chọn món vào suất. */
export async function listShopDishes(
  shopId: string,
  deps?: DishDeps,
): Promise<Dish[]> {
  const shop = cleanId(shopId);
  if (!shop) return [];
  return getDb(deps).dish.findMany({
    where: { shopId: shop, isHidden: false },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
}

/**
 * Mọi món của quán cho màn Món của quán: món đang hiện trước, món đã ẩn xếp
 * cuối; trong mỗi phần giữ thứ tự hiện có.
 */
export async function listShopDishesForSeller(
  shopId: string,
  deps?: DishDeps,
): Promise<Dish[]> {
  const shop = cleanId(shopId);
  if (!shop) return [];
  const dishes = await getDb(deps).dish.findMany({
    where: { shopId: shop },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  return hiddenLast(dishes);
}

/** Đưa bản ghi đã ẩn xuống cuối, giữ nguyên thứ tự còn lại (sắp xếp ổn định). */
export function hiddenLast<T extends { isHidden: boolean }>(list: T[]): T[] {
  return [...list.filter((x) => !x.isHidden), ...list.filter((x) => x.isHidden)];
}

/** Một món của quán (kể cả đã ẩn, để quán sửa được); null nếu thuộc quán khác. */
export async function getShopDish(
  shopId: string,
  dishId: string,
  deps?: DishDeps,
): Promise<Dish | null> {
  const shop = cleanId(shopId);
  const id = cleanId(dishId);
  if (!shop || !id) return null;
  return getDb(deps).dish.findFirst({
    where: { id, shopId: shop },
  });
}

export async function createDish(
  shopId: string,
  raw: DishInput,
  options: { imageName?: string | null } = {},
  deps?: DishDeps,
): Promise<DishResult> {
  const shop = cleanId(shopId);
  if (!shop) return fail("khong-tim-thay");
  const db = getDb(deps);
  const saleMode = await shopSaleMode(db, shop);
  if (!saleMode) return fail("khong-tim-thay");
  const validated = validateDishInput(raw, saleMode);
  if (!validated.ok) return validated;

  let imageUrl: string | null = null;
  if (options.imageName) {
    imageUrl = imageUrlFromUploadName(options.imageName);
    if (!imageUrl) return fail("anh-khong-hop-le", { image: DISH_ERROR_MESSAGES["anh-khong-hop-le"] });
  }
  const group = await resolveDishGroup(db, shop, saleMode, raw.groupId);
  if (!group.ok) return group;

  const { name, description, unitPriceVnd } = validated.data;
  const dish = await db.dish.create({
    data: {
      name,
      description,
      unitPriceVnd,
      imageUrl,
      shopId: shop,
      ...(group.groupId !== undefined ? { groupId: group.groupId } : {}),
    },
  });
  return { ok: true, dish };
}

/** Cập nhật có điều kiện `shopId` rồi đọc lại; 0 dòng nghĩa là "không tìm thấy". */
async function updateOwnDish(
  shopId: string,
  dishId: string,
  data: Partial<
    Pick<Dish, "name" | "description" | "unitPriceVnd" | "imageUrl" | "isAvailable" | "isHidden" | "groupId">
  >,
  deps?: DishDeps,
): Promise<DishResult> {
  const shop = cleanId(shopId);
  const id = cleanId(dishId);
  if (!shop || !id) return fail("khong-tim-thay");
  const db = getDb(deps);
  const { count } = await db.dish.updateMany({
    where: { id, shopId: shop },
    data,
  });
  if (count === 0) return fail("khong-tim-thay");
  const dish = await db.dish.findFirst({ where: { id, shopId: shop } });
  if (!dish) return fail("khong-tim-thay");
  return { ok: true, dish };
}

export async function updateDish(
  shopId: string,
  dishId: string,
  raw: DishInput,
  options: { imageName?: string | null } = {},
  deps?: DishDeps,
): Promise<DishResult> {
  const shop = cleanId(shopId);
  if (!shop) return fail("khong-tim-thay");
  const db = getDb(deps);
  const saleMode = await shopSaleMode(db, shop);
  if (!saleMode) return fail("khong-tim-thay");
  const validated = validateDishInput(raw, saleMode);
  if (!validated.ok) return validated;
  const group = await resolveDishGroup(db, shop, saleMode, raw.groupId);
  if (!group.ok) return group;

  const data: Parameters<typeof updateOwnDish>[2] = {
    name: validated.data.name,
    description: validated.data.description,
    unitPriceVnd: validated.data.unitPriceVnd,
  };
  if (group.groupId !== undefined) data.groupId = group.groupId;
  if (options.imageName) {
    const imageUrl = imageUrlFromUploadName(options.imageName);
    if (!imageUrl) return fail("anh-khong-hop-le", { image: DISH_ERROR_MESSAGES["anh-khong-hop-le"] });
    data.imageUrl = imageUrl;
  }
  return updateOwnDish(shopId, dishId, data, deps);
}

/**
 * Ẩn với khách (không xóa): khách không thấy, không đặt được; quán vẫn thấy
 * món ở cuối danh sách. Đơn cũ vẫn giữ nguyên.
 */
export async function hideDish(
  shopId: string,
  dishId: string,
  deps?: DishDeps,
): Promise<DishResult> {
  return updateOwnDish(shopId, dishId, { isHidden: true }, deps);
}

/** Hiện lại món đã ẩn: khách thấy lại và đặt được. */
export async function unhideDish(
  shopId: string,
  dishId: string,
  deps?: DishDeps,
): Promise<DishResult> {
  return updateOwnDish(shopId, dishId, { isHidden: false }, deps);
}

/** Báo hết (false) / Làm đầy (true). */
export async function setDishAvailability(
  shopId: string,
  dishId: string,
  isAvailable: boolean,
  deps?: DishDeps,
): Promise<DishResult> {
  if (typeof isAvailable !== "boolean") return fail("du-lieu-khong-hop-le");
  return updateOwnDish(shopId, dishId, { isAvailable }, deps);
}
