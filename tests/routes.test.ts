import { readFileSync } from "node:fs";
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

  it("keeps the health check public", () => {
    expect(requiredRoleForPath("/api/health")).toBeNull();
    const middleware = readFileSync("src/middleware.ts", "utf8");
    const matcher = middleware.slice(middleware.indexOf("matcher"));
    expect(matcher).not.toContain("/api");
  });

  it("does not load the Prisma client in the edge middleware", () => {
    // Runtime imports of @prisma/client break the edge bundle; type-only imports are erased.
    const runtimePrisma = /^import\s+(?!type\b)[^;]*from\s+["']@prisma\/client["']/m;
    expect(readFileSync("src/middleware.ts", "utf8")).not.toMatch(runtimePrisma);
    expect(readFileSync("src/lib/auth/routes.ts", "utf8")).not.toMatch(runtimePrisma);
    expect(readFileSync("src/lib/auth/cookie.ts", "utf8")).not.toMatch(/@prisma\/client/);
  });
});
