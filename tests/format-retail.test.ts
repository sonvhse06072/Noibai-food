import { describe, expect, it } from "vitest";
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
