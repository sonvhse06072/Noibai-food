"use server";

import { revalidatePath } from "next/cache";
import {
  saveMealWindows,
  type MealWindowFieldErrors,
} from "@/lib/admin/meal-windows";
import { requireRolePage } from "@/lib/auth/page-guard";
import type { MealWindows } from "@/lib/time";

export interface MealWindowFormState {
  error: string | null;
  success: boolean;
  fieldErrors: MealWindowFieldErrors;
  values: MealWindows;
}

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export async function saveMealWindowsAction(
  _prev: MealWindowFormState,
  formData: FormData,
): Promise<MealWindowFormState> {
  await requireRolePage("ADMIN");

  const values: MealWindows = {
    lunch: {
      start: readString(formData, "lunchStart"),
      end: readString(formData, "lunchEnd"),
    },
    dinner: {
      start: readString(formData, "dinnerStart"),
      end: readString(formData, "dinnerEnd"),
    },
  };

  const result = await saveMealWindows(values);
  if (!result.ok) {
    return {
      error: result.message,
      success: false,
      fieldErrors: result.fieldErrors,
      values,
    };
  }

  revalidatePath("/admin/khung-gio");
  return { error: null, success: true, fieldErrors: {}, values: result.windows };
}
