import { describe, expect, it } from "vitest";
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

function fakeDb(): SuggestDb {
  return {
    knownPhone: {
      findMany: async (args: { where: { phoneNormalized: { startsWith: string } }; take: number }) =>
        known
          .filter((k) => k.phoneNormalized.startsWith(args.where.phoneNormalized.startsWith))
          .slice(0, args.take)
          .map((k) => ({
            phoneNormalized: k.phoneNormalized,
            lastDeliveryPointId: k.lastDeliveryPointId,
            lastCustomerName: k.lastCustomerName,
          })),
    },
    deliveryPoint: {
      findMany: async () => [{ id: "p1", name: "Cổng A" }],
    },
  } as unknown as SuggestDb;
}

describe("suggestPhones", () => {
  it("returns empty under 7 digits", async () => {
    const r = await suggestPhones("090123", { db: fakeDb(), ip: "1" });
    expect(r).toEqual({ ok: true, suggestions: [] });
  });

  it("suggests from 7 digits, max 5, only needed fields", async () => {
    const r = await suggestPhones("0901234", { db: fakeDb(), ip: "1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.suggestions).toHaveLength(5);
    expect(Object.keys(r.suggestions[0]).sort()).toEqual([
      "lastCustomerName",
      "lastDeliveryPointId",
      "lastDeliveryPointName",
      "phone",
    ]);
    expect(r.suggestions[0].lastDeliveryPointName).toBe("Cổng A");
  });

  it("accepts +84 partial prefix", async () => {
    const r = await suggestPhones("+84 901 234", { db: fakeDb(), ip: "1" });
    expect(r.ok && r.suggestions.length).toBe(5);
  });

  it("rate limits per IP", async () => {
    const limiter = createRequestRateLimiter(2);
    const deps = (ip: string) => ({ db: fakeDb(), limiter, ip });
    expect((await suggestPhones("0901234", deps("a"))).ok).toBe(true);
    expect((await suggestPhones("0901234", deps("a"))).ok).toBe(true);
    const third = await suggestPhones("0901234", deps("a"));
    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.code).toBe("RATE_LIMITED");
    expect((await suggestPhones("0901234", deps("b"))).ok).toBe(true);
  });
});
