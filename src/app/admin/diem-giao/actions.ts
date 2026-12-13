"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRolePage } from "@/lib/auth/page-guard";
import {
  createDeliveryPoint,
  moveDeliveryPointOrder,
  setDeliveryPointHidden,
  updateDeliveryPoint,
  type DeliveryPointFieldErrors,
  type DeliveryPointInput,
} from "@/lib/delivery-points";

export interface DeliveryPointFormValues {
  name: string;
  description: string;
  sortOrder: string;
}

export interface DeliveryPointFormState {
  error: string | null;
  fieldErrors: DeliveryPointFieldErrors;
  values: DeliveryPointFormValues;
}

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function extractFormValues(formData: FormData): DeliveryPointFormValues {
  return {
    name: readString(formData, "name"),
    description: readString(formData, "description"),
    sortOrder: readString(formData, "sortOrder"),
  };
}

function toDeliveryPointInput(
  values: DeliveryPointFormValues,
): DeliveryPointInput {
  return {
    name: values.name,
    description: values.description,
    sortOrder: values.sortOrder,
  };
}

export async function createDeliveryPointAction(
  _prev: DeliveryPointFormState,
  formData: FormData,
): Promise<DeliveryPointFormState> {
  await requireRolePage("ADMIN");
  const values = extractFormValues(formData);
  const result = await createDeliveryPoint(toDeliveryPointInput(values));

  if (!result.ok) {
    return {
      error: result.message,
      fieldErrors: result.fieldErrors,
      values,
    };
  }

  revalidatePath("/admin/diem-giao");
  redirect("/admin/diem-giao");
}

export async function updateDeliveryPointAction(
  id: string,
  _prev: DeliveryPointFormState,
  formData: FormData,
): Promise<DeliveryPointFormState> {
  await requireRolePage("ADMIN");
  const values = extractFormValues(formData);
  const result = await updateDeliveryPoint(id, toDeliveryPointInput(values));

  if (!result.ok) {
    return {
      error: result.message,
      fieldErrors: result.fieldErrors,
      values,
    };
  }

  revalidatePath("/admin/diem-giao");
  revalidatePath(`/admin/diem-giao/${id}/sua`);
  redirect("/admin/diem-giao");
}

export async function toggleDeliveryPointHiddenAction(
  formData: FormData,
): Promise<void> {
  await requireRolePage("ADMIN");
  const pointId = readString(formData, "pointId").trim();
  const nextHidden = readString(formData, "nextHidden") === "true";

  if (!pointId) {
    redirect(
      `/admin/diem-giao?loi=${encodeURIComponent("Không tìm thấy điểm giao.")}`,
    );
  }

  const result = await setDeliveryPointHidden(pointId, nextHidden);
  revalidatePath("/admin/diem-giao");
  revalidatePath(`/admin/diem-giao/${pointId}/sua`);

  if (!result.ok) {
    redirect(`/admin/diem-giao?loi=${encodeURIComponent(result.message)}`);
  }

  redirect("/admin/diem-giao");
}

export async function moveDeliveryPointAction(
  formData: FormData,
): Promise<void> {
  await requireRolePage("ADMIN");
  const pointId = readString(formData, "pointId").trim();
  const rawDirection = readString(formData, "direction").trim();

  if (!pointId || (rawDirection !== "up" && rawDirection !== "down")) {
    redirect(
      `/admin/diem-giao?loi=${encodeURIComponent("Yêu cầu đổi thứ tự không hợp lệ.")}`,
    );
  }

  const result = await moveDeliveryPointOrder(pointId, rawDirection);
  revalidatePath("/admin/diem-giao");

  if (!result.ok) {
    redirect(`/admin/diem-giao?loi=${encodeURIComponent(result.message)}`);
  }

  redirect("/admin/diem-giao");
}
