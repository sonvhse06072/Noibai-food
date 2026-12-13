// Hằng số và hàm thuần dùng được cả ở client component (không import prisma).

export const DISH_NAME_MAX = 120;
export const DISH_DESCRIPTION_MAX = 300;
export const DISH_PRICE_MAX = 10_000_000;

export function formatPriceVnd(value: number): string {
  return `${value.toLocaleString("vi-VN")} đ`;
}
