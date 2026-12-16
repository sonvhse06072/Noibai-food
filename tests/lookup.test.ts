import type { OrderStatus } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { createRequestRateLimiter } from "@/lib/auth/ratelimit";
import { shopRejection } from "@/lib/khach/rejection";
import { lookupOrdersByPhone, type LookupDb } from "@/lib/khach/lookup";
import { STATUS_LABELS } from "@/lib/order/status";
import { vnServiceDate } from "@/lib/quan/shop-meal";

interface FakeOrderRow {
  code: string;
  status: OrderStatus;
  totalVnd: number;
  phoneNormalized: string;
  serviceDate: Date;
  shop: {
    name: string;
    saleMode?: "ITEM" | "COMBO";
    priceTiers?: { id: string; priceVnd: number }[];
  };
  shopMeal: { mealType: "LUNCH" | "DINNER" };
  cancelledBy?: "CUSTOMER" | "SHOP" | null;
  cancelReason?: string | null;
  items: {
    itemName: string;
    quantity: number;
    id?: string;
    ordererName?: string;
    unitPriceVnd?: number;
    note?: string | null;
    setMealId?: string | null;
    dishId?: string | null;
    customDishIds?: string[];
    kind?: "RETAIL" | null;
    dish?: { unitPriceVnd: number | null } | null;
  }[];
}

function fakeDb(rows?: FakeOrderRow[]) {
  const defaultDate = vnServiceDate(new Date("2026-12-14T05:00:00Z"));
  const data: FakeOrderRow[] = rows ?? [
    {
      code: "ABCD2345",
      status: "COOKING",
      totalVnd: 50000,
      phoneNormalized: "0901234567",
      serviceDate: defaultDate,
      shop: { name: "Quán A" },
      shopMeal: { mealType: "LUNCH" },
      items: [{ itemName: "Suất trứng", quantity: 2 }],
    },
  ];
  const findMany = vi.fn(
    async (args: { where: { phoneNormalized: string; shopMeal: { serviceDate: Date } } }) =>
      data
        .filter(
          (row) =>
            row.phoneNormalized === args.where.phoneNormalized &&
            row.serviceDate.getTime() === args.where.shopMeal.serviceDate.getTime(),
        )
        .map(({ code, status, totalVnd, shop, shopMeal, items, cancelledBy, cancelReason }) => ({
          code,
          status,
          cancelledBy: cancelledBy ?? null,
          cancelReason: cancelReason ?? null,
          totalVnd,
          shop,
          shopMeal,
          items,
        })),
  );
  return { db: { order: { findMany } } as unknown as LookupDb, findMany };
}

describe("lookupOrdersByPhone", () => {
  it("returns today's orders with plan #56 Vietnamese status labels for a normalized phone", async () => {
    const now = new Date("2026-12-14T05:00:00Z"); // 12:00 VN on 2026-12-14
    const { db, findMany } = fakeDb();
    const r = await lookupOrdersByPhone("+84 901 234 567", {
      db,
      limiter: createRequestRateLimiter(5),
      now: () => now,
    });
    expect(findMany.mock.calls[0][0].where).toEqual({
      phoneNormalized: "0901234567",
      shopMeal: { serviceDate: vnServiceDate(now) },
    });
    expect(r.ok && r.orders[0]).toMatchObject({
      shopName: "Quán A",
      mealLabel: "Bữa trưa",
      status: "COOKING",
      statusLabel: "Đang làm",
      totalVnd: 50000,
      items: [{ name: "Suất trứng", quantity: 2 }],
    });
  });

  it("returns each item's note and the unit price captured at order time", async () => {
    const now = new Date("2026-12-14T05:00:00Z");
    const { db, findMany } = fakeDb([
      {
        code: "OLDP2345",
        status: "NEW",
        totalVnd: 95000,
        phoneNormalized: "0901234567",
        serviceDate: vnServiceDate(now),
        shop: { name: "Quán A" },
        shopMeal: { mealType: "LUNCH" },
        items: [
          // Đơn đặt trước khi có mức giá: giá đã chụp không phải mức giá hiện tại.
          { id: "i1", itemName: "Suất trứng", ordererName: "An", unitPriceVnd: 32500, quantity: 2, note: "Ít cơm" },
          { id: "i2", itemName: "Suất gà", ordererName: "Bình", unitPriceVnd: 30000, quantity: 1, note: null },
        ],
      },
    ]);
    const r = await lookupOrdersByPhone("0901234567", {
      db,
      limiter: createRequestRateLimiter(5),
      now: () => now,
    });
    expect(findMany.mock.calls[0][0]).toMatchObject({
      select: { items: { select: { note: true, unitPriceVnd: true } } },
    });
    expect(r.ok && r.orders[0].totalVnd).toBe(95000);
    expect(r.ok && r.orders[0].items).toEqual([
      { id: "i1", name: "Suất trứng", ordererName: "An", unitPriceVnd: 32500, quantity: 2, note: "Ít cơm", custom: false, retail: false, canIncrease: true, noIncreaseReason: null },
      { id: "i2", name: "Suất gà", ordererName: "Bình", unitPriceVnd: 30000, quantity: 1, note: null, custom: false, retail: false, canIncrease: true, noIncreaseReason: null },
    ]);
    expect(r.ok && r.orders[0].priceTiers).toEqual([]);
  });

  it("marks custom items, legacy custom items without dish ids, and returns active price tiers", async () => {
    const now = new Date("2026-12-14T05:00:00Z");
    const { db, findMany } = fakeDb([
      {
        code: "CUST2345",
        status: "NEW",
        totalVnd: 120000,
        phoneNormalized: "0901234567",
        serviceDate: vnServiceDate(now),
        shop: { name: "Quán A", priceTiers: [{ id: "t40", priceVnd: 40000 }] },
        shopMeal: { mealType: "LUNCH" },
        items: [
          { id: "i1", itemName: "Suất thịt kho", quantity: 1, setMealId: "set1", dishId: null, customDishIds: [] },
          { id: "i2", itemName: "Suất tự chọn: Cơm + Rau", quantity: 1, setMealId: null, dishId: null, customDishIds: ["com", "rau"] },
          { id: "i3", itemName: "Suất tự chọn: Cơm + Cá", quantity: 1, setMealId: null, dishId: null, customDishIds: [] },
          { id: "i4", itemName: "Cá kho", quantity: 1, setMealId: null, dishId: "ca", customDishIds: [] },
        ],
      },
    ]);
    const r = await lookupOrdersByPhone("0901234567", {
      db,
      limiter: createRequestRateLimiter(5),
      now: () => now,
    });
    expect(findMany.mock.calls[0][0]).toMatchObject({
      select: {
        shop: { select: { priceTiers: { where: { deletedAt: null } } } },
        items: { select: { customDishIds: true } },
      },
    });
    expect(r.ok && r.orders[0].priceTiers).toEqual([{ id: "t40", priceVnd: 40000 }]);
    expect(r.ok && r.orders[0].items.map((i) => [i.id, i.custom, i.canIncrease])).toEqual([
      ["i1", false, true],
      ["i2", true, true],
      ["i3", true, false],
      ["i4", true, true],
    ]);
  });

  it("món lẻ: retail; không tăng được khi quán đổi/bỏ giá hoặc dòng thuộc kiểu bán đã bỏ", async () => {
    const now = new Date("2026-12-14T05:00:00Z");
    const { db, findMany } = fakeDb([
      {
        code: "RETL2345",
        status: "NEW",
        totalVnd: 100000,
        phoneNormalized: "0901234567",
        serviceDate: vnServiceDate(now),
        shop: { name: "Quán A", saleMode: "ITEM" },
        shopMeal: { mealType: "LUNCH" },
        items: [
          { id: "i1", itemName: "Cá kho", quantity: 1, unitPriceVnd: 30000, dishId: "ca", kind: "RETAIL", dish: { unitPriceVnd: 30000 } },
          { id: "i2", itemName: "Gà rán", quantity: 1, unitPriceVnd: 30000, dishId: "ga", kind: "RETAIL", dish: { unitPriceVnd: 35000 } },
          { id: "i3", itemName: "Rau", quantity: 1, unitPriceVnd: 10000, dishId: "rau", kind: "RETAIL", dish: { unitPriceVnd: null } },
          { id: "i4", itemName: "Trứng", quantity: 1, unitPriceVnd: 10000, dishId: null, kind: "RETAIL", dish: null },
          { id: "i5", itemName: "Suất thịt kho", quantity: 1, unitPriceVnd: 20000, setMealId: "set1", kind: null },
        ],
      },
    ]);
    const r = await lookupOrdersByPhone("0901234567", {
      db,
      limiter: createRequestRateLimiter(5),
      now: () => now,
    });
    expect(findMany.mock.calls[0][0]).toMatchObject({
      select: {
        shop: { select: { saleMode: true } },
        items: { select: { kind: true, dish: { select: { unitPriceVnd: true } } } },
      },
    });
    expect(r.ok && r.orders[0].items.map((i) => [i.id, i.retail, i.custom, i.canIncrease])).toEqual([
      ["i1", true, false, true],
      ["i2", true, false, false],
      ["i3", true, false, false],
      ["i4", true, false, false],
      ["i5", false, false, false],
    ]);
    expect(r.ok && r.orders[0].items.map((i) => i.noIncreaseReason)).toEqual([
      null,
      "RETAIL_PRICE_CHANGED",
      "RETAIL_PRICE_CHANGED",
      "RETAIL_PRICE_CHANGED",
      "SALE_MODE_RETIRED",
    ]);
  });

  it("maps every order status using plan #56 STATUS_LABELS", async () => {
    const now = new Date("2026-12-14T05:00:00Z");
    const today = vnServiceDate(now);
    const statuses: OrderStatus[] = ["NEW", "COOKING", "READY", "SHIPPED", "CANCELLED"];
    const { db } = fakeDb(
      statuses.map((status, idx) => ({
        code: `CODE000${idx}`,
        status,
        totalVnd: 30000,
        phoneNormalized: "0901234567",
        serviceDate: today,
        shop: { name: "Quán A" },
        shopMeal: { mealType: "LUNCH" },
        items: [{ itemName: "Suất cơm", quantity: 1 }],
      })),
    );
    const r = await lookupOrdersByPhone("0901234567", {
      db,
      limiter: createRequestRateLimiter(5),
      now: () => now,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.orders.map((o) => o.statusLabel)).toEqual([
      "Đơn mới",
      "Đang làm",
      "Chuẩn bị ship",
      "Ship",
      "Đã hủy",
    ]);
    expect(r.orders.map((o) => o.statusLabel)).toEqual(statuses.map((s) => STATUS_LABELS[s]));
    // Chỉ Đơn mới và Đang làm còn sửa/hủy được.
    expect(r.orders.map((o) => o.editable)).toEqual([true, true, false, false, false]);
  });

  it("filters by VN today and excludes yesterday's order for the same phone", async () => {
    // 2026-12-14T18:00:00Z is 2026-12-15 01:00 in Asia/Ho_Chi_Minh.
    const now = new Date("2026-12-14T18:00:00Z");
    const vnToday = vnServiceDate(now);
    const vnYesterday = new Date(vnToday.getTime() - 24 * 60 * 60 * 1000);
    const { db, findMany } = fakeDb([
      {
        code: "OLD00001",
        status: "SHIPPED",
        totalVnd: 40000,
        phoneNormalized: "0901234567",
        serviceDate: vnYesterday,
        shop: { name: "Quán A" },
        shopMeal: { mealType: "DINNER" },
        items: [{ itemName: "Suất hôm qua", quantity: 1 }],
      },
      {
        code: "NEW00001",
        status: "NEW",
        totalVnd: 50000,
        phoneNormalized: "0901234567",
        serviceDate: vnToday,
        shop: { name: "Quán A" },
        shopMeal: { mealType: "LUNCH" },
        items: [{ itemName: "Suất hôm nay", quantity: 1 }],
      },
    ]);
    const r = await lookupOrdersByPhone("0901234567", {
      db,
      limiter: createRequestRateLimiter(5),
      now: () => now,
    });
    expect(findMany.mock.calls[0][0].where.shopMeal.serviceDate.toISOString()).toBe(
      "2026-12-15T00:00:00.000Z",
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.orders).toHaveLength(1);
    expect(r.orders[0].code).toBe("NEW00001");
  });

  it("shows nothing for another phone", async () => {
    const now = new Date("2026-12-14T05:00:00Z");
    const { db } = fakeDb();
    const r = await lookupOrdersByPhone("0907654321", {
      db,
      limiter: createRequestRateLimiter(5),
      now: () => now,
    });
    expect(r).toMatchObject({ ok: true, orders: [] });
  });

  it.each(["", "   ", "123"])("rejects empty, whitespace, or invalid phone (%j) without querying", async (raw) => {
    const { db, findMany } = fakeDb();
    const r = await lookupOrdersByPhone(raw, { db, limiter: createRequestRateLimiter(5) });
    expect(r).toMatchObject({ ok: false, code: "INVALID_PHONE" });
    expect(!r.ok && r.message).toContain("Số điện thoại không hợp lệ");
    expect(findMany).not.toHaveBeenCalled();
  });

  it("rejects with RATE_LIMITED once the IP limit is exceeded", async () => {
    const now = new Date("2026-12-14T05:00:00Z");
    const { db, findMany } = fakeDb();
    const limiter = createRequestRateLimiter(2);
    const deps = { db, limiter, ip: "1.1.1.1", now: () => now };
    await lookupOrdersByPhone("0901234567", deps);
    await lookupOrdersByPhone("0901234567", deps);
    const r = await lookupOrdersByPhone("0901234567", deps);
    expect(r).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(
      await lookupOrdersByPhone("0901234567", { db, limiter, ip: "2.2.2.2", now: () => now }),
    ).toMatchObject({
      ok: true,
    });
  });

  it("đơn quán từ chối trả cancelledBy/cancelReason và hiện câu kèm lý do; đơn khách hủy và đơn cũ thì không", async () => {
    const now = new Date("2026-12-14T05:00:00Z");
    const base = {
      status: "CANCELLED" as const,
      totalVnd: 30000,
      phoneNormalized: "0901234567",
      serviceDate: vnServiceDate(now),
      shop: { name: "Quán A" },
      shopMeal: { mealType: "LUNCH" as const },
      items: [{ itemName: "Suất cơm", quantity: 1 }],
    };
    const { db } = fakeDb([
      { ...base, code: "SHOPREJ1", cancelledBy: "SHOP", cancelReason: "Hết món" },
      { ...base, code: "CUSTCAN1", cancelledBy: "CUSTOMER", cancelReason: "Đổi ý" },
      { ...base, code: "OLDCAN01" },
    ]);
    const r = await lookupOrdersByPhone("0901234567", {
      db,
      limiter: createRequestRateLimiter(5),
      now: () => now,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [shop, cust, old] = r.orders;
    expect(shop).toMatchObject({ cancelledBy: "SHOP", cancelReason: "Hết món", editable: false });
    expect(shopRejection(shop)).toEqual({ label: "Quán đã từ chối đơn", reason: "Hết món" });
    expect(shopRejection(cust)).toBeNull();
    expect(cust.editable).toBe(false);
    expect(shopRejection(old)).toBeNull();
    expect(old.cancelledBy).toBeNull();
  });
});
