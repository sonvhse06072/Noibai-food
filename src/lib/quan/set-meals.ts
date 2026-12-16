import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { hiddenLast, imageUrlFromUploadName, parsePriceVnd } from "./dishes";
import { SET_MEAL_MAX_DISHES, SET_MEAL_NAME_MAX } from "./format";

/**
 * Suất mẫu của một quán: một tên, một giá suất, ảnh (tùy chọn) và ≥1 món của
 * chính quán đó. Giá suất phải là một trong các mức giá còn hiệu lực của quán
 * (`ShopPriceTier` chưa xóa mềm); giá ngoài các mức bị từ chối.
 * Mọi hàm nhận `shopId` lấy từ phiên đăng nhập (không bao giờ từ dữ liệu client
 * gửi lên); suất hoặc món của quán khác được xử lý như không tồn tại. Không có
 * xóa cứng: "Ẩn với khách" chỉ bật cờ `isHidden` (khách không thấy, không đặt
 * được), "Hiện lại" tắt cờ; các đơn cũ vẫn giữ nguyên. Quán vẫn thấy và sửa
 * được suất đã ẩn (xếp cuối danh sách của quán).
 */

export {
  isSetMealOrderable,
  setMealBlockReason,
  SET_MEAL_MAX_DISHES,
  SET_MEAL_NAME_MAX,
  type SetMealOrderableInput,
} from "./format";

export type SetMealErrorCode =
  | "khong-tim-thay"
  | "du-lieu-khong-hop-le"
  | "mon-khong-hop-le"
  | "gia-khong-thuoc-muc"
  | "anh-khong-hop-le";

export const SET_MEAL_ERROR_MESSAGES: Readonly<Record<SetMealErrorCode, string>> = {
  "khong-tim-thay": "Không tìm thấy suất.",
  "du-lieu-khong-hop-le": "Vui lòng kiểm tra lại thông tin suất.",
  "mon-khong-hop-le": "Có món không thuộc quán hoặc đã bị ẩn.",
  "gia-khong-thuoc-muc": "Giá suất phải là một trong các mức giá của quán.",
  "anh-khong-hop-le": "Ảnh suất không hợp lệ.",
};

export type SetMealFieldName = "name" | "priceVnd" | "dishIds" | "image";
export type SetMealFieldErrors = Partial<Record<SetMealFieldName, string>>;

export interface SetMealInput {
  name: string;
  /** Giá dạng chữ từ form (mức giá được chọn), ví dụ "55000". */
  price: string;
  /** Id các món được chọn; phải là món đang hiện của chính quán. */
  dishIds: unknown;
  /**
   * Tên file ảnh vừa tải lên (do server tạo). Không có thì: tạo mới → không
   * ảnh, sửa → giữ ảnh cũ.
   */
  imageName?: string | null;
}

export interface ValidatedSetMealInput {
  name: string;
  priceVnd: number;
  dishIds: string[];
}

const setMealInclude = {
  items: {
    include: { dish: true },
    orderBy: { id: "asc" },
  },
} satisfies Prisma.SetMealInclude;

export type SetMealWithItems = Prisma.SetMealGetPayload<{ include: typeof setMealInclude }>;

export type SetMealFailure = {
  ok: false;
  code: SetMealErrorCode;
  message: string;
  fieldErrors: SetMealFieldErrors;
};

export type SetMealResult = { ok: true; setMeal: SetMealWithItems } | SetMealFailure;

export type SetMealValidationResult =
  | { ok: true; data: ValidatedSetMealInput }
  | SetMealFailure;

export interface SetMealTx {
  dish: Pick<PrismaClient["dish"], "findMany">;
  shopPriceTier: Pick<PrismaClient["shopPriceTier"], "findFirst">;
  setMeal: Pick<PrismaClient["setMeal"], "findMany" | "findFirst" | "create" | "updateMany">;
  setMealItem: Pick<PrismaClient["setMealItem"], "deleteMany" | "createMany">;
}

export interface SetMealDb extends SetMealTx {
  $transaction<T>(fn: (tx: SetMealTx) => Promise<T>): Promise<T>;
}

export interface SetMealDeps {
  db?: SetMealDb;
}

function fail(
  code: SetMealErrorCode,
  fieldErrors: SetMealFieldErrors = {},
): SetMealFailure {
  return { ok: false, code, message: SET_MEAL_ERROR_MESSAGES[code], fieldErrors };
}

function getDb(deps?: SetMealDeps): SetMealDb {
  return deps?.db ?? prisma;
}

function cleanId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 64 ? trimmed : null;
}

/** Lỗi nội bộ để hủy transaction khi bản ghi biến mất giữa chừng. */
class SetMealAbort extends Error {
  constructor(public readonly failure: SetMealFailure) {
    super(failure.code);
  }
}

export function validateSetMealInput(raw: SetMealInput): SetMealValidationResult {
  const fieldErrors: SetMealFieldErrors = {};

  const name = (typeof raw.name === "string" ? raw.name : "").trim();
  if (!name) fieldErrors.name = "Vui lòng nhập tên suất.";
  else if (name.length > SET_MEAL_NAME_MAX)
    fieldErrors.name = `Tên suất tối đa ${SET_MEAL_NAME_MAX} ký tự.`;

  // Chỉ kiểm tra dạng số ở đây; giá có thuộc mức giá của quán không được
  // kiểm tra với DB trong createSetMeal/updateSetMeal.
  const priceText = typeof raw.price === "string" ? raw.price : "";
  const priceVnd = parsePriceVnd(priceText);
  if (priceText.trim() === "") {
    fieldErrors.priceVnd = "Vui lòng chọn mức giá suất.";
  } else if (priceVnd === null || priceVnd <= 0) {
    fieldErrors.priceVnd = SET_MEAL_ERROR_MESSAGES["gia-khong-thuoc-muc"];
  }

  const dishIds: string[] = [];
  if (!Array.isArray(raw.dishIds)) {
    fieldErrors.dishIds = "Vui lòng chọn ít nhất 1 món.";
  } else {
    let bad = false;
    for (const value of raw.dishIds) {
      const id = cleanId(value);
      if (!id) bad = true;
      else if (!dishIds.includes(id)) dishIds.push(id);
    }
    if (bad) fieldErrors.dishIds = "Danh sách món không hợp lệ.";
    else if (dishIds.length === 0) fieldErrors.dishIds = "Vui lòng chọn ít nhất 1 món.";
    else if (dishIds.length > SET_MEAL_MAX_DISHES)
      fieldErrors.dishIds = `Một suất tối đa ${SET_MEAL_MAX_DISHES} món.`;
  }

  if (Object.keys(fieldErrors).length > 0) {
    return fail("du-lieu-khong-hop-le", fieldErrors);
  }
  return { ok: true, data: { name, priceVnd: priceVnd!, dishIds } };
}

/**
 * Mọi suất của quán, kèm món (cả món đã ẩn/hết để biết suất có đặt được
 * không). Suất đang hiện trước, suất đã ẩn xếp cuối; mỗi phần giữ thứ tự cũ.
 */
export async function listShopSetMeals(
  shopId: string,
  deps?: SetMealDeps,
): Promise<SetMealWithItems[]> {
  const shop = cleanId(shopId);
  if (!shop) return [];
  const setMeals = await getDb(deps).setMeal.findMany({
    where: { shopId: shop },
    include: setMealInclude,
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  return hiddenLast(setMeals);
}

/** Một suất của quán (kể cả đã ẩn, để quán sửa được); null nếu không có hoặc thuộc quán khác. */
export async function getShopSetMeal(
  shopId: string,
  setMealId: string,
  deps?: SetMealDeps,
): Promise<SetMealWithItems | null> {
  const shop = cleanId(shopId);
  const id = cleanId(setMealId);
  if (!shop || !id) return null;
  return getDb(deps).setMeal.findFirst({
    where: { id, shopId: shop },
    include: setMealInclude,
  });
}

/** Mọi món phải là món đang hiện của chính quán. */
async function allDishesBelongToShop(
  tx: SetMealTx,
  shopId: string,
  dishIds: string[],
): Promise<boolean> {
  const found = await tx.dish.findMany({
    where: { id: { in: dishIds }, shopId, isHidden: false },
    select: { id: true },
  });
  const foundIds = new Set(found.map((d) => d.id));
  return dishIds.every((id) => foundIds.has(id));
}

const dishFieldError: SetMealFieldErrors = {
  dishIds: SET_MEAL_ERROR_MESSAGES["mon-khong-hop-le"],
};

/** Giá suất phải là một mức giá còn hiệu lực (chưa xóa mềm) của chính quán. */
async function isActiveShopPrice(
  tx: SetMealTx,
  shopId: string,
  priceVnd: number,
): Promise<boolean> {
  const tier = await tx.shopPriceTier.findFirst({
    where: { shopId, priceVnd, deletedAt: null },
    select: { id: true },
  });
  return tier !== null;
}

const priceFieldError: SetMealFieldErrors = {
  priceVnd: SET_MEAL_ERROR_MESSAGES["gia-khong-thuoc-muc"],
};

/** undefined: không có ảnh mới; null: tên file không hợp lệ. */
function imageUrlFromInput(raw: SetMealInput): string | null | undefined {
  if (!raw.imageName) return undefined;
  return typeof raw.imageName === "string" ? imageUrlFromUploadName(raw.imageName) : null;
}

const imageFailure = () =>
  fail("anh-khong-hop-le", { image: SET_MEAL_ERROR_MESSAGES["anh-khong-hop-le"] });

async function runTx(
  deps: SetMealDeps | undefined,
  fn: (tx: SetMealTx) => Promise<SetMealResult>,
): Promise<SetMealResult> {
  try {
    return await getDb(deps).$transaction(fn);
  } catch (err) {
    if (err instanceof SetMealAbort) return err.failure;
    throw err;
  }
}

export async function createSetMeal(
  shopId: string,
  raw: SetMealInput,
  deps?: SetMealDeps,
): Promise<SetMealResult> {
  const shop = cleanId(shopId);
  if (!shop) return fail("khong-tim-thay");
  const validated = validateSetMealInput(raw);
  if (!validated.ok) return validated;
  const { name, priceVnd, dishIds } = validated.data;
  const imageUrl = imageUrlFromInput(raw);
  if (imageUrl === null) return imageFailure();

  return runTx(deps, async (tx) => {
    if (!(await isActiveShopPrice(tx, shop, priceVnd))) {
      return fail("gia-khong-thuoc-muc", priceFieldError);
    }
    if (!(await allDishesBelongToShop(tx, shop, dishIds))) {
      return fail("mon-khong-hop-le", dishFieldError);
    }
    const setMeal = await tx.setMeal.create({
      data: {
        shopId: shop,
        name,
        priceVnd,
        imageUrl: imageUrl ?? null,
        items: { create: dishIds.map((dishId) => ({ dishId })) },
      },
      include: setMealInclude,
    });
    return { ok: true, setMeal };
  });
}

export async function updateSetMeal(
  shopId: string,
  setMealId: string,
  raw: SetMealInput,
  deps?: SetMealDeps,
): Promise<SetMealResult> {
  const shop = cleanId(shopId);
  const id = cleanId(setMealId);
  if (!shop || !id) return fail("khong-tim-thay");
  const validated = validateSetMealInput(raw);
  if (!validated.ok) return validated;
  const { name, priceVnd, dishIds } = validated.data;
  const imageUrl = imageUrlFromInput(raw);
  if (imageUrl === null) return imageFailure();

  return runTx(deps, async (tx) => {
    // Kiểm tra hết trước khi ghi, để lỗi không bao giờ để lại thay đổi dở dang.
    const existing = await tx.setMeal.findFirst({
      where: { id, shopId: shop },
      select: { id: true },
    });
    if (!existing) return fail("khong-tim-thay");
    if (!(await isActiveShopPrice(tx, shop, priceVnd))) {
      return fail("gia-khong-thuoc-muc", priceFieldError);
    }
    if (!(await allDishesBelongToShop(tx, shop, dishIds))) {
      return fail("mon-khong-hop-le", dishFieldError);
    }

    const { count } = await tx.setMeal.updateMany({
      where: { id, shopId: shop },
      data: imageUrl ? { name, priceVnd, imageUrl } : { name, priceVnd },
    });
    if (count === 0) throw new SetMealAbort(fail("khong-tim-thay"));
    await tx.setMealItem.deleteMany({ where: { setMealId: id } });
    await tx.setMealItem.createMany({
      data: dishIds.map((dishId) => ({ setMealId: id, dishId })),
    });

    const setMeal = await tx.setMeal.findFirst({
      where: { id, shopId: shop },
      include: setMealInclude,
    });
    if (!setMeal) throw new SetMealAbort(fail("khong-tim-thay"));
    return { ok: true, setMeal };
  });
}

/** Ẩn với khách (không xóa): khách không thấy, không đặt được; đơn cũ giữ nguyên. */
export async function hideSetMeal(
  shopId: string,
  setMealId: string,
  deps?: SetMealDeps,
): Promise<{ ok: true } | SetMealFailure> {
  return setOwnSetMealHidden(shopId, setMealId, true, deps);
}

/** Hiện lại suất đã ẩn: khách thấy lại và đặt được (nếu đủ món). */
export async function unhideSetMeal(
  shopId: string,
  setMealId: string,
  deps?: SetMealDeps,
): Promise<{ ok: true } | SetMealFailure> {
  return setOwnSetMealHidden(shopId, setMealId, false, deps);
}

async function setOwnSetMealHidden(
  shopId: string,
  setMealId: string,
  isHidden: boolean,
  deps?: SetMealDeps,
): Promise<{ ok: true } | SetMealFailure> {
  const shop = cleanId(shopId);
  const id = cleanId(setMealId);
  if (!shop || !id) return fail("khong-tim-thay");
  const { count } = await getDb(deps).setMeal.updateMany({
    where: { id, shopId: shop },
    data: { isHidden },
  });
  if (count === 0) return fail("khong-tim-thay");
  return { ok: true };
}
