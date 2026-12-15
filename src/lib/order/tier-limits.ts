// Kiểm giới hạn chọn món của suất tự chọn theo mức giá. Hàm thuần: không import
// prisma, dùng được ở client component (giỏ, form chọn món) và ở server
// (`placeOrder`, `amendOrder`).

import { formatPriceVnd } from "@/lib/quan/format";

/** Giới hạn của một mức giá ở một quán. Mức chưa cấu hình = `null` (không giới hạn). */
export interface TierLimitRule {
  /** Tổng số món tối đa (chỉ đếm món thuộc nhóm); null = không giới hạn tổng. */
  maxTotal: number | null;
  /** groupId → số món tối đa; nhóm không có trong map = không giới hạn. */
  groupMax: Readonly<Record<string, number>>;
}

/** Một món đã chọn: chỉ cần nhóm của món (null = "Không tính", không đếm). */
export interface TierLimitDish {
  groupId: string | null;
}

export type TierLimitViolation =
  | { kind: "group"; groupId: string; max: number; count: number }
  | { kind: "total"; max: number; count: number };

export interface TierLimitCheck {
  ok: boolean;
  /** groupId → số món đã chọn của nhóm (chỉ nhóm có món). */
  counts: Record<string, number>;
  /** Tổng số món thuộc nhóm (món "Không tính" không đếm). */
  total: number;
  /** Nhóm vượt trước (theo thứ tự món được chọn), rồi tới tổng. */
  violations: TierLimitViolation[];
}

/**
 * Đếm món theo nhóm và so với giới hạn của mức. Món trùng id phải được bỏ trùng
 * trước khi gọi (mỗi phần tử là một món đã chọn).
 */
export function checkTierLimits(
  dishes: readonly TierLimitDish[],
  rule: TierLimitRule | null | undefined,
): TierLimitCheck {
  const counts: Record<string, number> = {};
  const order: string[] = [];
  let total = 0;
  for (const dish of dishes) {
    if (!dish.groupId) continue;
    if (counts[dish.groupId] === undefined) {
      counts[dish.groupId] = 0;
      order.push(dish.groupId);
    }
    counts[dish.groupId] += 1;
    total += 1;
  }

  const violations: TierLimitViolation[] = [];
  if (rule) {
    for (const groupId of order) {
      const max = rule.groupMax[groupId];
      if (max !== undefined && counts[groupId] > max) {
        violations.push({ kind: "group", groupId, max, count: counts[groupId] });
      }
    }
    if (rule.maxTotal !== null && total > rule.maxTotal) {
      violations.push({ kind: "total", max: rule.maxTotal, count: total });
    }
  }
  return { ok: violations.length === 0, counts, total, violations };
}

/** Phần sau "Suất <giá>" của câu báo, ví dụ "tối đa 2 món mặn" (lý do ngắn trên nút mức giá). */
export function tierLimitViolationTail(
  violation: TierLimitViolation,
  groupNames: Readonly<Record<string, string>>,
): string {
  if (violation.kind === "total") {
    return `tối đa ${violation.max} món (tính các món thuộc nhóm)`;
  }
  const name = groupNames[violation.groupId]?.trim();
  if (!name) return `tối đa ${violation.max} món của một nhóm`;
  // Nhóm tên "Món mặn" → "tối đa 2 món mặn" (không lặp chữ "món").
  const lower = name.toLocaleLowerCase("vi-VN");
  const label = /^món\s/u.test(lower) ? lower.replace(/^món\s+/u, "") : lower;
  return `tối đa ${violation.max} món ${label}`;
}

/**
 * Câu báo lỗi tiếng Việt cho một vi phạm, ví dụ "Suất 35.000 đ tối đa 2 món mặn"
 * hoặc "Suất 40.000 đ tối đa 4 món (tính các món thuộc nhóm)".
 */
export function tierLimitViolationMessage(
  priceVnd: number,
  violation: TierLimitViolation,
  groupNames: Readonly<Record<string, string>>,
): string {
  return `Suất ${formatPriceVnd(priceVnd)} ${tierLimitViolationTail(violation, groupNames)}`;
}

/**
 * Ghép các vi phạm thành một câu, ví dụ "Suất 40.000 đ tối đa 3 món mặn, tối đa 4
 * món (tính các món thuộc nhóm)." Không có vi phạm thì trả chuỗi rỗng.
 */
export function tierLimitMessage(
  priceVnd: number,
  violations: readonly TierLimitViolation[],
  groupNames: Readonly<Record<string, string>>,
): string {
  if (violations.length === 0) return "";
  const tails = violations.map((v) => tierLimitViolationTail(v, groupNames)).join(", ");
  return `Suất ${formatPriceVnd(priceVnd)} ${tails}.`;
}
