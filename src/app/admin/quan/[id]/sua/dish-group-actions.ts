"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createDishGroup,
  deleteDishGroup,
  renameDishGroup,
  saveShopTierLimit,
} from "@/lib/admin/dish-groups";
import { AuthError, requireAdmin } from "@/lib/auth/guards";
import { LOGIN_PATH } from "@/lib/auth/routes";

/**
 * Nhóm món và giới hạn theo mức giá: chỉ quản trị viên (kiểm tra ở server,
 * không tin client). Tài khoản quán hoặc chưa đăng nhập bị chuyển về đăng nhập
 * và không ghi gì.
 */
async function requireAdminOrRedirect(): Promise<void> {
  try {
    await requireAdmin();
  } catch (err) {
    if (err instanceof AuthError) redirect(LOGIN_PATH);
    throw err;
  }
}

export interface DishGroupFormState {
  /** Tăng sau mỗi lần gửi thành công để form nạp lại giá trị. */
  version: number;
  error: string | null;
  success: string | null;
  fieldErrors: Record<string, string>;
  name: string;
}

export interface DeleteDishGroupState {
  error: string | null;
}

export interface TierLimitFormState {
  version: number;
  error: string | null;
  success: string | null;
  fieldErrors: Record<string, string>;
  maxTotal: string;
  groupMax: Record<string, string>;
}

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function nextVersion(prev: { version?: unknown } | undefined): number {
  return (typeof prev?.version === "number" ? prev.version : 0) + 1;
}

function revalidateShop(shopId: string) {
  revalidatePath(`/admin/quan/${shopId}/sua`);
  revalidatePath("/quan/mon");
}

export async function createDishGroupAction(
  prev: DishGroupFormState,
  formData: FormData,
): Promise<DishGroupFormState> {
  await requireAdminOrRedirect();
  const shopId = readString(formData, "shopId");
  const name = readString(formData, "name");
  const version = nextVersion(prev);
  const result = await createDishGroup(shopId, { name });
  if (!result.ok) {
    return { version, error: result.message, success: null, fieldErrors: result.fieldErrors, name };
  }
  revalidateShop(shopId);
  return { version, error: null, success: `Đã thêm nhóm "${result.group.name}".`, fieldErrors: {}, name: "" };
}

export async function renameDishGroupAction(
  prev: DishGroupFormState,
  formData: FormData,
): Promise<DishGroupFormState> {
  await requireAdminOrRedirect();
  const shopId = readString(formData, "shopId");
  const name = readString(formData, "name");
  const version = nextVersion(prev);
  const result = await renameDishGroup(shopId, readString(formData, "groupId"), { name });
  if (!result.ok) {
    return { version, error: result.message, success: null, fieldErrors: result.fieldErrors, name };
  }
  revalidateShop(shopId);
  return { version, error: null, success: "Đã lưu tên nhóm.", fieldErrors: {}, name: result.group.name };
}

export async function deleteDishGroupAction(
  _prev: DeleteDishGroupState,
  formData: FormData,
): Promise<DeleteDishGroupState> {
  await requireAdminOrRedirect();
  const shopId = readString(formData, "shopId");
  const result = await deleteDishGroup(shopId, readString(formData, "groupId"));
  if (!result.ok) return { error: result.message };
  revalidateShop(shopId);
  return { error: null };
}

const GROUP_FIELD_PREFIX = "group:";

export async function saveTierLimitAction(
  prev: TierLimitFormState,
  formData: FormData,
): Promise<TierLimitFormState> {
  await requireAdminOrRedirect();
  const shopId = readString(formData, "shopId");
  const maxTotal = readString(formData, "maxTotal");
  const groupMax: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (key.startsWith(GROUP_FIELD_PREFIX) && typeof value === "string") {
      groupMax[key.slice(GROUP_FIELD_PREFIX.length)] = value;
    }
  }
  const version = nextVersion(prev);
  const result = await saveShopTierLimit(shopId, readString(formData, "priceTierId"), {
    maxTotal,
    groupMax,
  });
  if (!result.ok) {
    return { version, error: result.message, success: null, fieldErrors: result.fieldErrors, maxTotal, groupMax };
  }
  revalidateShop(shopId);
  return {
    version,
    error: null,
    success: "Đã lưu giới hạn.",
    fieldErrors: {},
    maxTotal: result.limit.maxTotal === null ? "" : String(result.limit.maxTotal),
    groupMax: Object.fromEntries(
      Object.entries(groupMax).map(([id]) => [
        id,
        result.limit.groupMax[id] === undefined ? "" : String(result.limit.groupMax[id]),
      ]),
    ),
  };
}
