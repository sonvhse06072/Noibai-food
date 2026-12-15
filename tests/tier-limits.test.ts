import { describe, expect, it } from "vitest";
import {
  checkTierLimits,
  tierLimitMessage,
  tierLimitViolationMessage,
  type TierLimitRule,
} from "@/lib/order/tier-limits";

const MAN = "g-man";
const RAU = "g-rau";
const names = { [MAN]: "Mặn", [RAU]: "Rau" };
const pick = (man: number, rau: number, none = 0) => [
  ...Array.from({ length: man }, () => ({ groupId: MAN })),
  ...Array.from({ length: rau }, () => ({ groupId: RAU })),
  ...Array.from({ length: none }, () => ({ groupId: null })),
];

/** Ví dụ trong plan: suất 40k, mặn ≤ 3, rau ≤ 2, tổng ≤ 4. */
const rule40: TierLimitRule = { maxTotal: 4, groupMax: { [MAN]: 3, [RAU]: 2 } };

describe("checkTierLimits", () => {
  it("40k: 3 mặn + 1 rau và 2 mặn + 2 rau được", () => {
    expect(checkTierLimits(pick(3, 1), rule40)).toMatchObject({
      ok: true,
      total: 4,
      counts: { [MAN]: 3, [RAU]: 1 },
      violations: [],
    });
    expect(checkTierLimits(pick(2, 2), rule40)).toMatchObject({ ok: true, total: 4 });
  });

  it("40k: 3 mặn + 2 rau bị chặn vì vượt tổng", () => {
    const r = checkTierLimits(pick(3, 2), rule40);
    expect(r.ok).toBe(false);
    expect(r.violations).toEqual([{ kind: "total", max: 4, count: 5 }]);
  });

  it("vượt giới hạn nhóm", () => {
    const r = checkTierLimits(pick(4, 0), rule40);
    expect(r.ok).toBe(false);
    expect(r.violations).toEqual([{ kind: "group", groupId: MAN, max: 3, count: 4 }]);
  });

  it('món "Không tính" (không nhóm) không đếm, kể cả vào tổng', () => {
    const r = checkTierLimits(pick(3, 1, 6), rule40);
    expect(r).toMatchObject({ ok: true, total: 4, counts: { [MAN]: 3, [RAU]: 1 } });
    expect(checkTierLimits(pick(0, 0, 10), { maxTotal: 1, groupMax: {} }).ok).toBe(true);
  });

  it("mức chưa cấu hình thì không giới hạn", () => {
    expect(checkTierLimits(pick(10, 10), null)).toMatchObject({ ok: true, total: 20 });
    expect(checkTierLimits(pick(10, 10), undefined).ok).toBe(true);
    // Cấu hình nhưng để trống mọi ô.
    expect(checkTierLimits(pick(10, 10), { maxTotal: null, groupMax: {} }).ok).toBe(true);
  });

  it("nhóm không có giới hạn riêng vẫn được đếm vào tổng", () => {
    const rule: TierLimitRule = { maxTotal: 2, groupMax: { [MAN]: 2 } };
    const r = checkTierLimits(pick(1, 2), rule);
    expect(r.violations).toEqual([{ kind: "total", max: 2, count: 3 }]);
  });
});

describe("thông báo tiếng Việt", () => {
  it("nêu mức giá và nhóm", () => {
    expect(
      tierLimitViolationMessage(35000, { kind: "group", groupId: MAN, max: 2, count: 3 }, names),
    ).toBe("Suất 35.000\u00A0đ tối đa 2 món mặn");
    expect(tierLimitViolationMessage(40000, { kind: "total", max: 4, count: 5 }, names)).toBe(
      "Suất 40.000\u00A0đ tối đa 4 món (tính các món thuộc nhóm)",
    );
  });

  it('không lặp chữ "món" khi tên nhóm đã bắt đầu bằng "món "', () => {
    const v = { kind: "group" as const, groupId: MAN, max: 2, count: 3 };
    expect(tierLimitViolationMessage(35000, v, { [MAN]: "Mặn" })).toBe(
      "Suất 35.000\u00A0đ tối đa 2 món mặn",
    );
    expect(tierLimitViolationMessage(35000, v, { [MAN]: "Món mặn" })).toBe(
      "Suất 35.000\u00A0đ tối đa 2 món mặn",
    );
    expect(tierLimitViolationMessage(35000, v, { [MAN]: "MÓN MẶN" })).toBe(
      "Suất 35.000\u00A0đ tối đa 2 món mặn",
    );
    // "Móng giò" không bắt đầu bằng "món " nên giữ nguyên.
    expect(tierLimitViolationMessage(35000, v, { [MAN]: "Móng giò" })).toBe(
      "Suất 35.000\u00A0đ tối đa 2 món móng giò",
    );
    expect(tierLimitMessage(35000, [v], { [MAN]: "Món mặn" })).toBe(
      "Suất 35.000\u00A0đ tối đa 2 món mặn.",
    );
  });

  it("gộp nhiều vi phạm thành một câu", () => {
    const r = checkTierLimits(pick(4, 3), rule40);
    expect(tierLimitMessage(40000, r.violations, names)).toBe(
      "Suất 40.000\u00A0đ tối đa 3 món mặn, tối đa 2 món rau, tối đa 4 món (tính các món thuộc nhóm).",
    );
    expect(tierLimitMessage(40000, [], names)).toBe("");
  });
});
