import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/(khach)/tra-cuu/actions", () => ({
  amendFromLookupAction: vi.fn(),
  cancelFromLookupAction: vi.fn(),
}));

const { noIncreaseMessage, RETAIL_PRICE_CHANGED_MESSAGE, SALE_MODE_RETIRED_MESSAGE } = await import(
  "@/app/(khach)/tra-cuu/order-actions"
);
const { CUSTOM_NOT_INCREASABLE_MESSAGE } = await import("@/lib/order/custom-item");
const amend = await import("@/lib/order/amend");

describe("form sửa đơn: câu giải thích vì sao không tăng được", () => {
  it("khớp lời của server", () => {
    expect(RETAIL_PRICE_CHANGED_MESSAGE).toBe(amend.RETAIL_PRICE_CHANGED_MESSAGE);
    expect(SALE_MODE_RETIRED_MESSAGE).toBe(amend.SALE_MODE_RETIRED_MESSAGE);
  });
  it("dòng thuộc kiểu bán đã bỏ hiện câu kiểu bán, không phải câu suất tự chọn kiểu cũ", () => {
    expect(noIncreaseMessage("SALE_MODE_RETIRED", false)).toBe(
      "Quán không còn bán kiểu này, chỉ giảm, bỏ hoặc sửa ghi chú được.",
    );
  });
  it("món lẻ đổi giá hiện câu giá đã đổi; suất tự chọn kiểu cũ giữ câu cũ", () => {
    expect(noIncreaseMessage("RETAIL_PRICE_CHANGED", true)).toBe(
      "Giá món đã đổi, vui lòng đặt thêm đơn mới",
    );
    expect(noIncreaseMessage("LEGACY_CUSTOM", false)).toBe(CUSTOM_NOT_INCREASABLE_MESSAGE);
  });
});
