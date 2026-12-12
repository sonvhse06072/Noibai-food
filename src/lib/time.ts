export const VN_TIMEZONE = "Asia/Ho_Chi_Minh";

export type MealType = "lunch" | "dinner";

export interface TimeWindow {
  /** Start time in 24-hour "HH:MM" format (00:00 - 23:59). */
  start: string;
  /** End time in 24-hour "HH:MM" format (00:00 - 23:59). */
  end: string;
}

export type MealWindows = Record<MealType, TimeWindow>;

export interface VnDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export interface TimeWindowValidationResult {
  valid: boolean;
  error?: string;
}

export interface ValidateTimeWindowOptions {
  /** Allow windows that cross midnight (start > end), e.g. 22:00 -> 02:00. */
  allowOvernight?: boolean;
}

export const DEFAULT_MEAL_WINDOWS: MealWindows = {
  lunch: { start: "09:00", end: "14:00" },
  dinner: { start: "15:00", end: "21:00" },
};

const TIME_PATTERN = /^(\d{2}):(\d{2})$/;

const vnDateTimeFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: VN_TIMEZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/**
 * Extracts date and time components in Asia/Ho_Chi_Minh regardless of host TZ.
 */
export function getVnDateTimeParts(now: Date = new Date()): VnDateTimeParts {
  const parts = vnDateTimeFormatter.formatToParts(now);
  const map: Record<string, number> = {};

  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = Number.parseInt(part.value, 10);
    }
  }

  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour,
    minute: map.minute,
    second: map.second,
  };
}

/**
 * Returns the current date string ("YYYY-MM-DD") in Asia/Ho_Chi_Minh.
 */
export function getVnDate(now: Date = new Date()): string {
  const { year, month, day } = getVnDateTimeParts(now);
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

/**
 * Parses an "HH:MM" 24-hour time string into minutes since 00:00 (0..1439).
 */
export function parseTimeToMinutes(time: string): number {
  const match = TIME_PATTERN.exec(time);
  if (!match) {
    throw new Error(`Invalid time format "${time}". Expected "HH:MM".`);
  }

  const hours = Number.parseInt(match[1], 10);
  const minutes = Number.parseInt(match[2], 10);

  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error(`Time out of range "${time}". Expected 00:00 - 23:59.`);
  }

  return hours * 60 + minutes;
}

/**
 * Validates a time window. By default rejects start >= end.
 * When `allowOvernight` is true, only rejects start === end.
 */
export function validateTimeWindow(
  window: TimeWindow,
  options: ValidateTimeWindowOptions = {},
): TimeWindowValidationResult {
  let startMinutes: number;
  let endMinutes: number;

  try {
    startMinutes = parseTimeToMinutes(window.start);
    endMinutes = parseTimeToMinutes(window.end);
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : "Invalid time window",
    };
  }

  if (startMinutes === endMinutes) {
    return {
      valid: false,
      error: "Giờ bắt đầu không được trùng giờ kết thúc.",
    };
  }

  if (!options.allowOvernight && startMinutes > endMinutes) {
    return {
      valid: false,
      error: "Giờ bắt đầu phải nhỏ hơn giờ kết thúc.",
    };
  }

  return { valid: true };
}

/**
 * Checks whether `now` (in Asia/Ho_Chi_Minh) falls within `window` using half-open [start, end) semantics.
 * Supports overnight windows where start > end (e.g. 22:00 -> 02:00).
 */
export function isTimeInWindow(now: Date, window: TimeWindow): boolean {
  const startMinutes = parseTimeToMinutes(window.start);
  const endMinutes = parseTimeToMinutes(window.end);

  if (startMinutes === endMinutes) {
    return false;
  }

  const { hour, minute } = getVnDateTimeParts(now);
  const currentMinutes = hour * 60 + minute;

  if (startMinutes < endMinutes) {
    return currentMinutes >= startMinutes && currentMinutes < endMinutes;
  }

  // Overnight window crossing 00:00 (e.g. 22:00 -> 02:00)
  return currentMinutes >= startMinutes || currentMinutes < endMinutes;
}

/**
 * Returns the active meal ("lunch" | "dinner") for `now` in Asia/Ho_Chi_Minh, or null if outside all windows.
 */
export function getCurrentMeal(
  now: Date = new Date(),
  windows: MealWindows = DEFAULT_MEAL_WINDOWS,
): MealType | null {
  if (isTimeInWindow(now, windows.lunch)) {
    return "lunch";
  }
  if (isTimeInWindow(now, windows.dinner)) {
    return "dinner";
  }
  return null;
}

/**
 * Returns which meal's open button should be shown at `now` according to `windows`.
 * Supports overnight windows crossing 00:00.
 */
export function activeMealForOpenButton(
  now: Date,
  windows: MealWindows,
): MealType | null {
  return getCurrentMeal(now, windows);
}
