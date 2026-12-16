import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkHealth } from "@/lib/health";

afterEach(() => vi.restoreAllMocks());

describe("/api/health", () => {
  it("trả 200 khi DB trả lời SELECT 1", async () => {
    const ping = vi.fn(async () => [{ "?column?": 1 }]);
    const res = await checkHealth({ ping });
    expect(ping).toHaveBeenCalledOnce();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("trả 503 khi DB lỗi, không lộ thông tin lỗi trong phản hồi hay log", async () => {
    const secret = "postgresql://noibai:mat-khau-bi-mat@db-host:5432/noibai_food";
    const err = Object.assign(new Error(`Can't reach database server at ${secret}`), {
      name: "PrismaClientInitializationError",
      errorCode: "P1001",
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await checkHealth({ ping: () => Promise.reject(err) });
    expect(res.status).toBe(503);
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ status: "unavailable" });
    expect(body).not.toMatch(/mat-khau|db-host|P1001|Prisma/);
    const log = JSON.stringify(logged.mock.calls);
    expect(log).toContain("P1001");
    expect(log).not.toMatch(/mat-khau|db-host/);
  });

  it("route công khai: không nằm dưới middleware, chạy SELECT 1", () => {
    const route = readFileSync("src/app/api/health/route.ts", "utf8");
    expect(route).not.toMatch(/require(Admin|Seller)|getSession/);
    const lib = readFileSync("src/lib/health.ts", "utf8");
    expect(lib).toContain("SELECT 1");
  });
});
