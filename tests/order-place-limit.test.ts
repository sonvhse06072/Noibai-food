import { describe, expect, it } from "vitest";
import { createRequestRateLimiter } from "@/lib/auth/ratelimit";
import { PLACE_IP_LIMIT, PLACE_IP_WINDOW_MS, takePlaceIpSlot } from "@/lib/order/place-limit";

describe("takePlaceIpSlot", () => {
  const t0 = new Date("2026-12-16T03:00:00Z");

  it("60 lần trong 10 phút được, lần 61 bị từ chối; IP khác vẫn được", () => {
    const limiter = createRequestRateLimiter(PLACE_IP_LIMIT, PLACE_IP_WINDOW_MS);
    for (let i = 0; i < 60; i++) expect(takePlaceIpSlot("1.1.1.1", t0, limiter)).toBe(true);
    expect(takePlaceIpSlot("1.1.1.1", t0, limiter)).toBe(false);
    expect(takePlaceIpSlot("2.2.2.2", t0, limiter)).toBe(true);
  });

  it("hết cửa sổ 10 phút thì được đặt lại", () => {
    const limiter = createRequestRateLimiter(PLACE_IP_LIMIT, PLACE_IP_WINDOW_MS);
    for (let i = 0; i < 60; i++) takePlaceIpSlot("1.1.1.1", t0, limiter);
    const later = new Date(t0.getTime() + PLACE_IP_WINDOW_MS + 1);
    expect(takePlaceIpSlot("1.1.1.1", later, limiter)).toBe(true);
  });

  it("ip = direct không bị giới hạn", () => {
    const limiter = createRequestRateLimiter(PLACE_IP_LIMIT, PLACE_IP_WINDOW_MS);
    for (let i = 0; i < 200; i++) expect(takePlaceIpSlot("direct", t0, limiter)).toBe(true);
  });
});
