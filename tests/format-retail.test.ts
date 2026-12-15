import { describe, expect, it } from "vitest";
import { formatPortionsAndItems, itemUnit } from "@/lib/order/custom-item";
import { formatRetailLine, lineTotalVnd } from "@/lib/quan/format";

describe("formatRetailLine", () => {
  it("hiện số lượng × tên — đơn giá, không ghi đ/suất hay đ/món", () => {
    const text = formatRetailLine(3, "Trà đá", 5000);
    expect(text).toBe("3 × Trà đá — 5.000 đ");
    expect(text).not.toMatch(/đ\/(suất|món)/);
  });
  it("tổng dòng = đơn giá đã chụp × số lượng", () => {
    expect(lineTotalVnd(3, 5000)).toBe(15000);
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
