import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activeMealForOpenButton,
  getCurrentMeal,
  getVnDate,
  getVnDateTimeParts,
  validateTimeWindow,
  type MealWindows,
} from "@/lib/time";

function vnIso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0,
): Date {
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  const hh = String(hour).padStart(2, "0");
  const min = String(minute).padStart(2, "0");
  const ss = String(second).padStart(2, "0");
  return new Date(`${year}-${mm}-${dd}T${hh}:${min}:${ss}+07:00`);
}

describe("time utilities (Asia/Ho_Chi_Minh)", () => {
  const originalTz = process.env.TZ;

  beforeAll(() => {
    process.env.TZ = "UTC";
  });

  afterAll(() => {
    if (originalTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTz;
    }
  });

  it("computes VN date and time accurately when machine TZ is UTC", () => {
    // 16:59:59 UTC is 23:59:59 VN on the same day
    const beforeMidnightVn = new Date("2026-12-12T16:59:59.000Z");
    expect(getVnDate(beforeMidnightVn)).toBe("2026-12-12");
    expect(getVnDateTimeParts(beforeMidnightVn)).toMatchObject({
      year: 2026,
      month: 12,
      day: 12,
      hour: 23,
      minute: 59,
      second: 59,
    });

    // 17:00:00 UTC is 00:00:00 VN on the next day
    const atMidnightVn = new Date("2026-12-12T17:00:00.000Z");
    expect(getVnDate(atMidnightVn)).toBe("2026-12-13");
    expect(getVnDateTimeParts(atMidnightVn)).toMatchObject({
      year: 2026,
      month: 12,
      day: 13,
      hour: 0,
      minute: 0,
      second: 0,
    });
  });

  it("detects current meal according to VN time", () => {
    expect(getCurrentMeal(vnIso(2026, 12, 12, 11, 30))).toBe("lunch");
    expect(getCurrentMeal(vnIso(2026, 12, 12, 18, 0))).toBe("dinner");
    expect(getCurrentMeal(vnIso(2026, 12, 12, 8, 59))).toBeNull();
    expect(getCurrentMeal(vnIso(2026, 12, 12, 14, 30))).toBeNull();
    expect(getCurrentMeal(vnIso(2026, 12, 12, 21, 0))).toBeNull();
  });

  it("handles exact start and end boundary times for activeMealForOpenButton", () => {
    const windows: MealWindows = {
      lunch: { start: "10:00", end: "13:30" },
      dinner: { start: "16:30", end: "20:00" },
    };

    // Lunch boundaries [10:00, 13:30)
    expect(activeMealForOpenButton(vnIso(2026, 12, 12, 9, 59, 59), windows)).toBeNull();
    expect(activeMealForOpenButton(vnIso(2026, 12, 12, 10, 0, 0), windows)).toBe("lunch");
    expect(activeMealForOpenButton(vnIso(2026, 12, 12, 13, 29, 59), windows)).toBe("lunch");
    expect(activeMealForOpenButton(vnIso(2026, 12, 12, 13, 30, 0), windows)).toBeNull();

    // Dinner boundaries [16:30, 20:00)
    expect(activeMealForOpenButton(vnIso(2026, 12, 12, 16, 29, 59), windows)).toBeNull();
    expect(activeMealForOpenButton(vnIso(2026, 12, 12, 16, 30, 0), windows)).toBe("dinner");
    expect(activeMealForOpenButton(vnIso(2026, 12, 12, 19, 59, 59), windows)).toBe("dinner");
    expect(activeMealForOpenButton(vnIso(2026, 12, 12, 20, 0, 0), windows)).toBeNull();
  });

  it("supports overnight windows crossing 00:00 in activeMealForOpenButton", () => {
    const windows: MealWindows = {
      lunch: { start: "09:00", end: "13:00" },
      dinner: { start: "22:00", end: "02:00" },
    };

    expect(activeMealForOpenButton(vnIso(2026, 12, 12, 21, 59, 59), windows)).toBeNull();
    expect(activeMealForOpenButton(vnIso(2026, 12, 12, 22, 0, 0), windows)).toBe("dinner");
    expect(activeMealForOpenButton(vnIso(2026, 12, 12, 23, 59, 59), windows)).toBe("dinner");
    expect(activeMealForOpenButton(vnIso(2026, 12, 13, 0, 0, 0), windows)).toBe("dinner");
    expect(activeMealForOpenButton(vnIso(2026, 12, 13, 1, 59, 59), windows)).toBe("dinner");
    expect(activeMealForOpenButton(vnIso(2026, 12, 13, 2, 0, 0), windows)).toBeNull();
  });

  it("rejects time windows where start >= end", () => {
    expect(validateTimeWindow({ start: "12:00", end: "12:00" }).valid).toBe(false);
    expect(validateTimeWindow({ start: "14:00", end: "11:00" }).valid).toBe(false);
    expect(validateTimeWindow({ start: "22:00", end: "02:00" }).valid).toBe(false);

    // Valid standard window
    expect(validateTimeWindow({ start: "09:00", end: "14:00" })).toEqual({ valid: true });

    // Overnight option allows start > end, but still rejects start === end
    expect(
      validateTimeWindow({ start: "22:00", end: "02:00" }, { allowOvernight: true }),
    ).toEqual({ valid: true });
    expect(
      validateTimeWindow({ start: "22:00", end: "22:00" }, { allowOvernight: true }).valid,
    ).toBe(false);

    // Invalid time strings
    expect(validateTimeWindow({ start: "25:00", end: "26:00" }).valid).toBe(false);
    expect(validateTimeWindow({ start: "9:00", end: "14:00" }).valid).toBe(false);
  });
});
