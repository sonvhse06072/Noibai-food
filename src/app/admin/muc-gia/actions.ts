"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createPriceTier,
  hidePriceTier,
  updatePriceTier,
  type AdminPriceTierFieldErrors,
} from "@/lib/admin/price-tiers";
import { AuthError, requireAdmin } from "@/lib/auth/guards";
import { LOGIN_PATH } from "@/lib/auth/routes";

export interface PriceTierValues {
  priceVnd: string;
  sortOrder: string;
}

export interface AdminPriceTierFormState {
  /** Tăng sau mỗi lần gửi thành công để form nạp lại giá trị. */
  version: number;
  error: string | null;
  success: string | null;
  fieldErrors: AdminPriceTierFieldErrors;
  values: PriceTierValues;
}

export interface HidePriceTierState {
  error: string | null;
}

/** Mọi action ở đây chỉ dành cho quản trị viên (kiểm tra ở server, không tin client). */
async function requireAdminOrRedirect(): Promise<void> {
  try {
    await requireAdmin();
  } catch (err) {
    if (err instanceof AuthError) redirect(LOGIN_PATH);
    throw err;
  }
}

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function readValues(formData: FormData): PriceTierValues {
  return { priceVnd: readString(formData, "priceVnd"), sortOrder: readString(formData, "sortOrder") };
}

function revalidateTierPages() {
  revalidatePath("/admin/muc-gia");
  revalidatePath("/quan/mon/gia");
}

export async function createPriceTierAction(
  prev: AdminPriceTierFormState,
  formData: FormData,
): Promise<AdminPriceTierFormState> {
  await requireAdminOrRedirect();
  const values = readValues(formData);
  const version = (typeof prev?.version === "number" ? prev.version : 0) + 1;
  const result = await createPriceTier(values);
  if (!result.ok) {
    return { version, error: result.message, success: null, fieldErrors: result.fieldErrors, values };
  }
  revalidateTierPages();
  return {
    version,
    error: null,
    success: result.revived ? "Đã hiện lại mức giá đã ẩn." : "Đã thêm mức giá.",
    fieldErrors: {},
    values: { priceVnd: "", sortOrder: "" },
  };
}

/**
 * Sửa một mức: chỉ đổi thứ tự. Form không có ô giá; nếu request vẫn gửi
 * `priceVnd` khác giá hiện tại thì server từ chối.
 */
export async function updatePriceTierAction(
  prev: AdminPriceTierFormState,
  formData: FormData,
): Promise<AdminPriceTierFormState> {
  await requireAdminOrRedirect();
  const values = readValues(formData);
  const version = (typeof prev?.version === "number" ? prev.version : 0) + 1;
  const result = await updatePriceTier(readString(formData, "tierId"), {
    priceVnd: formData.has("priceVnd") ? values.priceVnd : undefined,
    sortOrder: values.sortOrder,
  });
  if (!result.ok) {
    return { version, error: result.message, success: null, fieldErrors: result.fieldErrors, values };
  }
  revalidateTierPages();
  return {
    version,
    error: null,
    success: "Đã lưu thứ tự.",
    fieldErrors: {},
    values: { priceVnd: String(result.tier.priceVnd), sortOrder: String(result.tier.sortOrder) },
  };
}

export async function hidePriceTierAction(
  _prev: HidePriceTierState,
  formData: FormData,
): Promise<HidePriceTierState> {
  await requireAdminOrRedirect();
  const result = await hidePriceTier(readString(formData, "tierId"));
  if (!result.ok) return { error: result.message };
  revalidateTierPages();
  return { error: null };
}
