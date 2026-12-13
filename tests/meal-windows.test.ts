import { describe, expect, it } from "vitest";
import {
  getMealWindows,
  saveMealWindows,
  validateMealWindows,
  type MealWindowDb,
} from "@/lib/admin/meal-windows";
import { DEFAULT_MEAL_WINDOWS } from "@/lib/time";

function fakeDb() {
  const rows = new Map<string, { mealType: string; startTime: string; endTime: string }>();
  const db = {
    mealWindow: {
      async findMany() {
        return [...rows.values()];
      },
      async upsert({
        where,
        create,
        update,
      }: {
        where: { mealType: string };
        create: { mealType: string; startTime: string; endTime: string };
        update: Partial<{ startTime: string; endTime: string }>;
      }) {
        const cur = rows.get(where.mealType);
        const next = cur ? { ...cur, ...update } : { ...create };
        rows.set(where.mealType, next);
        return next;
      },
    },
  } as unknown as MealWindowDb;
  return { db, rows };
}

const ok = {
  lunch: { start: "10:00", end: "13:30" },
  dinner: { start: "16:00", end: "20:00" },
};

describe("meal windows", () => {
  it("từ chối bắt đầu >= kết thúc", () => {
    expect(
      validateMealWindows({ ...ok, lunch: { start: "14:00", end: "10:00" } }).lunch,
    ).toBe("Giờ bắt đầu phải nhỏ hơn giờ kết thúc.");
    expect(
      validateMealWindows({ ...ok, dinner: { start: "18:00", end: "18:00" } }).dinner,
    ).toBeTruthy();
  });

  it("từ chối giờ sai định dạng bằng tiếng Việt", () => {
    const e = validateMealWindows({ ...ok, lunch: { start: "", end: "25:00" } });
    expect(e.lunch).toMatch(/giờ/i);
    const e2 = validateMealWindows({ ...ok, lunch: { start: "10:00", end: "25:00" } });
    expect(e2.lunch).toBe("Giờ không hợp lệ. Dùng định dạng 00:00 - 23:59.");
  });

  it("không ghi DB khi không hợp lệ", async () => {
    const { db, rows } = fakeDb();
    const r = await saveMealWindows({ ...ok, lunch: { start: "14:00", end: "10:00" } }, { db });
    expect(r.ok).toBe(false);
    expect(rows.size).toBe(0);
  });

  it("lưu và đọc lại; mặc định khi chưa có", async () => {
    const { db } = fakeDb();
    expect(await getMealWindows({ db })).toEqual(DEFAULT_MEAL_WINDOWS);
    const r = await saveMealWindows(ok, { db });
    expect(r.ok).toBe(true);
    expect(await getMealWindows({ db })).toEqual(ok);
  });

  it("từ chối khung trưa và tối chồng nhau, không ghi DB", async () => {
    const overlap = {
      lunch: { start: "10:00", end: "15:00" },
      dinner: { start: "14:00", end: "20:00" },
    };
    expect(validateMealWindows(overlap).dinner).toBe(
      "Khung giờ bữa trưa và bữa tối không được chồng nhau.",
    );
    const { db, rows } = fakeDb();
    const r = await saveMealWindows(overlap, { db });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("MEAL_WINDOWS_OVERLAP");
    expect(rows.size).toBe(0);
  });

  it("kết thúc trưa = bắt đầu tối là không chồng (nửa mở), lưu bình thường", async () => {
    const touching = {
      lunch: { start: "10:00", end: "15:00" },
      dinner: { start: "15:00", end: "20:00" },
    };
    expect(validateMealWindows(touching)).toEqual({});
    const { db } = fakeDb();
    expect((await saveMealWindows(touching, { db })).ok).toBe(true);
  });

  it("bữa tối nằm trước bữa trưa mà chồng nhau vẫn bị chặn", () => {
    const e = validateMealWindows({
      lunch: { start: "16:00", end: "18:00" },
      dinner: { start: "10:00", end: "17:00" },
    });
    expect(e.dinner).toBeTruthy();
  });
});
