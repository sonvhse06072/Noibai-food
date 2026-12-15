import { describe, expect, it } from "vitest";
import { formatPortionsAndItems, itemUnit } from "@/lib/order/custom-item";
import { formatPriceVnd, formatRetailLine, lineTotalVnd, sharedOrdererName } from "@/lib/quan/format";

describe("formatRetailLine", () => {
  it("hiện số lượng × tên — đơn giá, không ghi đ/suất hay đ/món", () => {
    const text = formatRetailLine(3, "Trà đá", 5000);
    expect(text).toBe("3 × Trà đá — 5.000\u00A0đ");
    expect(text).not.toMatch(/đ\/(suất|món)/);
  });
  it("tổng dòng = đơn giá đã chụp × số lượng", () => {
    expect(lineTotalVnd(3, 5000)).toBe(15000);
  });
});

describe("formatPriceVnd", () => {
  it("dùng khoảng trắng không ngắt trước \"đ\" để giá không tách dòng", () => {
    expect(formatPriceVnd(150000)).toBe("150.000\u00A0đ");
    expect(formatPriceVnd(5000)).not.toMatch(/ đ/);
  });
});

describe("sharedOrdererName", () => {
  it("mọi dòng cùng tên (bỏ qua khoảng trắng thừa) → trả tên", () => {
    expect(
      sharedOrdererName([{ ordererName: "Lan" }, { ordererName: " Lan " }, { ordererName: "Lan" }]),
    ).toBe("Lan");
  });
  it("nhiều tên, thiếu tên hoặc rỗng → null", () => {
    expect(sharedOrdererName([{ ordererName: "Lan" }, { ordererName: "Minh" }])).toBeNull();
    expect(sharedOrdererName([{ ordererName: "" }, { ordererName: "" }])).toBeNull();
    expect(sharedOrdererName([])).toBeNull();
  });
});

describe("đơn vị món/suất", () => {
  it("itemUnit: món lẻ ghi món, còn lại ghi suất", () => {
    expect(itemUnit({ kind: "RETAIL" })).toBe("món");
    expect(itemUnit({ kind: null })).toBe("suất");
  });
  it("formatPortionsAndItems: chỉ suất / chỉ món / cả hai", () => {
    expect(formatPortionsAndItems([{ kind: null, quantity: 2 }])).toBe("2 suất");
    expect(formatPortionsAndItems([{ kind: "RETAIL", quantity: 3 }, { kind: "RETAIL", quantity: 1 }])).toBe("4 món");
    expect(formatPortionsAndItems([{ kind: null, quantity: 3 }, { kind: "RETAIL", quantity: 2 }])).toBe("3 suất, 2 món");
  });
});
