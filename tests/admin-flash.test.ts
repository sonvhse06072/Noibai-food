import { describe, expect, it } from "vitest";
import {
  ADMIN_FLASH_ERRORS,
  adminErrorPath,
  getAdminFlashError,
  type AdminFlashPage,
} from "@/lib/admin/flash";

const PAGES = Object.keys(ADMIN_FLASH_ERRORS) as AdminFlashPage[];

describe("getAdminFlashError", () => {
  it("covers the three admin pages", () => {
    expect(PAGES.sort()).toEqual(["diem-giao", "quan", "tai-khoan"]);
  });

  it("maps known codes to the fixed Vietnamese message", () => {
    expect(getAdminFlashError("diem-giao", "khong-tim-thay")).toBe(
      "Không tìm thấy điểm giao.",
    );
    expect(getAdminFlashError("diem-giao", "da-thay-doi")).toBe(
      "Danh sách điểm giao vừa thay đổi, vui lòng thử lại.",
    );
    expect(getAdminFlashError("diem-giao", "khong-hop-le")).toBe(
      "Yêu cầu không hợp lệ.",
    );
    expect(getAdminFlashError("quan", "khong-tim-thay")).toBe(
      "Không tìm thấy quán.",
    );
    expect(getAdminFlashError("tai-khoan", "khong-tim-thay")).toBe(
      "Không tìm thấy tài khoản quán.",
    );
    expect(getAdminFlashError("quan", [" khong-tim-thay ", "x"])).toBe(
      "Không tìm thấy quán.",
    );
  });

  it.each(PAGES)("ignores free text and unknown codes on %s", (page) => {
    for (const raw of [
      "Tài khoản của bạn đã bị khóa, gọi 0900000000",
      "Không tìm thấy quán.",
      "<script>alert(1)</script>",
      "toString",
      "__proto__",
      "constructor",
      "",
      "   ",
      undefined,
      null,
      [],
    ]) {
      expect(getAdminFlashError(page, raw)).toBeNull();
    }
  });

  it("does not leak codes between pages", () => {
    expect(getAdminFlashError("quan", "da-thay-doi")).toBeNull();
    expect(getAdminFlashError("tai-khoan", "khong-hop-le")).toBeNull();
  });
});

describe("adminErrorPath", () => {
  it("builds a redirect carrying only the code", () => {
    expect(adminErrorPath("quan", "khong-tim-thay")).toBe(
      "/admin/quan?loi=khong-tim-thay",
    );
    expect(adminErrorPath("tai-khoan", "khong-tim-thay")).toBe(
      "/admin/tai-khoan?loi=khong-tim-thay",
    );
    expect(adminErrorPath("diem-giao", "da-thay-doi")).toBe(
      "/admin/diem-giao?loi=da-thay-doi",
    );
  });

  it("round-trips every code through getAdminFlashError", () => {
    for (const page of PAGES) {
      for (const [code, message] of Object.entries(ADMIN_FLASH_ERRORS[page])) {
        const url = new URL(
          adminErrorPath(page, code as never),
          "http://localhost",
        );
        expect(getAdminFlashError(page, url.searchParams.get("loi"))).toBe(
          message,
        );
      }
    }
  });
});
