import { describe, expect, it, vi } from "vitest";
import { createRequestRateLimiter } from "@/lib/auth/ratelimit";
import { lookupOrdersByPhone, type LookupDb } from "@/lib/khach/lookup";

function fakeDb() {
  const findMany = vi.fn(async (args: { where: { phoneNormalized: string } }) =>
    args.where.phoneNormalized === "0901234567"
      ? [
          {
            code: "ABCD2345",
            status: "COOKING",
            totalVnd: 50000,
            shop: { name: "Quán A" },
            shopMeal: { mealType: "LUNCH" },
            items: [{ itemName: "Suất trứng", quantity: 2 }],
          },
        ]
      : [],
  );
  return { db: { order: { findMany } } as unknown as LookupDb, findMany };
}

describe("lookupOrdersByPhone", () => {
  it("returns today's orders with Vietnamese status for a normalized phone", async () => {
    const { db, findMany } = fakeDb();
    const r = await lookupOrdersByPhone("+84 901 234 567", { db, limiter: createRequestRateLimiter(5) });
    expect(findMany.mock.calls[0][0].where.phoneNormalized).toBe("0901234567");
    expect(r.ok && r.orders[0]).toMatchObject({
      shopName: "Quán A",
      mealLabel: "Bữa trưa",
      statusLabel: "Đang nấu",
      totalVnd: 50000,
      items: [{ name: "Suất trứng", quantity: 2 }],
    });
  });

  it("shows nothing for another phone", async () => {
    const { db } = fakeDb();
    const r = await lookupOrdersByPhone("0907654321", { db, limiter: createRequestRateLimiter(5) });
    expect(r).toMatchObject({ ok: true, orders: [] });
  });

  it("rejects an invalid phone without querying", async () => {
    const { db, findMany } = fakeDb();
    const r = await lookupOrdersByPhone("123", { db, limiter: createRequestRateLimiter(5) });
    expect(r).toMatchObject({ ok: false, code: "INVALID_PHONE" });
    expect(findMany).not.toHaveBeenCalled();
  });

  it("rejects with RATE_LIMITED once the IP limit is exceeded", async () => {
    const { db, findMany } = fakeDb();
    const limiter = createRequestRateLimiter(2);
    const deps = { db, limiter, ip: "1.1.1.1" };
    await lookupOrdersByPhone("0901234567", deps);
    await lookupOrdersByPhone("0901234567", deps);
    const r = await lookupOrdersByPhone("0901234567", deps);
    expect(r).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(await lookupOrdersByPhone("0901234567", { db, limiter, ip: "2.2.2.2" })).toMatchObject({
      ok: true,
    });
  });
});
