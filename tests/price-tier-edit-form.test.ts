import { describe, expect, it } from "vitest";
import { editTierFieldsKey, editTierSortOrderValue } from "@/lib/admin/price-tier-edit-form";

describe("ô thứ tự ở form sửa mức chung", () => {
  it("chưa gửi lần nào: hiện thứ tự hiện tại của mức", () => {
    expect(editTierSortOrderValue({ error: null, values: { sortOrder: "3" } }, 3)).toBe("3");
  });

  it("lưu thành công: hiện thứ tự mới từ server dù state cũ khác", () => {
    expect(editTierSortOrderValue({ error: null, values: { sortOrder: "5" } }, 0)).toBe("0");
  });

  it("lưu lỗi: giữ chữ quản trị đã gõ", () => {
    expect(editTierSortOrderValue({ error: "Thứ tự không hợp lệ.", values: { sortOrder: "abc" } }, 2)).toBe(
      "abc",
    );
  });

  it("key đổi khi có lần gửi mới hoặc thứ tự hiện đổi", () => {
    expect(editTierFieldsKey(1, "0")).not.toBe(editTierFieldsKey(1, "2"));
    expect(editTierFieldsKey(1, "0")).not.toBe(editTierFieldsKey(2, "0"));
    expect(editTierFieldsKey(1, "0")).toBe(editTierFieldsKey(1, "0"));
  });
});
