"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AuthError, requireSeller } from "@/lib/auth/guards";
import { LOGIN_PATH } from "@/lib/auth/routes";
import { redirectUnlessComboShop } from "@/lib/quan/sale-mode";
import { listShopPriceTiers } from "@/lib/quan/price-tiers";
import {
  createSetMeal,
  getShopSetMeal,
  hideSetMeal,
  SET_MEAL_ERROR_MESSAGES,
  unhideSetMeal,
  updateSetMeal,
  validateSetMealInput,
  type SetMealFieldErrors,
} from "@/lib/quan/set-meals";
import { saveUploadedImage } from "@/lib/upload";

const LIST_PATH = "/quan/mon/suat";

export interface SetMealFormValues {
  name: string;
  price: string;
  dishIds: string[];
}

export interface SetMealFormState {
  error: string | null;
  fieldErrors: SetMealFieldErrors;
  values: SetMealFormValues;
}

/** shopId luôn lấy từ phiên, không bao giờ từ dữ liệu client gửi lên. */
async function sellerShopIdOrRedirect(): Promise<string> {
  let shopId: string;
  try {
    shopId = (await requireSeller()).user.shopId;
  } catch (err) {
    if (err instanceof AuthError) redirect(LOGIN_PATH);
    throw err;
  }
  // Quán bán món lẻ không dùng suất mẫu / mức giá.
  await redirectUnlessComboShop(shopId);
  return shopId;
}

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function readValues(formData: FormData): SetMealFormValues {
  return {
    name: readString(formData, "name"),
    price: readString(formData, "price"),
    dishIds: formData.getAll("dishIds").filter((v): v is string => typeof v === "string"),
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

async function saveSetMeal(
  setMealId: string | null,
  formData: FormData,
): Promise<SetMealFormState> {
  const shopId = await sellerShopIdOrRedirect();
  const values = readValues(formData);
  const input = { name: values.name, price: values.price, dishIds: formData.getAll("dishIds") };

  // Kiểm tra trước khi lưu ảnh để không để lại file thừa. Thư viện vẫn kiểm
  // tra lại mọi điều kiện trong transaction.
  if (setMealId !== null && !(await getShopSetMeal(shopId, setMealId))) {
    return { error: SET_MEAL_ERROR_MESSAGES["khong-tim-thay"], fieldErrors: {}, values };
  }
  const checked = validateSetMealInput(input);
  if (!checked.ok) {
    return { error: checked.message, fieldErrors: checked.fieldErrors, values };
  }
  const tiers = await listShopPriceTiers(shopId);
  if (!tiers.some((t) => t.priceVnd === checked.data.priceVnd)) {
    const message = SET_MEAL_ERROR_MESSAGES["gia-khong-thuoc-muc"];
    return { error: message, fieldErrors: { priceVnd: message }, values };
  }

  const image = await saveOptionalImage(formData);
  if (!image.ok) {
    return {
      error: SET_MEAL_ERROR_MESSAGES["anh-khong-hop-le"],
      fieldErrors: { image: image.message },
      values,
    };
  }

  const withImage = { ...input, imageName: image.name };
  const result =
    setMealId === null
      ? await createSetMeal(shopId, withImage)
      : await updateSetMeal(shopId, setMealId, withImage);
  if (!result.ok) {
    return { error: result.message, fieldErrors: result.fieldErrors, values };
  }

  revalidatePath(LIST_PATH);
  redirect(LIST_PATH);
}

export async function createSetMealAction(
  _prev: SetMealFormState,
  formData: FormData,
): Promise<SetMealFormState> {
  return saveSetMeal(null, formData);
}

export async function updateSetMealAction(
  setMealId: string,
  _prev: SetMealFormState,
  formData: FormData,
): Promise<SetMealFormState> {
  if (typeof setMealId !== "string" || setMealId.trim() === "") {
    await sellerShopIdOrRedirect();
    return {
      error: SET_MEAL_ERROR_MESSAGES["khong-tim-thay"],
      fieldErrors: {},
      values: readValues(formData),
    };
  }
  return saveSetMeal(setMealId, formData);
}

export async function hideSetMealAction(formData: FormData): Promise<void> {
  const shopId = await sellerShopIdOrRedirect();
  const result = await hideSetMeal(shopId, readString(formData, "setMealId"));
  revalidatePath(LIST_PATH);
  if (!result.ok) redirect(`${LIST_PATH}?loi=${result.code}`);
  redirect(LIST_PATH);
}

/** Hiện lại suất đã ẩn: chỉ suất của quán trong phiên. */
export async function unhideSetMealAction(formData: FormData): Promise<void> {
  const shopId = await sellerShopIdOrRedirect();
  const result = await unhideSetMeal(shopId, readString(formData, "setMealId"));
  revalidatePath(LIST_PATH);
  if (!result.ok) redirect(`${LIST_PATH}?loi=${result.code}`);
  redirect(LIST_PATH);
}
