import { MealType as DbMealType, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  DEFAULT_MEAL_WINDOWS,
  validateTimeWindow,
  type MealType,
  type MealWindows,
  type TimeWindow,
} from "@/lib/time";

export interface MealWindowDb {
  mealWindow: Pick<PrismaClient["mealWindow"], "findMany" | "upsert">;
}

export interface MealWindowDeps {
  db?: MealWindowDb;
}

export type MealWindowFieldErrors = Partial<Record<MealType, string>>;

export { MEAL_LABELS } from "./meal-windows-labels";

const MEALS: readonly MealType[] = ["lunch", "dinner"];
const HHMM = /^\d{2}:\d{2}$/;

export type SaveMealWindowsResult =
  | { ok: true; windows: MealWindows }
  | { ok: false; message: string; fieldErrors: MealWindowFieldErrors };

export function validateMealWindows(input: MealWindows): MealWindowFieldErrors {
  const errors: MealWindowFieldErrors = {};
  for (const meal of MEALS) {
    const w = input[meal];
    if (!HHMM.test(w.start) || !HHMM.test(w.end)) {
      errors[meal] = "Vui lòng nhập giờ bắt đầu và giờ kết thúc hợp lệ (HH:MM).";
      continue;
    }
    const result = validateTimeWindow(w);
    if (!result.valid) {
      // validateTimeWindow may return an English message for out-of-range values.
      errors[meal] = /^Giờ /.test(result.error ?? "")
        ? result.error
        : "Giờ không hợp lệ. Dùng định dạng 00:00 - 23:59.";
    }
  }
  return errors;
}

export async function getMealWindows(
  deps?: MealWindowDeps,
): Promise<MealWindows> {
  const db = deps?.db ?? prisma;
  const rows = await db.mealWindow.findMany();
  const result: MealWindows = {
    lunch: { ...DEFAULT_MEAL_WINDOWS.lunch },
    dinner: { ...DEFAULT_MEAL_WINDOWS.dinner },
  };
  for (const row of rows) {
    const key: MealType = row.mealType === DbMealType.LUNCH ? "lunch" : "dinner";
    result[key] = { start: row.startTime, end: row.endTime };
  }
  return result;
}

export async function saveMealWindows(
  input: MealWindows,
  deps?: MealWindowDeps,
): Promise<SaveMealWindowsResult> {
  const fieldErrors = validateMealWindows(input);
  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      message: "Vui lòng kiểm tra lại các khung giờ.",
      fieldErrors,
    };
  }
  const db = deps?.db ?? prisma;
  const entries: [MealType, DbMealType, TimeWindow][] = [
    ["lunch", DbMealType.LUNCH, input.lunch],
    ["dinner", DbMealType.DINNER, input.dinner],
  ];
  for (const [, mealType, w] of entries) {
    await db.mealWindow.upsert({
      where: { mealType },
      create: { mealType, startTime: w.start, endTime: w.end },
      update: { startTime: w.start, endTime: w.end },
    });
  }
  return {
    ok: true,
    windows: {
      lunch: { ...input.lunch },
      dinner: { ...input.dinner },
    },
  };
}
