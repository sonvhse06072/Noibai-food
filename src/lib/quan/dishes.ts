import type { Dish, PrismaClient, SaleMode } from "@prisma/client";
import { prisma } from "@/lib/db";
import { UPLOAD_NAME_PATTERN } from "@/lib/upload";

/**
 * Món của một quán. Mọi hàm nhận `shopId` lấy từ phiên đăng nhập (không bao
 * giờ từ dữ liệu client gửi lên) và chỉ đụng tới món của đúng quán đó; món
 * của quán khác được xử lý như không tồn tại. Không có xóa cứng: "Ẩn món" chỉ
 * bật cờ `isHidden`, nên các đơn cũ vẫn giữ nguyên liên kết tới món.
 *
 * Đơn giá món nằm ở cột `unitPriceVnd` (1.000–1.000.000, bội số 1.000): bắt
 * buộc với quán bán món lẻ (ITEM), không bắt buộc với quán bán suất (COMBO).
 * Kiểu bán luôn đọc từ DB theo `shopId`. Cột `priceVnd` cũ vẫn còn trong DB
 * nhưng không được đọc hay ghi ở đây.
 */

import { DISH_DESCRIPTION_MAX, DISH_NAME_MAX } from "./format";

export { DISH_DESCRIPTION_MAX, DISH_NAME_MAX, formatPriceVnd } from "./format";

export type DishErrorCode =
  | "khong-tim-thay"
  | "du-lieu-khong-hop-le"
  | "anh-khong-hop-le";

export const DISH_ERROR_MESSAGES: Readonly<Record<DishErrorCode, string>> = {
  "khong-tim-thay": "Không tìm thấy món.",
  "du-lieu-khong-hop-le": "Vui lòng kiểm tra lại thông tin món.",
  "anh-khong-hop-le": "Ảnh món không hợp lệ.",
};

export const DISH_UNIT_PRICE_MIN = 1_000;
export const DISH_UNIT_PRICE_MAX = 1_000_000;
export const DISH_UNIT_PRICE_STEP = 1_000;

export const DISH_UNIT_PRICE_MESSAGES = {
  required: "Vui lòng nhập đơn giá món.",
  invalid: "Đơn giá từ 1.000 đ đến 1.000.000 đ và là bội số của 1.000 đ.",
} as const;

export type DishFieldName = "name" | "description" | "unitPrice" | "image";
export type DishFieldErrors = Partial<Record<DishFieldName, string>>;

export interface DishInput {
  name: string;
  description?: string | null;
  /** Đơn giá dạng chữ người bán nhập ("35.000", "35000"...); rỗng = không có. */
  unitPrice?: string | null;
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

/** Món đang hiện của quán (món đã ẩn không trả về). */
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

/** Một món đang hiện của quán; null nếu không có hoặc thuộc quán khác. */
export async function getShopDish(
  shopId: string,
  dishId: string,
  deps?: DishDeps,
): Promise<Dish | null> {
  const shop = cleanId(shopId);
  const id = cleanId(dishId);
  if (!shop || !id) return null;
  return getDb(deps).dish.findFirst({
    where: { id, shopId: shop, isHidden: false },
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

  const { name, description, unitPriceVnd } = validated.data;
  const dish = await db.dish.create({
    data: { name, description, unitPriceVnd, imageUrl, shopId: shop },
  });
  return { ok: true, dish };
}

/** Cập nhật có điều kiện `shopId` rồi đọc lại; 0 dòng nghĩa là "không tìm thấy". */
async function updateOwnDish(
  shopId: string,
  dishId: string,
  data: Partial<Pick<Dish, "name" | "description" | "unitPriceVnd" | "imageUrl" | "isAvailable" | "isHidden">>,
  deps?: DishDeps,
): Promise<DishResult> {
  const shop = cleanId(shopId);
  const id = cleanId(dishId);
  if (!shop || !id) return fail("khong-tim-thay");
  const db = getDb(deps);
  const { count } = await db.dish.updateMany({
    where: { id, shopId: shop, isHidden: false },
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
  const saleMode = await shopSaleMode(getDb(deps), shop);
  if (!saleMode) return fail("khong-tim-thay");
  const validated = validateDishInput(raw, saleMode);
  if (!validated.ok) return validated;

  const data: Parameters<typeof updateOwnDish>[2] = {
    name: validated.data.name,
    description: validated.data.description,
    unitPriceVnd: validated.data.unitPriceVnd,
  };
  if (options.imageName) {
    const imageUrl = imageUrlFromUploadName(options.imageName);
    if (!imageUrl) return fail("anh-khong-hop-le", { image: DISH_ERROR_MESSAGES["anh-khong-hop-le"] });
    data.imageUrl = imageUrl;
  }
  return updateOwnDish(shopId, dishId, data, deps);
}

/** Ẩn món (không xóa): món mất khỏi danh sách, đơn cũ vẫn giữ nguyên. */
export async function hideDish(
  shopId: string,
  dishId: string,
  deps?: DishDeps,
): Promise<DishResult> {
  return updateOwnDish(shopId, dishId, { isHidden: true }, deps);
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
