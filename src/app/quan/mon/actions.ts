"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AuthError, requireSeller } from "@/lib/auth/guards";
import { LOGIN_PATH } from "@/lib/auth/routes";
import {
  checkDishGroup,
  createDish,
  DISH_ERROR_MESSAGES,
  getShopDish,
  hideDish,
  setDishAvailability,
  unhideDish,
  updateDish,
  validateDishInput,
  type DishErrorCode,
  type DishFieldErrors,
} from "@/lib/quan/dishes";
import { getShopSaleMode } from "@/lib/quan/sale-mode";
import { saveUploadedImage } from "@/lib/upload";

export interface DishFormValues {
  name: string;
  description: string;
  unitPrice: string;
  /** Nhóm món đã chọn ("" = Không tính). */
  groupId?: string;
}

export interface DishFormState {
  error: string | null;
  fieldErrors: DishFieldErrors;
  values: DishFormValues;
}

export type DishActionResult =
  | { ok: true; isAvailable: boolean }
  | { ok: false; code: DishErrorCode | "chua-dang-nhap"; message: string };

/** shopId luôn lấy từ phiên, không bao giờ từ dữ liệu client gửi lên. */
async function sellerShopIdOrRedirect(): Promise<string> {
  try {
    const session = await requireSeller();
    return session.user.shopId;
  } catch (err) {
    if (err instanceof AuthError) redirect(LOGIN_PATH);
    throw err;
  }
}

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function readValues(formData: FormData): DishFormValues {
  return {
    name: readString(formData, "name"),
    description: readString(formData, "description"),
    unitPrice: readString(formData, "unitPrice"),
    groupId: readString(formData, "groupId"),
  };
}

/** Lưu ảnh nếu người dùng có chọn; trả lỗi hiển thị được hoặc tên file. */
async function saveOptionalImage(
  formData: FormData,
): Promise<{ ok: true; name: string | null } | { ok: false; message: string }> {
  const file = formData.get("image");
  if (!(file instanceof Blob) || file.size === 0) return { ok: true, name: null };
  const saved = await saveUploadedImage(file);
  if (!saved.ok) return { ok: false, message: saved.message };
  return { ok: true, name: saved.name };
}

type SaveDishMode = { kind: "create" } | { kind: "update"; dishId: string };

async function saveDish(
  mode: SaveDishMode,
  formData: FormData,
): Promise<DishFormState> {
  const shopId = await sellerShopIdOrRedirect();
  const values = readValues(formData);
  const input = {
    name: values.name,
    description: values.description,
    unitPrice: values.unitPrice,
    // Form chỉ có ô nhóm ở quán COMBO; không gửi = giữ nguyên nhóm của món.
    groupId: formData.has("groupId") ? values.groupId : undefined,
  };

  if (mode.kind === "update") {
    // Kiểm tra món tồn tại và thuộc đúng quán trước khi lưu ảnh (món đã ẩn vẫn sửa được).
    const existing = await getShopDish(shopId, mode.dishId);
    if (!existing) {
      return { error: DISH_ERROR_MESSAGES["khong-tim-thay"], fieldErrors: {}, values };
    }
  }

  // Kiểu bán đọc từ DB (không tin client): quán ITEM bắt buộc có đơn giá.
  const saleMode = await getShopSaleMode(shopId);
  if (!saleMode) {
    return { error: DISH_ERROR_MESSAGES["khong-tim-thay"], fieldErrors: {}, values };
  }

  // Kiểm tra dữ liệu trước khi lưu ảnh để không để lại file thừa.
  const checked = validateDishInput(input, saleMode);
  if (!checked.ok) {
    return { error: checked.message, fieldErrors: checked.fieldErrors, values };
  }
  // Nhóm phải thuộc chính quán của phiên.
  const group = await checkDishGroup(shopId, saleMode, input.groupId);
  if (!group.ok) {
    return { error: group.message, fieldErrors: group.fieldErrors, values };
  }

  const image = await saveOptionalImage(formData);
  if (!image.ok) {
    return {
      error: DISH_ERROR_MESSAGES["anh-khong-hop-le"],
      fieldErrors: { image: image.message },
      values,
    };
  }

  const result =
    mode.kind === "update"
      ? await updateDish(shopId, mode.dishId, input, { imageName: image.name })
      : await createDish(shopId, input, { imageName: image.name });
  if (!result.ok) {
    return { error: result.message, fieldErrors: result.fieldErrors, values };
  }

  revalidatePath("/quan/mon");
  redirect("/quan/mon");
}

export async function createDishAction(
  _prev: DishFormState,
  formData: FormData,
): Promise<DishFormState> {
  return saveDish({ kind: "create" }, formData);
}

export async function updateDishAction(
  dishId: string,
  _prev: DishFormState,
  formData: FormData,
): Promise<DishFormState> {
  if (typeof dishId !== "string" || dishId.trim() === "") {
    await sellerShopIdOrRedirect();
    return {
      error: DISH_ERROR_MESSAGES["khong-tim-thay"],
      fieldErrors: {},
      values: readValues(formData),
    };
  }
  return saveDish({ kind: "update", dishId }, formData);
}

/** Báo hết / Làm đầy: gọi từ client, không tải lại trang. */
export async function setDishAvailabilityAction(
  dishId: string,
  isAvailable: boolean,
): Promise<DishActionResult> {
  let shopId: string;
  try {
    shopId = (await requireSeller()).user.shopId;
  } catch (err) {
    if (err instanceof AuthError) {
      return { ok: false, code: "chua-dang-nhap", message: "Phiên đăng nhập đã hết hạn." };
    }
    throw err;
  }
  if (typeof dishId !== "string" || typeof isAvailable !== "boolean") {
    return {
      ok: false,
      code: "du-lieu-khong-hop-le",
      message: DISH_ERROR_MESSAGES["du-lieu-khong-hop-le"],
    };
  }
  const result = await setDishAvailability(shopId, dishId, isAvailable);
  if (!result.ok) return { ok: false, code: result.code, message: result.message };
  return { ok: true, isAvailable: result.dish.isAvailable };
}

export async function hideDishAction(formData: FormData): Promise<void> {
  const shopId = await sellerShopIdOrRedirect();
  const result = await hideDish(shopId, readString(formData, "dishId"));
  revalidatePath("/quan/mon");
  if (!result.ok) redirect(`/quan/mon?loi=${result.code}`);
  redirect("/quan/mon");
}

/** Hiện lại món đã ẩn: chỉ món của quán trong phiên. */
export async function unhideDishAction(formData: FormData): Promise<void> {
  const shopId = await sellerShopIdOrRedirect();
  const result = await unhideDish(shopId, readString(formData, "dishId"));
  revalidatePath("/quan/mon");
  if (!result.ok) redirect(`/quan/mon?loi=${result.code}`);
  redirect("/quan/mon");
}
