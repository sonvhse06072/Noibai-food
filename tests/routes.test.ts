import { describe, expect, it } from "vitest";
import {
  formatRetryAfter,
  homePathForRole,
  requiredRoleForPath,
} from "@/lib/auth/routes";

describe("auth routes", () => {
  it("maps roles to their home path", () => {
    expect(homePathForRole("ADMIN")).toBe("/admin");
    expect(homePathForRole("SELLER")).toBe("/quan/mon");
  });

  it("requires a role only under /admin and /quan", () => {
    expect(requiredRoleForPath("/admin")).toBe("ADMIN");
    expect(requiredRoleForPath("/admin/quan-an")).toBe("ADMIN");
    expect(requiredRoleForPath("/quan")).toBe("SELLER");
    expect(requiredRoleForPath("/quan/thuc-don")).toBe("SELLER");
    expect(requiredRoleForPath("/quan-an")).toBeNull();
    expect(requiredRoleForPath("/administrator")).toBeNull();
    expect(requiredRoleForPath("/dang-nhap")).toBeNull();
    expect(requiredRoleForPath("/")).toBeNull();
  });

  it("formats the retry delay in Vietnamese", () => {
    expect(formatRetryAfter(1)).toBe("1 giây");
    expect(formatRetryAfter(59)).toBe("59 giây");
    expect(formatRetryAfter(60)).toBe("1 phút");
    expect(formatRetryAfter(61)).toBe("2 phút");
    expect(formatRetryAfter(300)).toBe("5 phút");
  });
});
