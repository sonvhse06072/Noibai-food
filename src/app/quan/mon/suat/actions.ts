"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AuthError, requireSeller } from "@/lib/auth/guards";
import { LOGIN_PATH } from "@/lib/auth/routes";
import {
  createSetMeal,
  hideSetMeal,
  SET_MEAL_ERROR_MESSAGES,
  updateSetMeal,
  type SetMealFieldErrors,
} from "@/lib/quan/set-meals";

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

function readValues(formData: FormData): SetMealFormValues {
  return {
    name: readString(formData, "name"),
    price: readString(formData, "price"),
    dishIds: formData.getAll("dishIds").filter((v): v is string => typeof v === "string"),
  };
}

async function saveSetMeal(
  setMealId: string | null,
  formData: FormData,
): Promise<SetMealFormState> {
  const shopId = await sellerShopIdOrRedirect();
  const values = readValues(formData);
  const input = { name: values.name, price: values.price, dishIds: formData.getAll("dishIds") };

  const result =
    setMealId === null
      ? await createSetMeal(shopId, input)
      : await updateSetMeal(shopId, setMealId, input);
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
