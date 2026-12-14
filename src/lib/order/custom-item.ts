/** Tiền tố tên của suất tự chọn nhiều món (do `placeOrder` ghi vào `itemName`). */
export const CUSTOM_PREFIX = "Suất tự chọn: ";

/**
 * Suất tự chọn đặt trước khi đơn lưu id từng món: không kiểm được còn bán nên
 * không tăng được (giảm, bỏ, đổi tên, đổi ghi chú vẫn được).
 */
export const CUSTOM_NOT_INCREASABLE_MESSAGE = "Suất này không tăng được, vui lòng đặt thêm đơn mới";

export interface OrderItemRef {
  setMealId: string | null;
  dishId: string | null;
  itemName: string;
  customDishIds: string[];
}

/** Dòng tự chọn: không phải suất mẫu (một món lẻ, hoặc nhiều món ghép). */
export function isCustomItem(item: OrderItemRef): boolean {
  return (
    item.setMealId === null &&
    (item.customDishIds.length > 0 || item.dishId !== null || item.itemName.startsWith(CUSTOM_PREFIX))
  );
}

/**
 * Dòng tự chọn nhiều món đặt trước khi có `customDishIds`: không còn biết id
 * từng món nên không kiểm được còn bán, vì vậy không cho tăng suất.
 */
export function isLegacyCustomItem(item: OrderItemRef): boolean {
  return (
    item.setMealId === null &&
    item.dishId === null &&
    item.customDishIds.length === 0 &&
    item.itemName.startsWith(CUSTOM_PREFIX)
  );
}

/** Id các món cần kiểm còn bán khi tăng một dòng tự chọn; null nếu không biết. */
export function customDishIdsOf(item: OrderItemRef): string[] | null {
  if (item.customDishIds.length > 0) return item.customDishIds;
  if (item.dishId) return [item.dishId];
  return null;
}
