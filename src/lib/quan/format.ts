// Hằng số và hàm thuần dùng được cả ở client component (không import prisma).

export const DISH_NAME_MAX = 120;
export const DISH_DESCRIPTION_MAX = 300;

/** Khoảng trắng không ngắt (U+00A0): giá "45.000 đ" không bị tách dòng giữa số và "đ". */
export const NBSP = "\u00A0";

export function formatPriceVnd(value: number): string {
  return `${value.toLocaleString("vi-VN")}${NBSP}đ`;
}

/**
 * Tên người đặt hiện một lần ở đầu đơn khi mọi dòng cùng một tên (so khớp sau khi
 * gộp khoảng trắng); trả về null khi đơn có nhiều tên hoặc dòng thiếu tên.
 */
export function sharedOrdererName(
  items: ReadonlyArray<{ ordererName?: string | null }>,
): string | null {
  if (items.length === 0) return null;
  const norm = (n: string | null | undefined) => (n ?? "").trim().replace(/\s+/g, " ");
  const first = norm(items[0].ordererName);
  if (!first) return null;
  return items.every((i) => norm(i.ordererName) === first) ? first : null;
}

export const SET_MEAL_NAME_MAX = 120;
export const SET_MEAL_MAX_DISHES = 20;

/** Món trong suất như hàm `isSetMealOrderable` cần: chỉ hai cờ trạng thái. */
export interface SetMealDishState {
  isAvailable: boolean;
  isHidden: boolean;
}

export interface SetMealOrderableInput {
  isHidden: boolean;
  items: ReadonlyArray<{ dish: SetMealDishState | null }>;
}

/**
 * Suất đặt được khi: suất không bị ẩn, có ít nhất một món, và mọi món trong
 * suất đều còn (`isAvailable`) và không bị ẩn. Hàm thuần, dùng được ở client.
 */
export function isSetMealOrderable(setMeal: SetMealOrderableInput): boolean {
  if (setMeal.isHidden) return false;
  if (setMeal.items.length === 0) return false;
  return setMeal.items.every(
    (item) => item.dish !== null && item.dish.isAvailable && !item.dish.isHidden,
  );
}

/** Lý do suất không đặt được, để hiện cho người bán; null nếu đặt được. */
export function setMealBlockReason(setMeal: SetMealOrderableInput): string | null {
  if (setMeal.isHidden) return "Suất đã ẩn";
  if (setMeal.items.length === 0) return "Suất chưa có món";
  if (setMeal.items.some((i) => i.dish === null || i.dish.isHidden)) return "Có món đã ẩn";
  if (setMeal.items.some((i) => i.dish !== null && !i.dish.isAvailable)) return "Có món đã hết";
  return null;
}

/** Mức giá suất của quán: 1–6 mức, mỗi mức 10.000–500.000 đ, bội số của 1.000. */
export const PRICE_TIER_MIN_COUNT = 1;
export const PRICE_TIER_MAX_COUNT = 6;
export const PRICE_TIER_MIN_VND = 10_000;
export const PRICE_TIER_MAX_VND = 500_000;
export const PRICE_TIER_STEP_VND = 1_000;

/** Dòng món lẻ: "3 × Trà đá — 5.000 đ" (đơn giá đã chụp, không ghi đ/suất hay đ/món). */
export function formatRetailLine(quantity: number, name: string, unitPriceVnd: number): string {
  return `${quantity} × ${name} — ${formatPriceVnd(unitPriceVnd)}`;
}

/** Tổng tiền của một dòng (đơn giá đã chụp × số lượng). */
export function lineTotalVnd(quantity: number, unitPriceVnd: number): number {
  return quantity * unitPriceVnd;
}
