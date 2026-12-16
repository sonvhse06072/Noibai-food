"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createShop,
  setShopLocked,
  updateShop,
  type ShopFieldErrors,
  type ShopInput,
} from "@/lib/admin/shops";
import { adminErrorPath } from "@/lib/admin/flash";
import { requireRolePage } from "@/lib/auth/page-guard";

export interface ShopFormValues {
  name: string;
  slug: string;
  description: string;
  imageUrl: string;
  categories: string[];
  saleMode: string;
  phone: string;
  address: string;
}

export interface ShopFormState {
  error: string | null;
  fieldErrors: ShopFieldErrors;
  values: ShopFormValues;
}

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

/**
 * Chosen categories arrive as repeated "categories" fields; text still in the
 * input box ("categoryDraft") when the admin presses save counts as one more.
 */
function readCategories(formData: FormData): string[] {
  const chosen = formData
    .getAll("categories")
    .filter((value): value is string => typeof value === "string");
  const draft = readString(formData, "categoryDraft");
  return draft.trim() ? [...chosen, draft] : chosen;
}

function extractFormValues(formData: FormData): ShopFormValues {
  return {
    name: readString(formData, "name"),
    slug: readString(formData, "slug"),
    description: readString(formData, "description"),
    imageUrl: readString(formData, "imageUrl"),
    categories: readCategories(formData),
    saleMode: readString(formData, "saleMode"),
    phone: readString(formData, "phone"),
    address: readString(formData, "address"),
  };
}

function toShopInput(values: ShopFormValues): ShopInput {
  return {
    name: values.name,
    slug: values.slug,
    description: values.description,
    imageUrl: values.imageUrl,
    categories: values.categories,
    saleMode: values.saleMode,
    phone: values.phone,
    address: values.address,
  };
}

export async function createShopAction(
  _prev: ShopFormState,
  formData: FormData,
): Promise<ShopFormState> {
  await requireRolePage("ADMIN");
  const values = extractFormValues(formData);
  const result = await createShop(toShopInput(values));

  if (!result.ok) {
    return {
      error: result.message,
      fieldErrors: result.fieldErrors,
      values,
    };
  }

  revalidatePath("/admin/quan");
  redirect("/admin/quan");
}

export async function updateShopAction(
  id: string,
  _prev: ShopFormState,
  formData: FormData,
): Promise<ShopFormState> {
  await requireRolePage("ADMIN");
  const values = extractFormValues(formData);
  const result = await updateShop(id, toShopInput(values));

  if (!result.ok) {
    return {
      error: result.message,
      fieldErrors: result.fieldErrors,
      values,
    };
  }

  revalidatePath("/admin/quan");
  revalidatePath(`/admin/quan/${id}/sua`);
  redirect("/admin/quan");
}

export async function toggleShopLockAction(formData: FormData): Promise<void> {
  await requireRolePage("ADMIN");
  const shopId = readString(formData, "shopId").trim();
  const nextLocked = readString(formData, "nextLocked") === "true";

  if (!shopId) {
    redirect(adminErrorPath("quan", "khong-tim-thay"));
  }

  const result = await setShopLocked(shopId, nextLocked);
  revalidatePath("/admin/quan");
  revalidatePath(`/admin/quan/${shopId}/sua`);

  if (!result.ok) {
    // Lỗi duy nhất của setShopLocked là không tìm thấy quán.
    redirect(adminErrorPath("quan", "khong-tim-thay"));
  }

  redirect("/admin/quan");
}
