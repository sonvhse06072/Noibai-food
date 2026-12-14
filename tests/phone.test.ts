import { describe, expect, it } from "vitest";
import { normalizePhone, validatePhone } from "@/lib/phone";

describe("normalizePhone", () => {
  it("normalizes +84 with separators", () => {
    expect(normalizePhone("+84 912.345 678")).toBe("0912345678");
  });
  it("handles 84 prefix and dashes", () => {
    expect(normalizePhone("84-912-345-678")).toBe("0912345678");
  });
});

describe("validatePhone", () => {
  it("accepts valid numbers", () => {
    expect(validatePhone("+84 912.345 678")).toEqual({ ok: true, phone: "0912345678" });
    expect(validatePhone("0912345678")).toEqual({ ok: true, phone: "0912345678" });
  });
  it.each(["091234567", "09123abc78", "", "1912345678", "09123456789"])("rejects %j", (raw) => {
    const r = validatePhone(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("INVALID_PHONE");
      expect(r.message).toContain("Số điện thoại");
    }
  });
});
