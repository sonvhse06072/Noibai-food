import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { parsePriceVnd } from "./dishes";
import { DISH_PRICE_MAX, SET_MEAL_MAX_DISHES, SET_MEAL_NAME_MAX } from "./format";

/**
 * Suất mẫu của một quán: một tên, một giá suất và ≥1 món của chính quán đó.
 * Mọi hàm nhận `shopId` lấy từ phiên đăng nhập (không bao giờ từ dữ liệu client
 * gửi lên); suất hoặc món của quán khác được xử lý như không tồn tại. Không có
 * xóa cứng: "Ẩn suất" chỉ bật cờ `isHidden`, nên các đơn cũ vẫn giữ nguyên.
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
  | "mon-khong-hop-le";

export const SET_MEAL_ERROR_MESSAGES: Readonly<Record<SetMealErrorCode, string>> = {
  "khong-tim-thay": "Không tìm thấy suất.",
  "du-lieu-khong-hop-le": "Vui lòng kiểm tra lại thông tin suất.",
  "mon-khong-hop-le": "Có món không thuộc quán hoặc đã bị ẩn.",
};

export type SetMealFieldName = "name" | "priceVnd" | "dishIds";
export type SetMealFieldErrors = Partial<Record<SetMealFieldName, string>>;

export interface SetMealInput {
  name: string;
  /** Giá dạng chữ từ form, ví dụ "55000" hoặc "55.000". */
  price: string;
  /** Id các món được chọn; phải là món đang hiện của chính quán. */
  dishIds: unknown;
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

  const priceText = typeof raw.price === "string" ? raw.price : "";
  const priceVnd = parsePriceVnd(priceText);
  if (priceText.trim() === "") {
    fieldErrors.priceVnd = "Vui lòng nhập giá suất.";
  } else if (priceVnd === null || priceVnd <= 0 || priceVnd > DISH_PRICE_MAX) {
    fieldErrors.priceVnd = `Giá phải là số nguyên dương, tối đa ${DISH_PRICE_MAX.toLocaleString("vi-VN")} đ.`;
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

/** Suất đang hiện của quán, kèm món (cả món đã ẩn/hết để biết suất có đặt được không). */
export async function listShopSetMeals(
  shopId: string,
  deps?: SetMealDeps,
): Promise<SetMealWithItems[]> {
  const shop = cleanId(shopId);
  if (!shop) return [];
  return getDb(deps).setMeal.findMany({
    where: { shopId: shop, isHidden: false },
    include: setMealInclude,
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
}

/** Một suất đang hiện của quán; null nếu không có, đã ẩn hoặc thuộc quán khác. */
export async function getShopSetMeal(
  shopId: string,
  setMealId: string,
  deps?: SetMealDeps,
): Promise<SetMealWithItems | null> {
  const shop = cleanId(shopId);
  const id = cleanId(setMealId);
  if (!shop || !id) return null;
  return getDb(deps).setMeal.findFirst({
    where: { id, shopId: shop, isHidden: false },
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

  return runTx(deps, async (tx) => {
    if (!(await allDishesBelongToShop(tx, shop, dishIds))) {
      return fail("mon-khong-hop-le", dishFieldError);
    }
    const setMeal = await tx.setMeal.create({
      data: {
        shopId: shop,
        name,
        priceVnd,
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

  return runTx(deps, async (tx) => {
    // Kiểm tra hết trước khi ghi, để lỗi không bao giờ để lại thay đổi dở dang.
    const existing = await tx.setMeal.findFirst({
      where: { id, shopId: shop, isHidden: false },
      select: { id: true },
    });
    if (!existing) return fail("khong-tim-thay");
    if (!(await allDishesBelongToShop(tx, shop, dishIds))) {
      return fail("mon-khong-hop-le", dishFieldError);
    }

    const { count } = await tx.setMeal.updateMany({
      where: { id, shopId: shop, isHidden: false },
      data: { name, priceVnd },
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

/** Ẩn suất (không xóa): suất mất khỏi danh sách, đơn cũ vẫn giữ nguyên. */
export async function hideSetMeal(
  shopId: string,
  setMealId: string,
  deps?: SetMealDeps,
): Promise<{ ok: true } | SetMealFailure> {
  const shop = cleanId(shopId);
  const id = cleanId(setMealId);
  if (!shop || !id) return fail("khong-tim-thay");
  const { count } = await getDb(deps).setMeal.updateMany({
    where: { id, shopId: shop, isHidden: false },
    data: { isHidden: true },
  });
  if (count === 0) return fail("khong-tim-thay");
  return { ok: true };
}
