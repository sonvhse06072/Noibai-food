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
  /** `OrderItem.kind`: "RETAIL" = món lẻ; null/không có = suy như cũ. */
  kind?: "RETAIL" | null;
}

/** Dòng món lẻ (giá theo đơn giá món, không phải suất). */
export function isRetailItem(item: Pick<OrderItemRef, "kind">): boolean {
  return item.kind === "RETAIL";
}

/**
 * Dòng tự chọn: không phải suất mẫu, không phải món lẻ (suất một món, hoặc nhiều
 * món ghép). Dòng cũ (kind null) suy như trước.
 */
export function isCustomItem(item: OrderItemRef): boolean {
  return (
    !isRetailItem(item) &&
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
    !isRetailItem(item) &&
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

/**
 * Dòng thuộc kiểu bán quán không còn dùng: quán chỉ bán món lẻ (ITEM) mà dòng là
 * suất mẫu/suất tự chọn. Quán COMBO vẫn bán món lẻ nên dòng món lẻ không bao giờ
 * thuộc loại này. Dòng như vậy chỉ giảm, bỏ, sửa ghi chú được khi sửa đơn.
 */
export function isRetiredLine(
  saleMode: "ITEM" | "COMBO" | null | undefined,
  item: Pick<OrderItemRef, "kind">,
): boolean {
  return saleMode === "ITEM" && !isRetailItem(item);
}

/** Đơn vị đếm của một dòng đơn: món lẻ đếm "món", còn lại đếm "suất". */
export function itemUnit(item: Pick<OrderItemRef, "kind">): "món" | "suất" {
  return isRetailItem(item) ? "món" : "suất";
}

/**
 * Số lượng đặt theo đơn vị cho thông báo: chỉ suất "N suất", chỉ món lẻ "N món",
 * có cả hai "A suất, B món".
 */
export function formatPortionsAndItems(
  items: ReadonlyArray<{ kind?: "RETAIL" | null; quantity: number }>,
): string {
  let sets = 0;
  let retail = 0;
  for (const i of items) {
    if (isRetailItem(i)) retail += i.quantity;
    else sets += i.quantity;
  }
  if (retail === 0) return `${sets} suất`;
  if (sets === 0) return `${retail} món`;
  return `${sets} suất, ${retail} món`;
}
