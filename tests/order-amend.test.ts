import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequestRateLimiter } from "@/lib/auth/ratelimit";
import {
  amendOrder,
  cancelOrder,
  type AmendDb,
  type AmendDeps,
} from "@/lib/order/amend";
import { subscribeShopEvents, type ShopEvent } from "@/lib/order/events";
import { advanceOrderStatus, type AdvanceStatusDb } from "@/lib/order/status";

type Status = "NEW" | "COOKING" | "READY" | "SHIPPED" | "CANCELLED";

interface Order {
  id: string;
  code: string;
  shopId: string;
  shopMealId: string;
  deliveryPointId: string;
  phoneNormalized: string;
  status: Status;
  totalVnd: number;
  deliveryChanged: boolean;
  editedAt: Date | null;
  lastChangeSummary: string | null;
}
interface Item {
  id: string;
  orderId: string;
  ordererName: string;
  itemName: string;
  unitPriceVnd: number;
  quantity: number;
  createdAt: Date;
}
interface State {
  shopMeals: { id: string; serviceDate: Date; isOpen: boolean; openAt: Date; closeAt: Date }[];
  deliveryPoints: { id: string; name: string; isHidden: boolean }[];
  orders: Order[];
  items: Item[];
  notifications: { shopId: string; orderId: string; type: string; title: string; body: string }[];
  locks: unknown[][];
}

const PHONE = "0912345678";
const NOW = new Date("2026-12-14T10:00:00+07:00");
const TODAY = new Date("2026-12-14T00:00:00.000Z");

function seed(over: Partial<Order> = {}, items?: Partial<Item>[]): State {
  const order: Order = {
    id: "o1",
    code: "ABCD2345",
    shopId: "shop1",
    shopMealId: "sm1",
    deliveryPointId: "dp1",
    phoneNormalized: PHONE,
    status: "NEW",
    totalVnd: 0,
    deliveryChanged: false,
    editedAt: null,
    lastChangeSummary: null,
    ...over,
  };
  const rows: Item[] = (
    items ?? [
      { id: "i1", ordererName: "An", itemName: "Suất thịt kho", unitPriceVnd: 35000, quantity: 2 },
      { id: "i2", ordererName: "An", itemName: "Suất cá", unitPriceVnd: 40000, quantity: 1 },
    ]
  ).map((i, idx) => ({
    id: `i${idx + 1}`,
    orderId: order.id,
    ordererName: "An",
    itemName: "Suất",
    unitPriceVnd: 10000,
    quantity: 1,
    createdAt: new Date(NOW.getTime() - 60_000 + idx),
    ...i,
  }));
  if (!over.totalVnd) order.totalVnd = rows.reduce((s, i) => s + i.unitPriceVnd * i.quantity, 0);
  return {
    shopMeals: [
      {
        id: "sm1",
        serviceDate: TODAY,
        isOpen: true,
        openAt: new Date("2026-12-14T09:00:00+07:00"),
        closeAt: new Date("2026-12-14T11:00:00+07:00"),
      },
    ],
    deliveryPoints: [
      { id: "dp1", name: "Cổng A", isHidden: false },
      { id: "dp2", name: "Cổng B", isHidden: false },
      { id: "dpHidden", name: "Cổng cũ", isHidden: true },
    ],
    orders: [order],
    items: rows,
    notifications: [],
    locks: [],
  };
}

interface Hooks {
  /**
   * Chạy ngay trước update có điều kiện trên Order (giả lập quán commit cùng lúc).
   * Được gọi trên cả dữ liệu đã commit lẫn bản transaction đang thấy.
   */
  beforeOrderUpdate?: (s: State) => void;
}

/** Fake Prisma: transaction chạy trên bản sao và chỉ ghi lại khi thành công. */
function fakeDb(state: State, hooks: Hooks = {}): AmendDb {
  function tx(s: State) {
    const committed = state;
    const pickOrder = (o: Order) => {
      const sm = s.shopMeals.find((m) => m.id === o.shopMealId)!;
      const dp = s.deliveryPoints.find((d) => d.id === o.deliveryPointId)!;
      return { ...o, shopMeal: { ...sm }, deliveryPoint: { name: dp.name } };
    };
    return {
      $executeRaw: async (_strings: TemplateStringsArray, ...values: unknown[]) => {
        s.locks.push(values);
        return 1;
      },
      order: {
        findUnique: async ({ where }: { where: { id?: string; code?: string } }) => {
          const o = s.orders.find((x) =>
            where.id !== undefined ? x.id === where.id : x.code === where.code,
          );
          return o ? pickOrder(o) : null;
        },
        updateMany: async ({
          where,
          data,
        }: {
          where: { id: string; status?: { in: Status[] } | Status; shopId?: string };
          data: Partial<Order>;
        }) => {
          if (hooks.beforeOrderUpdate) {
            hooks.beforeOrderUpdate(committed);
            hooks.beforeOrderUpdate(s);
          }
          hooks.beforeOrderUpdate = undefined;
          const hit = s.orders.filter(
            (o) =>
              o.id === where.id &&
              (where.shopId === undefined || o.shopId === where.shopId) &&
              (where.status === undefined ||
                (typeof where.status === "string"
                  ? o.status === where.status
                  : where.status.in.includes(o.status))),
          );
          hit.forEach((o) => Object.assign(o, data));
          return { count: hit.length };
        },
        findFirst: async ({ where }: { where: { id: string; shopId: string } }) => {
          const o = s.orders.find((x) => x.id === where.id && x.shopId === where.shopId);
          return o ? { id: o.id, status: o.status } : null;
        },
      },
      orderItem: {
        findMany: async ({ where }: { where: { orderId: string } }) =>
          s.items
            .filter((i) => i.orderId === where.orderId)
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
            .map((i) => ({ ...i })),
        update: async ({ where, data }: { where: { id: string }; data: Partial<Item> }) => {
          const i = s.items.find((x) => x.id === where.id)!;
          Object.assign(i, data);
          return i;
        },
        delete: async ({ where }: { where: { id: string } }) => {
          const idx = s.items.findIndex((x) => x.id === where.id);
          return s.items.splice(idx, 1)[0];
        },
      },
      deliveryPoint: {
        findUnique: async ({ where }: { where: { id: string } }) =>
          s.deliveryPoints.find((d) => d.id === where.id) ?? null,
      },
      notification: {
        create: async ({ data }: { data: State["notifications"][number] }) => {
          s.notifications.push(data);
          return data;
        },
      },
    };
  }
  return {
    $transaction: async (fn) => {
      const copy = structuredClone(state);
      const result = await fn(tx(copy) as never);
      Object.assign(state, copy);
      return result;
    },
  };
}

function deps(state: State, extra: Partial<AmendDeps> & { hooks?: Hooks } = {}): AmendDeps {
  return {
    db: fakeDb(state, extra.hooks),
    now: () => NOW,
    limiter: extra.limiter ?? createRequestRateLimiter(1000),
    ip: extra.ip ?? "1.2.3.4",
  };
}

function sellerDb(state: State): AdvanceStatusDb {
  return fakeDb(state) as unknown as AdvanceStatusDb;
}

let unsubscribe: (() => void) | null = null;
function listen(shopId = "shop1"): ShopEvent[] {
  const events: ShopEvent[] = [];
  unsubscribe = subscribeShopEvents(shopId, (e) => events.push(e));
  return events;
}
afterEach(() => {
  unsubscribe?.();
  unsubscribe = null;
});

describe("amendOrder", () => {
  it("đổi số lượng và điểm giao: tổng tiền đúng, giữ giá suất cũ", async () => {
    const state = seed();
    const events = listen();
    const r = await amendOrder(
      {
        code: "abcd2345",
        phone: "091 234 5678",
        items: [{ itemId: "i1", quantity: 3 }],
        deliveryPointId: "dp2",
      },
      deps(state),
    );
    expect(r).toMatchObject({
      ok: true,
      orderId: "o1",
      status: "NEW",
      cancelled: false,
      totalVnd: 3 * 35000 + 40000,
      deliveryChanged: true,
    });
    const o = state.orders[0];
    expect(o.totalVnd).toBe(145000);
    expect(o.deliveryPointId).toBe("dp2");
    expect(o.deliveryChanged).toBe(true);
    expect(o.editedAt).toEqual(NOW);
    expect(o.lastChangeSummary).toContain("Suất thịt kho (An): 2 → 3 suất");
    expect(o.lastChangeSummary).toContain("Đổi điểm giao: Cổng A → Cổng B");
    expect(state.items.find((i) => i.id === "i1")).toMatchObject({
      quantity: 3,
      unitPriceVnd: 35000,
    });
    expect(state.locks).toEqual([["sm1", PHONE]]);
    expect(state.notifications).toHaveLength(1);
    expect(state.notifications[0]).toMatchObject({
      shopId: "shop1",
      orderId: "o1",
      type: "ORDER_AMENDED",
      title: "Đơn ABCD2345 được khách sửa",
    });
    expect(events.map((e) => [e.type, e.orderId])).toEqual([["ORDER_AMENDED", "o1"]]);
  });

  it("giảm số lượng và bỏ một suất: tính lại tổng từ giá đã lưu", async () => {
    const state = seed();
    const r = await amendOrder(
      { code: "ABCD2345", phone: PHONE, items: [{ itemId: "i1", quantity: 1 }, { itemId: "i2", quantity: 0 }] },
      deps(state),
    );
    expect(r).toMatchObject({ ok: true, totalVnd: 35000 });
    expect(state.items.map((i) => i.id)).toEqual(["i1"]);
    expect(state.orders[0].lastChangeSummary).toContain("Bỏ 1 Suất cá (An)");
  });

  it("bỏ hết suất thì đơn thành CANCELLED", async () => {
    const state = seed();
    const events = listen();
    const r = await amendOrder(
      { code: "ABCD2345", phone: PHONE, items: [{ itemId: "i1", quantity: 0 }, { itemId: "i2", quantity: 0 }] },
      deps(state),
    );
    expect(r).toMatchObject({ ok: true, status: "CANCELLED", cancelled: true });
    expect(state.orders[0].status).toBe("CANCELLED");
    expect(state.orders[0].lastChangeSummary).toMatch(/^Khách bỏ hết suất, đơn bị hủy/);
    expect(state.notifications.map((n) => n.type)).toEqual(["ORDER_CANCELLED"]);
    expect(events.map((e) => e.type)).toEqual(["ORDER_CANCELLED"]);
  });

  it("đơn gộp nhiều người: sửa/bỏ giữ đúng tên từng suất còn lại, đổi tên từng suất", async () => {
    const state = seed({}, [
      { ordererName: "An", itemName: "Suất thịt kho", unitPriceVnd: 35000, quantity: 1 },
      { ordererName: "Bình", itemName: "Suất thịt kho", unitPriceVnd: 35000, quantity: 2 },
      { ordererName: "Chi", itemName: "Suất cá", unitPriceVnd: 40000, quantity: 1 },
    ]);
    const r = await amendOrder(
      {
        code: "ABCD2345",
        phone: PHONE,
        items: [
          { itemId: "i1", quantity: 0 },
          { itemId: "i2", quantity: 1 },
          { itemId: "i3", quantity: 1, ordererName: "  Chi   Mai " },
        ],
      },
      deps(state),
    );
    expect(r).toMatchObject({ ok: true, totalVnd: 35000 + 40000 });
    expect(state.items.map((i) => [i.itemName, i.ordererName, i.quantity])).toEqual([
      ["Suất thịt kho", "Bình", 1],
      ["Suất cá", "Chi Mai", 1],
    ]);
    const summary = state.orders[0].lastChangeSummary!;
    expect(summary).toContain("Bỏ 1 Suất thịt kho (An)");
    expect(summary).toContain("Suất thịt kho (Bình): 2 → 1 suất");
    expect(summary).toContain("Đổi tên Suất cá: Chi → Chi Mai");
  });

  it.each(["READY", "SHIPPED", "CANCELLED"] as const)("từ chối khi đơn ở %s", async (status) => {
    const state = seed({ status });
    const before = structuredClone(state);
    const events = listen();
    const r = await amendOrder(
      { code: "ABCD2345", phone: PHONE, items: [{ itemId: "i1", quantity: 1 }] },
      deps(state),
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.message).toBe(
      {
        READY: "Quán đã làm xong, không sửa được.",
        SHIPPED: "Đơn đã giao ship, không sửa được.",
        CANCELLED: "Đơn đã bị hủy, không sửa được.",
      }[status],
    );
    const c = await cancelOrder({ code: "ABCD2345", phone: PHONE }, deps(state));
    expect(c).toMatchObject({ ok: false });
    if (!c.ok) expect(c.message).toMatch(/không hủy được\.$/);
    expect(state.orders).toEqual(before.orders);
    expect(state.items).toEqual(before.items);
    expect(state.notifications).toEqual([]);
    expect(events).toEqual([]);
  });

  it("cho phép sửa khi đơn đang COOKING", async () => {
    const state = seed({ status: "COOKING" });
    const r = await amendOrder(
      { code: "ABCD2345", phone: PHONE, items: [{ itemId: "i2", quantity: 0 }] },
      deps(state),
    );
    expect(r).toMatchObject({ ok: true, status: "COOKING", totalVnd: 70000 });
  });

  it("số điện thoại khác thì không sửa/hủy được", async () => {
    const state = seed();
    const before = structuredClone(state);
    const r = await amendOrder(
      { code: "ABCD2345", phone: "0987654321", items: [{ itemId: "i1", quantity: 1 }] },
      deps(state),
    );
    expect(r).toMatchObject({ ok: false, code: "ORDER_NOT_FOUND" });
    const c = await cancelOrder({ code: "ABCD2345", phone: "0987654321" }, deps(state));
    expect(c).toMatchObject({
      ok: false,
      code: "ORDER_NOT_FOUND",
      message: "Không tìm thấy đơn hôm nay của số điện thoại này.",
    });
    expect(state.orders).toEqual(before.orders);
    expect(state.locks).toEqual([]);
  });

  it("chỉ đơn hôm nay (giờ VN): đơn hôm qua không sửa được", async () => {
    const state = seed();
    state.shopMeals[0].serviceDate = new Date("2026-12-13T00:00:00.000Z");
    const r = await cancelOrder({ code: "ABCD2345", phone: PHONE }, deps(state));
    expect(r).toMatchObject({ ok: false, code: "ORDER_NOT_FOUND" });
    expect(state.orders[0].status).toBe("NEW");
  });

  it("suất không thuộc đơn, điểm giao ẩn, tên rỗng, số lượng sai, không đổi gì", async () => {
    const state = seed();
    const d = deps(state);
    const base = { code: "ABCD2345", phone: PHONE };
    expect(await amendOrder({ ...base, items: [{ itemId: "x", quantity: 1 }] }, d)).toMatchObject({
      code: "ITEM_NOT_FOUND",
    });
    expect(await amendOrder({ ...base, deliveryPointId: "dpHidden" }, d)).toMatchObject({
      code: "DELIVERY_POINT_NOT_FOUND",
    });
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 1, ordererName: "  " }] }, d),
    ).toMatchObject({ code: "INVALID_NAME" });
    expect(await amendOrder({ ...base, items: [{ itemId: "i1", quantity: -1 }] }, d)).toMatchObject({
      code: "INVALID_QUANTITY",
    });
    expect(await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 1.5 }] }, d)).toMatchObject({
      code: "INVALID_QUANTITY",
    });
    expect(await amendOrder(base, d)).toMatchObject({ code: "NO_CHANGES" });
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 2 }], deliveryPointId: "dp1" }, d),
    ).toMatchObject({ code: "NO_CHANGES" });
    expect(await amendOrder({ ...base, phone: "123" }, d)).toMatchObject({ code: "INVALID_PHONE" });
    expect(state.orders[0].editedAt).toBeNull();
  });

  it("tăng số lượng khi quán đã đóng nhận đơn thì từ chối, giảm thì vẫn được", async () => {
    const state = seed();
    state.shopMeals[0].closeAt = new Date(NOW.getTime() - 1);
    const d = deps(state);
    const up = await amendOrder(
      { code: "ABCD2345", phone: PHONE, items: [{ itemId: "i1", quantity: 3 }] },
      d,
    );
    expect(up).toMatchObject({ ok: false, code: "NOT_OPEN_FOR_MORE" });
    const down = await amendOrder(
      { code: "ABCD2345", phone: PHONE, items: [{ itemId: "i1", quantity: 1 }] },
      d,
    );
    expect(down).toMatchObject({ ok: true, totalVnd: 75000 });
  });

  it("dùng chung giới hạn IP: hết lượt thì từ chối trước khi đọc DB", async () => {
    const state = seed();
    const limiter = createRequestRateLimiter(1);
    const db = fakeDb(state);
    const spy = vi.spyOn(db, "$transaction");
    const d: AmendDeps = { db, now: () => NOW, limiter, ip: "9.9.9.9" };
    expect(await cancelOrder({ code: "ABCD2345", phone: "0987654321" }, d)).toMatchObject({
      code: "ORDER_NOT_FOUND",
    });
    const r = await cancelOrder({ code: "ABCD2345", phone: PHONE }, d);
    expect(r).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(state.orders[0].status).toBe("NEW");
  });
});

describe("cancelOrder", () => {
  it("hủy đơn NEW: CANCELLED, báo quán và phát SSE", async () => {
    const state = seed();
    const events = listen();
    const r = await cancelOrder({ code: "ABCD2345", phone: PHONE }, deps(state));
    expect(r).toMatchObject({ ok: true, status: "CANCELLED", cancelled: true });
    expect(state.orders[0]).toMatchObject({
      status: "CANCELLED",
      editedAt: NOW,
      lastChangeSummary: "Khách hủy đơn.",
    });
    expect(state.notifications).toEqual([
      {
        shopId: "shop1",
        orderId: "o1",
        type: "ORDER_CANCELLED",
        title: "Đơn ABCD2345 bị khách hủy",
        body: "Khách hủy đơn.",
      },
    ]);
    expect(events.map((e) => e.type)).toEqual(["ORDER_CANCELLED"]);
  });
});

describe("quán bấm Làm xong cùng lúc khách sửa/hủy: chỉ một bên thắng", () => {
  it("quán thắng: khách hủy nhận thông báo tiếng Việt, không ghi gì", async () => {
    const state = seed({ status: "COOKING" });
    const events = listen();
    const r = await cancelOrder(
      { code: "ABCD2345", phone: PHONE },
      deps(state, {
        hooks: {
          // Quán commit READY ngay sau khi khách đọc đơn, trước update có điều kiện.
          beforeOrderUpdate: (s) => {
            s.orders[0].status = "READY";
          },
        },
      }),
    );
    expect(r).toMatchObject({
      ok: false,
      code: "ORDER_READY",
      message: "Quán đã làm xong, không hủy được.",
    });
    expect(state.orders[0].status).toBe("READY");
    expect(state.notifications).toEqual([]);
    expect(events).toEqual([]);
  });

  it("quán thắng: khách sửa nhận thông báo tiếng Việt, suất giữ nguyên", async () => {
    const state = seed({ status: "COOKING" });
    const r = await amendOrder(
      { code: "ABCD2345", phone: PHONE, items: [{ itemId: "i1", quantity: 1 }] },
      deps(state, { hooks: { beforeOrderUpdate: (s) => (s.orders[0].status = "READY") } }),
    );
    expect(r).toMatchObject({ ok: false, message: "Quán đã làm xong, không sửa được." });
    expect(state.items.find((i) => i.id === "i1")!.quantity).toBe(2);
    expect(state.orders[0].editedAt).toBeNull();
  });

  it("khách thắng: quán bấm Làm xong sau đó bị từ chối bằng thông báo tiếng Việt", async () => {
    const state = seed({ status: "COOKING" });
    const r = await cancelOrder({ code: "ABCD2345", phone: PHONE }, deps(state));
    expect(r).toMatchObject({ ok: true, status: "CANCELLED" });
    const seller = await advanceOrderStatus(sellerDb(state), {
      shopId: "shop1",
      orderId: "o1",
      seenStatus: "COOKING" as never,
    });
    expect(seller).toMatchObject({ ok: false, code: "ORDER_CANCELLED" });
    if (!seller.ok) expect(seller.message).toMatch(/Đơn đã bị hủy/);
    expect(state.orders[0].status).toBe("CANCELLED");
  });
});
