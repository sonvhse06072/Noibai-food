import { describe, expect, it, vi } from "vitest";
import { createRequestRateLimiter } from "@/lib/auth/ratelimit";
import { suggestPhones, type SuggestDb } from "@/lib/order/phone-suggest";

const known = Array.from({ length: 8 }, (_, i) => ({
  id: `k${i}`,
  phoneNormalized: `090123456${i}`,
  lastCustomerName: `Khach ${i}`,
  lastDeliveryPointId: i === 0 ? "p1" : null,
  orderCount: 3,
  lastOrderAt: null,
}));

function fakeDb() {
  const findKnown = vi.fn(
    async (args: {
      where: { phoneNormalized: { startsWith: string } };
      take: number;
      select?: Record<string, boolean>;
    }) =>
      known
        .filter((k) => k.phoneNormalized.startsWith(args.where.phoneNormalized.startsWith))
        .slice(0, args.take)
        .map((k) => ({
          phoneNormalized: k.phoneNormalized,
          lastDeliveryPointId: k.lastDeliveryPointId,
        })),
  );
  const findPoints = vi.fn(async () => [{ id: "p1", name: "Cổng A" }]);
  return {
    db: {
      knownPhone: { findMany: findKnown },
      deliveryPoint: { findMany: findPoints },
    } as unknown as SuggestDb,
    findKnown,
    findPoints,
  };
}

describe("suggestPhones", () => {
  it("returns empty under 7 digits without querying the database", async () => {
    const { db, findKnown } = fakeDb();
    const limiter = createRequestRateLimiter(20);
    const r = await suggestPhones("090123", { db, limiter, ip: "1" });
    expect(r).toEqual({ ok: true, suggestions: [] });
    expect(findKnown).not.toHaveBeenCalled();
  });

  it("returns empty for non-digit input without querying the database", async () => {
    const { db, findKnown } = fakeDb();
    const limiter = createRequestRateLimiter(20);
    const r = await suggestPhones("0901234abc", { db, limiter, ip: "1" });
    expect(r).toEqual({ ok: true, suggestions: [] });
    expect(findKnown).not.toHaveBeenCalled();
  });

  it("suggests from 7 digits, max 5, with exact allowed keys only", async () => {
    const { db, findKnown } = fakeDb();
    const limiter = createRequestRateLimiter(20);
    const r = await suggestPhones("0901234", { db, limiter, ip: "1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.suggestions).toHaveLength(5);
    for (const s of r.suggestions) {
      expect(Object.keys(s).sort()).toEqual([
        "lastDeliveryPointId",
        "lastDeliveryPointName",
        "phone",
      ]);
      expect("lastCustomerName" in s).toBe(false);
    }
    expect(r.suggestions[0]).toEqual({
      phone: "0901234560",
      lastDeliveryPointId: "p1",
      lastDeliveryPointName: "Cổng A",
    });
    expect(findKnown.mock.calls[0]?.[0]?.select).toEqual({
      phoneNormalized: true,
      lastDeliveryPointId: true,
    });
  });

  it("accepts +84 partial prefix", async () => {
    const { db } = fakeDb();
    const limiter = createRequestRateLimiter(20);
    const r = await suggestPhones("+84 901 234", { db, limiter, ip: "1" });
    expect(r.ok && r.suggestions.length).toBe(5);
  });

  it("rate limits per IP without affecting other IPs", async () => {
    const { db } = fakeDb();
    const limiter = createRequestRateLimiter(2);
    const deps = (ip: string) => ({ db, limiter, ip });
    expect((await suggestPhones("0901234", deps("a"))).ok).toBe(true);
    expect((await suggestPhones("0901234", deps("a"))).ok).toBe(true);
    const third = await suggestPhones("0901234", deps("a"));
    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.code).toBe("RATE_LIMITED");
    expect((await suggestPhones("0901234", deps("b"))).ok).toBe(true);
  });

  it("counts short-prefix requests toward the rate limit without touching DB", async () => {
    const { db, findKnown } = fakeDb();
    const limiter = createRequestRateLimiter(2);
    const deps = { db, limiter, ip: "short" };
    expect(await suggestPhones("090", deps)).toEqual({ ok: true, suggestions: [] });
    expect(await suggestPhones("0901", deps)).toEqual({ ok: true, suggestions: [] });
    const third = await suggestPhones("0901234", deps);
    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.code).toBe("RATE_LIMITED");
    expect(findKnown).not.toHaveBeenCalled();
  });
});
