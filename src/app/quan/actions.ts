"use server";

import { revalidatePath } from "next/cache";
import { SHOP_MEAL_ERROR_MESSAGES, runShopMealAction } from "@/lib/quan/shop-meal";

export interface MealToggleState {
  error: string | null;
  code: string | null;
}

/** Open or close the current meal of the signed-in seller's shop. */
export async function toggleShopMealAction(
  _prev: MealToggleState,
  formData: FormData,
): Promise<MealToggleState> {
  const result = await runShopMealAction({
    intent: formData.get("intent"),
    meal: formData.get("meal"),
  });
  revalidatePath("/quan", "layout");
  if (!result.ok) {
    return { error: SHOP_MEAL_ERROR_MESSAGES[result.code], code: result.code };
  }
  return { error: null, code: null };
}
