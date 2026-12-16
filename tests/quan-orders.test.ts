import { describe, expect, it } from "vitest";
import {
  countUnseenOrders,
  defaultMeal,
  listSellerOrders,
  markOrderSeen,
  MAX_SEEN_NOTIFICATION_IDS,
  parseSeenNotificationIds,
  sortSellerOrders,
  type SellerOrdersDb,
} from "@/lib/quan/orders";
import { DEFAULT_MEAL_WINDOWS } from "@/lib/time";

// 2026-12-14 10:00 giờ VN = 03:00 UTC.
const NOW = new Date("2026-12-14T03:00:00.000Z");

function row(id: string, status: string, minute: number, unseen = false) {
  return {
    id,
    code: id.toUpperCase(),
    status,
    phoneNormalized: "0901234567",
    deliveryChanged: false,
    totalVnd: 40000,
    createdAt: new Date(NOW.getTime() + minute * 60_000),
    updatedAt: new Date(NOW.getTime() + minute * 60_000),
    deliveryPoint: { name: "Cổng A" },
    items: [
      { id: `${id}-1`, ordererName: "Lan", itemName: "Cơm gà", quantity: 2, note: null },
      { id: `${id}-2`, ordererName: "Hùng", itemName: "Cơm sườn", quantity: 1, note: null },
    ],
    notifications: unseen ? [{ id: "n" }] : [],
  };
}

function fakeDb(rows: ReturnType<typeof row>[]) {
  const calls: Record<string, unknown[]> = { findMany: [], count: [], updateMany: [] };
  const db = {
    order: {
      findMany: async (args: unknown) => {
        calls.findMany.push(args);
        return rows;
      },
      count: async (args: unknown) => {
        calls.count.push(args);
        return 3;
      },
    },
    notification: {
      updateMany: async (args: unknown) => {
        calls.updateMany.push(args);
        return { count: 2 };
      },
    },
  } as unknown as SellerOrdersDb;
  return { db, calls };
}

describe("listSellerOrders", () => {
  it("lọc theo shop, ngày VN hôm nay và bữa; Ship/Đã hủy xuống cuối", async () => {
    const { db, calls } = fakeDb([
      row("a", "SHIPPED", 0),
      row("b", "NEW", 5, true),
      row("c", "CANCELLED", 1),
      row("d", "COOKING", 2),
      row("e", "READY", 3),
    ]);
    const orders = await listSellerOrders("shop-a", "dinner", { db, now: () => NOW });
    expect(orders.map((o) => o.id)).toEqual(["d", "e", "b", "a", "c"]);
    expect(orders.find((o) => o.id === "b")?.unseen).toBe(true);
    expect(orders[0].portions).toBe(3);
    expect(orders[0].phone).toBe("0901234567");
    expect(orders[0].deliveryPointName).toBe("Cổng A");

    const args = calls.findMany[0] as { where: Record<string, unknown> };
    expect(args.where).toMatchObject({
      shopId: "shop-a",
      shopMeal: {
        shopId: "shop-a",
        serviceDate: new Date("2026-12-14T00:00:00.000Z"),
        mealType: "DINNER",
      },
    });
  });

  it("ngày VN: 23:30 UTC là ngày hôm sau ở VN", async () => {
    const { db, calls } = fakeDb([]);
    await listSellerOrders("shop-a", "lunch", {
      db,
      now: () => new Date("2026-12-14T23:30:00.000Z"),
    });
    const args = calls.findMany[0] as { where: { shopMeal: { serviceDate: Date; mealType: string } } };
    expect(args.where.shopMeal.serviceDate).toEqual(new Date("2026-12-15T00:00:00.000Z"));
    expect(args.where.shopMeal.mealType).toBe("LUNCH");
  });

  it("không có shopId thì không truy vấn", async () => {
    const { db, calls } = fakeDb([row("a", "NEW", 0)]);
    expect(await listSellerOrders("", "lunch", { db })).toEqual([]);
    expect(calls.findMany).toHaveLength(0);
  });
});

describe("sortSellerOrders", () => {
  it("giữ thứ tự cũ nhất trước trong từng nhóm", () => {
    const t = (m: number) => new Date(NOW.getTime() + m * 60_000);
    const sorted = sortSellerOrders([
      { id: "x", status: "CANCELLED" as never, createdAt: t(0) },
      { id: "y", status: "NEW" as never, createdAt: t(9) },
      { id: "z", status: "READY" as never, createdAt: t(1) },
    ]);
    expect(sorted.map((o) => o.id)).toEqual(["z", "y", "x"]);
  });

  it("đơn Đã hủy nằm sau cả đơn Ship", () => {
    const t = (m: number) => new Date(NOW.getTime() + m * 60_000);
    const sorted = sortSellerOrders([
      { id: "c", status: "CANCELLED" as never, createdAt: t(0) },
      { id: "s", status: "SHIPPED" as never, createdAt: t(5) },
      { id: "n", status: "NEW" as never, createdAt: t(9) },
    ]);
    expect(sorted.map((o) => o.id)).toEqual(["n", "s", "c"]);
  });
});

describe("countUnseenOrders / markOrderSeen", () => {
  it("đếm đơn hôm nay của đúng quán có thông báo chưa xem", async () => {
    const { db, calls } = fakeDb([]);
    expect(await countUnseenOrders("shop-a", { db, now: () => NOW })).toBe(3);
    expect(calls.count[0]).toEqual({
      where: {
        shopId: "shop-a",
        shopMeal: { serviceDate: new Date("2026-12-14T00:00:00.000Z") },
        notifications: { some: { shopId: "shop-a", isRead: false } },
      },
    });
  });

  it("chỉ đánh dấu thông báo của đơn thuộc quán đang đăng nhập", async () => {
    const { db, calls } = fakeDb([]);
    expect(await markOrderSeen("shop-a", "ord-1", ["n1", "n2"], { db, now: () => NOW })).toBe(2);
    expect(calls.updateMany[0]).toEqual({
      where: {
        id: { in: ["n1", "n2"] },
        shopId: "shop-a",
        orderId: "ord-1",
        isRead: false,
        order: { shopId: "shop-a" },
      },
      data: { isRead: true, readAt: NOW },
    });
    expect(await markOrderSeen("shop-a", "", ["n1"], { db })).toBe(0);
    expect(await markOrderSeen("", "ord-1", ["n1"], { db })).toBe(0);
    expect(await markOrderSeen("shop-a", "ord-1", [], { db })).toBe(0);
    expect(await markOrderSeen("shop-a", "ord-1", [""], { db })).toBe(0);
    expect(calls.updateMany).toHaveLength(1);
  });

  it("thông báo tạo sau mốc đã thấy (gộp/sửa đơn) vẫn còn chấm mới sau khi đánh dấu", async () => {
    // Bộ nhớ giả cho bảng notification, áp đúng điều kiện where của updateMany.
    const notes = [
      { id: "n1", shopId: "shop-a", orderId: "ord-1", isRead: false },
      { id: "n2", shopId: "shop-a", orderId: "ord-1", isRead: false },
    ];
    const db = {
      notification: {
        updateMany: async ({
          where,
        }: {
          where: { id: { in: string[] }; shopId: string; orderId: string; isRead: boolean };
        }) => {
          const hit = notes.filter(
            (n) =>
              where.id.in.includes(n.id) &&
              n.shopId === where.shopId &&
              n.orderId === where.orderId &&
              n.isRead === where.isRead,
          );
          hit.forEach((n) => (n.isRead = true));
          return { count: hit.length };
        },
      },
    } as unknown as SellerOrdersDb;

    // Trang tải lúc có n1, n2; trước khi bấm nút, khách gộp đơn tạo n3.
    const seen = ["n1", "n2"];
    notes.push({ id: "n3", shopId: "shop-a", orderId: "ord-1", isRead: false });

    expect(await markOrderSeen("shop-a", "ord-1", seen, { db, now: () => NOW })).toBe(2);
    expect(notes.filter((n) => !n.isRead).map((n) => n.id)).toEqual(["n3"]);
  });

  it("parseSeenNotificationIds từ chối dữ liệu sai và bỏ trùng", () => {
    expect(parseSeenNotificationIds(["a", "a", "b"])).toEqual(["a", "b"]);
    expect(parseSeenNotificationIds([])).toEqual([]);
    expect(parseSeenNotificationIds("a")).toBeNull();
    expect(parseSeenNotificationIds([1])).toBeNull();
    expect(parseSeenNotificationIds(["x".repeat(65)])).toBeNull();
    expect(
      parseSeenNotificationIds(Array.from({ length: MAX_SEEN_NOTIFICATION_IDS + 1 }, (_, i) => `n${i}`)),
    ).toBeNull();
  });

  it("listSellerOrders trả id các thông báo chưa xem đã nạp", async () => {
    const r = row("b", "NEW", 0, true);
    r.notifications = [{ id: "n1" }, { id: "n2" }];
    const { db } = fakeDb([r, row("c", "NEW", 1)]);
    const orders = await listSellerOrders("shop-a", "lunch", { db, now: () => NOW });
    expect(orders.find((o) => o.id === "b")?.unseenNotificationIds).toEqual(["n1", "n2"]);
    expect(orders.find((o) => o.id === "c")?.unseenNotificationIds).toEqual([]);
  });
});

describe("defaultMeal", () => {
  it("trong khung thì theo khung; ngoài khung thì theo giờ bắt đầu bữa tối", () => {
    const at = (hhmm: string) => new Date(`2026-12-14T${hhmm}:00+07:00`);
    expect(defaultMeal(at("10:00"), DEFAULT_MEAL_WINDOWS)).toBe("lunch");
    expect(defaultMeal(at("16:00"), DEFAULT_MEAL_WINDOWS)).toBe("dinner");
    expect(defaultMeal(at("07:00"), DEFAULT_MEAL_WINDOWS)).toBe("lunch");
    expect(defaultMeal(at("14:30"), DEFAULT_MEAL_WINDOWS)).toBe("lunch");
    expect(defaultMeal(at("22:00"), DEFAULT_MEAL_WINDOWS)).toBe("dinner");
  });
});
