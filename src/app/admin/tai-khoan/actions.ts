"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createSellerAccount,
  resetSellerPassword,
  setSellerAccountLocked,
  type CreateAccountFieldErrors,
  type ResetPasswordFieldErrors,
} from "@/lib/admin/accounts";
import { adminErrorPath } from "@/lib/admin/flash";
import { requireRolePage } from "@/lib/auth/page-guard";

/**
 * Only non-sensitive fields are echoed back on validation error.
 * Passwords are NEVER returned in form state, logged, or placed in URLs.
 */
export interface CreateAccountFormValues {
  shopId: string;
  displayName: string;
  username: string;
}

export interface CreateAccountFormState {
  error: string | null;
  fieldErrors: CreateAccountFieldErrors;
  values: CreateAccountFormValues;
}

export interface ResetPasswordFormState {
  error: string | null;
  fieldErrors: ResetPasswordFieldErrors;
}

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

export async function createSellerAccountAction(
  _prev: CreateAccountFormState,
  formData: FormData,
): Promise<CreateAccountFormState> {
  await requireRolePage("ADMIN");

  const values: CreateAccountFormValues = {
    shopId: readString(formData, "shopId"),
    displayName: readString(formData, "displayName"),
    username: readString(formData, "username"),
  };

  const result = await createSellerAccount({
    shopId: values.shopId,
    displayName: values.displayName,
    username: values.username,
    password: readString(formData, "password"),
    confirmPassword: readString(formData, "confirmPassword"),
  });

  if (!result.ok) {
    return {
      error: result.message,
      fieldErrors: result.fieldErrors,
      values,
    };
  }

  revalidatePath("/admin/tai-khoan");
  redirect("/admin/tai-khoan?tb=created");
}

export async function resetSellerPasswordAction(
  accountId: string,
  _prev: ResetPasswordFormState,
  formData: FormData,
): Promise<ResetPasswordFormState> {
  await requireRolePage("ADMIN");

  const result = await resetSellerPassword(accountId, {
    password: readString(formData, "password"),
    confirmPassword: readString(formData, "confirmPassword"),
  });

  if (!result.ok) {
    return {
      error: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidatePath("/admin/tai-khoan");
  revalidatePath(`/admin/tai-khoan/${accountId}/dat-lai-mat-khau`);
  redirect("/admin/tai-khoan?tb=reset");
}

export async function toggleAccountLockAction(
  formData: FormData,
): Promise<void> {
  await requireRolePage("ADMIN");

  const accountId = readString(formData, "accountId").trim();
  const nextLocked = readString(formData, "nextLocked") === "true";

  if (!accountId) {
    redirect(adminErrorPath("tai-khoan", "khong-tim-thay"));
  }

  const result = await setSellerAccountLocked(accountId, nextLocked);
  revalidatePath("/admin/tai-khoan");

  if (!result.ok) {
    // Lỗi duy nhất của setSellerAccountLocked là không tìm thấy tài khoản.
    redirect(adminErrorPath("tai-khoan", "khong-tim-thay"));
  }

  redirect(`/admin/tai-khoan?tb=${nextLocked ? "locked" : "unlocked"}`);
}
