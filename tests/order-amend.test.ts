import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequestRateLimiter } from "@/lib/auth/ratelimit";
import {
  amendOrder,
  cancelOrder,
  type AmendDb,
  type AmendDeps,
} from "@/lib/order/amend";
import { ORDER_MAX_PORTIONS } from "@/lib/order/place";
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
  setMealId: string | null;
  dishId: string | null;
  customDishIds: string[];
  kind: "RETAIL" | null;
  ordererName: string;
  itemName: string;
  unitPriceVnd: number;
  quantity: number;
  note: string | null;
  createdAt: Date;
}
interface Dish {
  id: string;
  shopId: string;
  name: string;
  priceVnd: number;
  /** Đơn giá bán lẻ (null = chưa có giá). */
  unitPriceVnd?: number | null;
  isAvailable: boolean;
  isHidden: boolean;
}
interface State {
  shopLocked: boolean;
  shopSaleMode: "ITEM" | "COMBO";
  dishes: Dish[];
  setMeals: (Omit<Dish, "shopId"> & { shopId: string; dishIds: string[] })[];
  shopMeals: { id: string; serviceDate: Date; isOpen: boolean; openAt: Date; closeAt: Date }[];
  deliveryPoints: { id: string; name: string; isHidden: boolean }[];
  priceTiers: { id: string; shopId: string; priceVnd: number; deletedAt: Date | null }[];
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
      { id: "i1", ordererName: "An", itemName: "Suất thịt kho", unitPriceVnd: 35000, quantity: 2, setMealId: "set1" },
      { id: "i2", ordererName: "An", itemName: "Suất cá", unitPriceVnd: 40000, quantity: 1, dishId: "ca" },
    ]
  ).map((i, idx) => ({
    id: `i${idx + 1}`,
    orderId: order.id,
    setMealId: null,
    dishId: null,
    customDishIds: [],
    kind: null,
    ordererName: "An",
    itemName: "Suất",
    unitPriceVnd: 10000,
    quantity: 1,
    note: null,
    createdAt: new Date(NOW.getTime() - 60_000 + idx),
    ...i,
  }));
  if (!over.totalVnd) order.totalVnd = rows.reduce((s, i) => s + i.unitPriceVnd * i.quantity, 0);
  return {
    shopLocked: false,
    shopSaleMode: "COMBO",
    dishes: [
      { id: "com", shopId: "shop1", name: "Cơm", priceVnd: 10000, isAvailable: true, isHidden: false },
      { id: "thit", shopId: "shop1", name: "Thịt kho", priceVnd: 25000, isAvailable: true, isHidden: false },
      { id: "ca", shopId: "shop1", name: "Suất cá", priceVnd: 45000, isAvailable: true, isHidden: false },
    ],
    setMeals: [
      {
        id: "set1",
        shopId: "shop1",
        name: "Suất thịt kho",
        priceVnd: 35000,
        isAvailable: true,
        isHidden: false,
        dishIds: ["com", "thit"],
      },
    ],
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
    // Mặc định quán có mức 35.000/40.000 đang bật (khớp giá các dòng tự chọn mẫu); seedCustom thêm t30/t45.
    priceTiers: [
      { id: "tDef35", shopId: "shop1", priceVnd: 35000, deletedAt: null },
      { id: "tDef40", shopId: "shop1", priceVnd: 40000, deletedAt: null },
      { id: "tOld", shopId: "shop1", priceVnd: 25000, deletedAt: new Date("2026-12-01") },
      { id: "tOther", shopId: "shop2", priceVnd: 20000, deletedAt: null },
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
      return {
        ...o,
        shop: { isLocked: s.shopLocked, saleMode: s.shopSaleMode },
        shopMeal: { ...sm },
        deliveryPoint: { name: dp.name },
      };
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
      setMeal: {
        findMany: async ({ where }: { where: { id: { in: string[] }; shopId: string } }) =>
          s.setMeals
            .filter((m) => where.id.in.includes(m.id) && m.shopId === where.shopId)
            .map((m) => ({
              ...m,
              items: m.dishIds.map((id) => ({ dish: { ...s.dishes.find((d) => d.id === id)! } })),
            })),
      },
      dish: {
        findMany: async ({ where }: { where: { id: { in: string[] }; shopId: string } }) =>
          s.dishes.filter((d) => where.id.in.includes(d.id) && d.shopId === where.shopId),
      },
      shopPriceTier: {
        findMany: async ({
          where,
        }: {
          where: { id?: { in: string[] }; shopId: string; deletedAt: null };
        }) =>
          s.priceTiers
            .filter(
              (t) =>
                (where.id === undefined || where.id.in.includes(t.id)) &&
                t.shopId === where.shopId &&
                t.deletedAt === null,
            )
            .map((t) => ({ id: t.id, priceVnd: t.priceVnd })),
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

  describe("tăng suất chỉ khi món còn bán (cùng quy tắc với placeOrder)", () => {
    const base = { code: "ABCD2345", phone: PHONE };

    it("suất bị ẩn hoặc hết: tăng bị từ chối kèm tên, giảm/đổi tên/đổi điểm giao vẫn được", async () => {
      for (const flag of [{ isHidden: true }, { isAvailable: false }]) {
        const state = seed();
        Object.assign(state.setMeals[0], flag);
        const d = deps(state);
        const up = await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 3 }] }, d);
        expect(up).toEqual({
          ok: false,
          code: "ITEM_UNAVAILABLE",
          message: "Món đã hết hoặc không còn bán, không tăng thêm được: Suất thịt kho.",
          itemNames: ["Suất thịt kho"],
        });
        expect(state.items[0].quantity).toBe(2);
        expect(state.orders[0].editedAt).toBeNull();

        const down = await amendOrder(
          {
            ...base,
            items: [{ itemId: "i1", quantity: 1, ordererName: "Ánh" }],
            deliveryPointId: "dp2",
          },
          d,
        );
        expect(down).toMatchObject({ ok: true, totalVnd: 75000, deliveryChanged: true });
        expect(state.items[0]).toMatchObject({ quantity: 1, ordererName: "Ánh" });
      }
    });

    it("món trong suất hết: tăng bị từ chối với tên món", async () => {
      const state = seed();
      state.dishes.find((x) => x.id === "thit")!.isAvailable = false;
      const r = await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 3 }] }, deps(state));
      expect(r).toMatchObject({ ok: false, code: "ITEM_UNAVAILABLE", itemNames: ["Thịt kho"] });
    });

    it("món lẻ bị ẩn: tăng bị từ chối; món lẻ còn bán thì tăng được", async () => {
      const state = seed();
      const d = deps(state);
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 2 }] }, d),
      ).toMatchObject({ ok: true, totalVnd: 2 * 35000 + 2 * 40000 });
      state.dishes.find((x) => x.id === "ca")!.isHidden = true;
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 3 }] }, d),
      ).toMatchObject({ ok: false, code: "ITEM_UNAVAILABLE", itemNames: ["Suất cá"] });
      // Món của dòng khác bị ẩn không chặn việc tăng dòng còn bán.
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 3 }] }, d),
      ).toMatchObject({ ok: true });
    });

    it("suất tự chọn nhiều món kiểu cũ (không lưu id): mã lỗi riêng, giảm/sửa tên/ghi chú vẫn được", async () => {
      const state = seed({}, [
        { ordererName: "An", itemName: "Suất tự chọn: Cơm + Thịt kho", unitPriceVnd: 35000, quantity: 2 },
      ]);
      const d = deps(state);
      const r = await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 3 }] }, d);
      expect(r).toEqual({
        ok: false,
        code: "CUSTOM_NOT_INCREASABLE",
        message: "Suất này không tăng được, vui lòng đặt thêm đơn mới",
      });
      expect(
        await amendOrder(
          { ...base, items: [{ itemId: "i1", quantity: 1, ordererName: "Bình", note: "ít cơm" }] },
          d,
        ),
      ).toMatchObject({ ok: true, totalVnd: 35000 });
      expect(state.items[0]).toMatchObject({ quantity: 1, ordererName: "Bình", note: "ít cơm" });
    });

    it("suất tự chọn nhiều món có id món: tăng được, một món hết thì báo đúng tên món", async () => {
      const state = seed({}, [
        {
          ordererName: "An",
          itemName: "Suất tự chọn: Cơm + Thịt kho",
          unitPriceVnd: 35000,
          quantity: 1,
          customDishIds: ["com", "thit"],
        },
      ]);
      const d = deps(state);
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 2 }] }, d),
      ).toMatchObject({ ok: true, totalVnd: 70000 });
      state.dishes.find((x) => x.id === "thit")!.isAvailable = false;
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 3 }] }, d),
      ).toMatchObject({ ok: false, code: "ITEM_UNAVAILABLE", itemNames: ["Thịt kho"] });
    });

    it("suất thuộc quán khác (dữ liệu lệch): coi như không còn bán", async () => {
      const state = seed();
      state.setMeals[0].shopId = "shop2";
      const r = await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 3 }] }, deps(state));
      expect(r).toMatchObject({ ok: false, code: "ITEM_UNAVAILABLE", itemNames: ["Suất thịt kho"] });
    });

    it("quán bị khóa: không tăng được, giảm và hủy vẫn được", async () => {
      const state = seed();
      state.shopLocked = true;
      const d = deps(state);
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 3 }] }, d),
      ).toMatchObject({
        ok: false,
        code: "SHOP_LOCKED",
        message: "Quán đang tạm khóa, chỉ giảm hoặc bỏ suất được.",
      });
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 1 }] }, d),
      ).toMatchObject({ ok: true });
      expect(await cancelOrder(base, d)).toMatchObject({ ok: true, status: "CANCELLED" });
    });
  });

  describe(`tổng suất của đơn sau khi tăng không quá ${ORDER_MAX_PORTIONS}`, () => {
    const base = { code: "ABCD2345", phone: PHONE };

    it("tăng làm đơn vượt giới hạn thì từ chối; đúng bằng giới hạn thì được", async () => {
      // i1 = 2, i2 = 1 → tăng i1 lên 50 thì đơn có 51 suất.
      const state = seed();
      const d = deps(state);
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: ORDER_MAX_PORTIONS }] }, d),
      ).toEqual({
        ok: false,
        code: "TOO_MANY_PORTIONS",
        message: `Mỗi đơn tối đa ${ORDER_MAX_PORTIONS} suất.`,
      });
      expect(state.items[0].quantity).toBe(2);
      expect(
        await amendOrder(
          { ...base, items: [{ itemId: "i1", quantity: ORDER_MAX_PORTIONS - 1 }] },
          d,
        ),
      ).toMatchObject({ ok: true });
      expect(state.items.reduce((sum, i) => sum + i.quantity, 0)).toBe(ORDER_MAX_PORTIONS);
    });

    it("tăng dòng này và giảm dòng khác: tính theo tổng sau khi sửa", async () => {
      const state = seed({}, [
        { ordererName: "An", itemName: "Suất thịt kho", unitPriceVnd: 35000, quantity: 30, setMealId: "set1" },
        { ordererName: "Bình", itemName: "Suất cá", unitPriceVnd: 40000, quantity: 20, dishId: "ca" },
      ]);
      const d = deps(state);
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 31 }] }, d),
      ).toMatchObject({ code: "TOO_MANY_PORTIONS" });
      expect(
        await amendOrder(
          { ...base, items: [{ itemId: "i1", quantity: 35 }, { itemId: "i2", quantity: 15 }] },
          d,
        ),
      ).toMatchObject({ ok: true });
    });

    it("đơn gộp đã quá giới hạn: giảm vẫn được, tăng thì không", async () => {
      const state = seed({}, [
        { ordererName: "An", itemName: "Suất thịt kho", unitPriceVnd: 35000, quantity: 40, setMealId: "set1" },
        { ordererName: "Bình", itemName: "Suất cá", unitPriceVnd: 40000, quantity: 30, dishId: "ca" },
      ]);
      const d = deps(state);
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 29 }] }, d),
      ).toMatchObject({ ok: true });
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 30 }] }, d),
      ).toMatchObject({ code: "TOO_MANY_PORTIONS" });
    });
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

describe("mức giá suất tự chọn và ghi chú khi sửa đơn", () => {
  const base = { code: "ABCD2345", phone: PHONE };
  // i1: suất mẫu 35.000 đ x2; i2: món lẻ (tự chọn) 40.000 đ x1; i3: tự chọn nhiều món 32.000 đ x1.
  function seedCustom() {
    const state = seed({}, [
      { ordererName: "An", itemName: "Suất thịt kho", unitPriceVnd: 35000, quantity: 2, setMealId: "set1" },
      { ordererName: "An", itemName: "Suất cá", unitPriceVnd: 40000, quantity: 1, dishId: "ca" },
      { ordererName: "Bình", itemName: "Suất tự chọn: Cơm + Thịt kho", unitPriceVnd: 32000, quantity: 1 },
    ]);
    state.priceTiers = state.priceTiers.filter((t) => !t.id.startsWith("tDef"));
    state.priceTiers.push(
      { id: "t30", shopId: "shop1", priceVnd: 30000, deletedAt: null },
      { id: "t45", shopId: "shop1", priceVnd: 45000, deletedAt: null },
    );
    return state;
  }

  it("đổi mức giá suất tự chọn: giá suất = giá mức, tổng tính lại", async () => {
    const state = seedCustom();
    const r = await amendOrder(
      {
        ...base,
        items: [
          { itemId: "i3", quantity: 1, priceTierId: "t45" },
          { itemId: "i2", quantity: 2, priceTierId: "t30" },
        ],
      },
      deps(state),
    );
    expect(r).toMatchObject({ ok: true, totalVnd: 70000 + 2 * 30000 + 45000 });
    expect(state.items[2]).toMatchObject({ unitPriceVnd: 45000, quantity: 1 });
    expect(state.items[1]).toMatchObject({ unitPriceVnd: 30000, quantity: 2 });
    // Suất không đổi mức giá giữ giá đã chụp (khác giá hiện tại của suất mẫu).
    expect(state.items[0].unitPriceVnd).toBe(35000);
    expect(state.orders[0].lastChangeSummary).toContain(
      "Đổi mức giá Suất tự chọn: Cơm + Thịt kho (Bình): 32.000 đ → 45.000 đ",
    );
  });

  it.each([
    ["không thuộc quán", "tOther"],
    ["đã xóa", "tOld"],
    ["không tồn tại", "nope"],
  ])("mức giá %s bị từ chối, không ghi gì", async (_label, tierId) => {
    const state = seedCustom();
    const before = structuredClone(state);
    const r = await amendOrder(
      { ...base, items: [{ itemId: "i2", quantity: 1, priceTierId: tierId, note: "ít cơm" }] },
      deps(state),
    );
    expect(r).toEqual({
      ok: false,
      code: "PRICE_TIER_NOT_FOUND",
      message: "Mức giá suất tự chọn không còn áp dụng. Vui lòng chọn lại mức giá.",
    });
    expect(state.items).toEqual(before.items);
    expect(state.orders).toEqual(before.orders);
    expect(state.notifications).toEqual([]);
  });

  it("suất mẫu không đổi được mức giá", async () => {
    const state = seedCustom();
    const r = await amendOrder(
      { ...base, items: [{ itemId: "i1", quantity: 2, priceTierId: "t30" }] },
      deps(state),
    );
    expect(r).toMatchObject({ ok: false, code: "NOT_CUSTOM_ITEM" });
    expect(state.items[0].unitPriceVnd).toBe(35000);
  });

  it("đổi mức giá khi quán đã đóng nhận đơn hoặc bị khóa thì từ chối", async () => {
    const closed = seedCustom();
    closed.shopMeals[0].closeAt = new Date(NOW.getTime() - 1);
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i3", quantity: 1, priceTierId: "t30" }] }, deps(closed)),
    ).toMatchObject({ ok: false, code: "NOT_OPEN_FOR_MORE" });
    const locked = seedCustom();
    locked.shopLocked = true;
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i3", quantity: 1, priceTierId: "t30" }] }, deps(locked)),
    ).toMatchObject({ ok: false, code: "SHOP_LOCKED" });
    expect(locked.items[2].unitPriceVnd).toBe(32000);
  });

  it("chọn lại đúng mức giá bằng giá đã chụp: không phải thay đổi", async () => {
    const state = seedCustom();
    state.items[2].unitPriceVnd = 30000;
    state.orders[0].totalVnd = 70000 + 40000 + 30000;
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i3", quantity: 1, priceTierId: "t30" }] }, deps(state)),
    ).toMatchObject({ ok: false, code: "NO_CHANGES" });
  });

  it("sửa ghi chú được lưu (làm sạch như placeOrder), xóa ghi chú bằng chuỗi rỗng; cả khi quán đã đóng", async () => {
    const state = seedCustom();
    state.shopMeals[0].closeAt = new Date(NOW.getTime() - 1);
    const d = deps(state);
    const r = await amendOrder(
      { ...base, items: [{ itemId: "i1", quantity: 2, note: "  ít cơm\nnhiều rau\u0007 " }] },
      d,
    );
    expect(r).toMatchObject({ ok: true, totalVnd: 70000 + 40000 + 32000 });
    expect(state.items[0]).toMatchObject({ note: "ít cơm nhiều rau", unitPriceVnd: 35000, quantity: 2 });
    expect(state.orders[0].lastChangeSummary).toBe(
      'Ghi chú Suất thịt kho (An): (trống) → "ít cơm nhiều rau"',
    );
    // Không gửi note: giữ nguyên.
    await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 1 }] }, d);
    expect(state.items[0]).toMatchObject({ note: "ít cơm nhiều rau", quantity: 1 });
    // Chuỗi rỗng / null: xóa ghi chú.
    expect(await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 1, note: "  " }] }, d)).toMatchObject({
      ok: true,
    });
    expect(state.items[0].note).toBeNull();
    // Gửi lại đúng ghi chú cũ: không có gì thay đổi.
    expect(await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 1, note: null }] }, d)).toMatchObject({
      code: "NO_CHANGES",
    });
  });

  it("ghi chú quá 200 ký tự hoặc sai kiểu bị từ chối", async () => {
    const state = seedCustom();
    const d = deps(state);
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 2, note: "a".repeat(201) }] }, d),
    ).toMatchObject({ ok: false, code: "INVALID_NOTE", message: "Ghi chú mỗi suất tối đa 200 ký tự." });
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 2, note: 5 as never }] }, d),
    ).toMatchObject({ ok: false, code: "INVALID_NOTE" });
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 2, note: "a".repeat(200) }] }, d),
    ).toMatchObject({ ok: true });
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i3", quantity: 1, priceTierId: "  " }] }, d),
    ).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });

  it("đơn tạo trước khi có mức giá: giảm/đổi tên giữ giá đã chụp dù quán đã có mức giá", async () => {
    const state = seedCustom();
    state.items[1].quantity = 3;
    state.orders[0].totalVnd = 70000 + 3 * 40000 + 32000;
    state.dishes.find((x) => x.id === "ca")!.priceVnd = 99000;
    const r = await amendOrder(
      { ...base, items: [{ itemId: "i2", quantity: 2, ordererName: "Chi" }, { itemId: "i3", quantity: 0 }] },
      deps(state),
    );
    expect(r).toMatchObject({ ok: true, totalVnd: 70000 + 2 * 40000 });
    expect(state.items.map((i) => i.unitPriceVnd)).toEqual([35000, 40000]);
  });

  it("quán có mức giá: tăng suất tự chọn với giá không còn là mức giá bị từ chối; gửi kèm mức giá thì được", async () => {
    const state = seedCustom();
    const d = deps(state);
    const before = structuredClone(state);
    // i2 giá 40.000 đ không phải mức giá đang áp dụng (30.000/45.000).
    expect(await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 2 }] }, d)).toEqual({
      ok: false,
      code: "PRICE_TIER_NOT_FOUND",
      message: "Mức giá suất tự chọn không còn áp dụng. Vui lòng chọn lại mức giá.",
    });
    expect(state.items).toEqual(before.items);
    // Suất mẫu không bị ảnh hưởng.
    expect(await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 3 }] }, d)).toMatchObject({
      ok: true,
    });
    // Đổi mức giá và tăng trong cùng một lần sửa.
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 2, priceTierId: "t45" }] }, d),
    ).toMatchObject({ ok: true, totalVnd: 3 * 35000 + 2 * 45000 + 32000 });
    // Giá đã là mức đang áp dụng: tăng tiếp được.
    expect(await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 3 }] }, d)).toMatchObject({
      ok: true,
    });
    // Mức 45.000 bị xóa: tăng bị từ chối, giảm vẫn được.
    state.priceTiers.find((t) => t.id === "t45")!.deletedAt = NOW;
    expect(await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 4 }] }, d)).toMatchObject({
      code: "PRICE_TIER_NOT_FOUND",
    });
    expect(await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 1 }] }, d)).toMatchObject({
      ok: true,
    });
    expect(state.items[1]).toMatchObject({ quantity: 1, unitPriceVnd: 45000 });
  });

  it("quán không còn mức giá nào đang bật: tăng suất tự chọn bị từ chối như mức giá đã ẩn; giảm, xóa, ghi chú vẫn được", async () => {
    const state = seed();
    state.priceTiers.forEach((t) => (t.deletedAt = new Date("2026-12-01")));
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 2 }] }, deps(state)),
    ).toMatchObject({ ok: false, code: "PRICE_TIER_NOT_FOUND" });
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 1, note: "ít cơm" }] }, deps(state)),
    ).toMatchObject({ ok: true });
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 0 }] }, deps(state)),
    ).toMatchObject({ ok: true });
  });

  it("suất mẫu đã đổi giá hoặc đổi tên: tăng bị từ chối SET_MEAL_CHANGED; giảm, ghi chú, xóa vẫn được", async () => {
    for (const change of ["price", "name"] as const) {
      const state = seed();
      const set = state.setMeals[0];
      if (change === "price") set.priceVnd = 50000;
      else set.name = "Suất đã đổi tên";
      const d = deps(state);
      expect(await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 3 }] }, d)).toEqual({
        ok: false,
        code: "SET_MEAL_CHANGED",
        message: "Suất đã đổi, vui lòng đặt thêm đơn mới",
      });
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 1, note: "ít cơm" }] }, d),
      ).toMatchObject({ ok: true });
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 0 }] }, d),
      ).toMatchObject({ ok: true });
    }
  });
});

describe("dòng món lẻ (kind RETAIL) khi sửa đơn", () => {
  const base = { code: "ABCD2345", phone: PHONE };
  // i1: món lẻ Cá kho 30.000 đ x2 (giá đã chụp); i2: suất mẫu 35.000 đ x1.
  function seedRetail(saleMode: "ITEM" | "COMBO" = "ITEM") {
    const state = seed({}, [
      { itemName: "Cá kho", unitPriceVnd: 30000, quantity: 2, dishId: "cakho", kind: "RETAIL" },
      { itemName: "Suất thịt kho", unitPriceVnd: 35000, quantity: 1, setMealId: "set1" },
    ]);
    state.shopSaleMode = saleMode;
    state.dishes.push({
      id: "cakho",
      shopId: "shop1",
      name: "Cá kho",
      priceVnd: 0,
      unitPriceVnd: 30000,
      isAvailable: true,
      isHidden: false,
    });
    return state;
  }
  const dish = (state: State) => state.dishes.find((d) => d.id === "cakho")!;

  it("tăng món lẻ khi còn bán và đúng giá đã chụp: được, giữ giá", async () => {
    for (const mode of ["ITEM", "COMBO"] as const) {
      const state = seedRetail(mode);
      const r = await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 3 }] }, deps(state));
      expect(r).toMatchObject({ ok: true, totalVnd: 3 * 30000 + 35000 });
      expect(state.items[0]).toMatchObject({ quantity: 3, unitPriceVnd: 30000 });
    }
  });

  it("quán đổi giá hoặc bỏ giá: tăng bị từ chối đúng thông báo; giảm/xóa/ghi chú vẫn được, giữ giá cũ", async () => {
    for (const price of [35000, 25000, null]) {
      const state = seedRetail();
      dish(state).unitPriceVnd = price;
      const d = deps(state);
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 3 }] }, d),
      ).toEqual({
        ok: false,
        code: "RETAIL_PRICE_CHANGED",
        message: "Giá món đã đổi, vui lòng đặt thêm đơn mới",
      });
      expect(state.items[0]).toMatchObject({ quantity: 2, unitPriceVnd: 30000 });
      expect(state.orders[0].editedAt).toBeNull();

      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 1, note: "ít cay" }] }, d),
      ).toMatchObject({ ok: true, totalVnd: 30000 + 35000 });
      expect(state.items[0]).toMatchObject({ quantity: 1, note: "ít cay", unitPriceVnd: 30000 });
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 1, note: null }] }, d),
      ).toMatchObject({ ok: true });
      expect(state.items[0].note).toBeNull();
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 0 }] }, d),
      ).toMatchObject({ ok: true, totalVnd: 35000 });
      expect(state.items.map((i) => i.id)).toEqual(["i2"]);
    }
  });

  it("nội dung thay đổi: dòng món lẻ ghi 'món', dòng suất vẫn ghi 'suất'", async () => {
    const state = seedRetail("COMBO");
    const r = await amendOrder(
      { ...base, items: [{ itemId: "i1", quantity: 3 }, { itemId: "i2", quantity: 2 }] },
      deps(state),
    );
    expect(r).toMatchObject({ ok: true });
    const summary = state.orders[0].lastChangeSummary ?? "";
    expect(summary).toMatch(/Cá kho[^;]*: 2 → 3 món/);
    expect(summary).toMatch(/Suất thịt kho[^;]*: 1 → 2 suất/);
  });

  it("món lẻ hết, bị ẩn hoặc đã xóa: tăng bị từ chối kèm tên món", async () => {
    for (const change of [{ isAvailable: false }, { isHidden: true }]) {
      const state = seedRetail();
      Object.assign(dish(state), change);
      expect(
        await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 3 }] }, deps(state)),
      ).toMatchObject({ ok: false, code: "ITEM_UNAVAILABLE", itemNames: ["Cá kho"] });
    }
    const state = seedRetail();
    state.items[0].dishId = null; // món đã bị xóa (SetNull)
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 3 }] }, deps(state)),
    ).toMatchObject({ ok: false, code: "ITEM_UNAVAILABLE", itemNames: ["Cá kho"] });
  });

  it("món lẻ không đổi được mức giá (không phải suất tự chọn)", async () => {
    const state = seedRetail("COMBO");
    state.priceTiers.push({ id: "t30", shopId: "shop1", priceVnd: 30000, deletedAt: null });
    expect(
      await amendOrder(
        { ...base, items: [{ itemId: "i1", quantity: 2, priceTierId: "t30" }] },
        deps(state),
      ),
    ).toMatchObject({ ok: false, code: "NOT_CUSTOM_ITEM" });
  });

  it("dòng suất ở quán đã chuyển sang bán món lẻ: không tăng, không đổi mức giá; giảm/xóa/ghi chú vẫn được", async () => {
    const state = seedRetail("ITEM");
    state.items.push({
      ...state.items[1],
      id: "i3",
      setMealId: null,
      itemName: "Suất tự chọn: Cơm + Thịt kho",
      customDishIds: ["com", "thit"],
      unitPriceVnd: 32000,
      createdAt: new Date(NOW.getTime() - 1000),
    });
    state.orders[0].totalVnd += 32000;
    state.priceTiers.push({ id: "t30", shopId: "shop1", priceVnd: 30000, deletedAt: null });
    const d = deps(state);
    for (const items of [
      [{ itemId: "i2", quantity: 2 }],
      [{ itemId: "i3", quantity: 2 }],
      [{ itemId: "i3", quantity: 1, priceTierId: "t30" }],
    ]) {
      expect(await amendOrder({ ...base, items }, d)).toEqual({
        ok: false,
        code: "SALE_MODE_RETIRED",
        message: "Quán không còn bán kiểu này, chỉ giảm, bỏ hoặc sửa ghi chú được.",
      });
    }
    expect(state.orders[0].editedAt).toBeNull();
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i3", quantity: 1, note: "thêm rau" }] }, d),
    ).toMatchObject({ ok: true });
    expect(state.items.find((i) => i.id === "i3")).toMatchObject({ note: "thêm rau", unitPriceVnd: 32000 });
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 0 }] }, d),
    ).toMatchObject({ ok: true, totalVnd: 2 * 30000 + 32000 });
    // Món lẻ trong cùng đơn vẫn tăng được.
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i1", quantity: 4 }] }, d),
    ).toMatchObject({ ok: true, totalVnd: 4 * 30000 + 32000 });
  });

  it("quán COMBO: dòng suất vẫn tăng được như cũ", async () => {
    const state = seedRetail("COMBO");
    expect(
      await amendOrder({ ...base, items: [{ itemId: "i2", quantity: 2 }] }, deps(state)),
    ).toMatchObject({ ok: true, totalVnd: 2 * 30000 + 2 * 35000 });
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
      cancelledBy: "CUSTOMER",
      statusChangedBy: "CUSTOMER",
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
