/** Client-safe limits for shop dish groups ("nhóm món") and per-tier limits. */
export const DISH_GROUP_NAME_MAX = 30;
export const DISH_GROUP_MAX_PER_SHOP = 10;
/** Số món tối đa của một nhóm / của cả suất: 1–20; để trống = không giới hạn. */
export const DISH_GROUP_LIMIT_MIN = 1;
export const DISH_GROUP_LIMIT_MAX = 20;
/** Nhãn của món không thuộc nhóm nào (Dish.groupId = null). */
export const NO_GROUP_LABEL = "Không tính";
