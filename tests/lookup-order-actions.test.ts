import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/(khach)/tra-cuu/actions", () => ({
  amendFromLookupAction: vi.fn(),
  cancelFromLookupAction: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const dbDown = () => Promise.reject(new Error("Can't reach database server"));
vi.mock("@/lib/khach/lookup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/khach/lookup")>()),
  lookupOrdersByPhone: vi.fn(dbDown),
}));
vi.mock("@/lib/order/amend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/order/amend")>()),
  amendOrder: vi.fn(dbDown),
  cancelOrder: vi.fn(dbDown),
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

const actions = await vi.importActual<typeof import("@/app/(khach)/tra-cuu/actions")>(
  "@/app/(khach)/tra-cuu/actions",
);
const { LOOKUP_SERVER_ERROR_MESSAGE } = await import("@/lib/khach/lookup");

describe("tra cứu khi DB lỗi", () => {
  it("lookupOrdersAction trả câu tiếng Việt, không ném lỗi", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const form = new FormData();
    form.set("sdt", "0912345678");
    const state = await actions.lookupOrdersAction(
      { phone: "", result: null, deliveryPoints: [] },
      form,
    );
    expect(state).toEqual({
      phone: "0912345678",
      result: { ok: false, code: "SERVER_ERROR", message: LOOKUP_SERVER_ERROR_MESSAGE },
      deliveryPoints: [],
    });
    expect(LOOKUP_SERVER_ERROR_MESSAGE).toMatch(/thử lại/);
  });

  it("sửa/hủy đơn trả lỗi tiếng Việt, không ném lỗi", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const amended = await actions.amendFromLookupAction({ code: "ABCD2345", phone: "0912345678", items: [] });
    expect(amended).toEqual({
      result: {
        ok: false,
        code: "SERVER_ERROR",
        message: "Hệ thống đang bận, chưa sửa được đơn. Vui lòng thử lại sau ít phút.",
      },
      lookup: null,
    });
    const cancelled = await actions.cancelFromLookupAction({ code: "ABCD2345", phone: "0912345678" });
    expect(cancelled.result).toMatchObject({
      ok: false,
      code: "SERVER_ERROR",
      message: "Hệ thống đang bận, chưa hủy được đơn. Vui lòng thử lại sau ít phút.",
    });
  });
});
