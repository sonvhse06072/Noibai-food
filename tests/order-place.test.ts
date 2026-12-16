import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  ORDER_MAX_PORTIONS,
  ORDER_NOTE_MAX,
  placeOrder,
  type PlaceOrderDb,
  type PlaceOrderInput,
} from "@/lib/order/place";
import { isCustomItem, isLegacyCustomItem, isRetailItem } from "@/lib/order/custom-item";

function vn(hhmm: string, date = "2026-12-14"): Date {
  return new Date(`${date}T${hhmm}:00+07:00`);
}
function day(date = "2026-12-14"): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

type Status = "NEW" | "COOKING" | "READY" | "SHIPPED" | "CANCELLED";

interface State {
  shops: { id: string; isLocked: boolean; saleMode: "ITEM" | "COMBO" }[];
  shopMeals: {
    id: string;
    shopId: string;
    serviceDate: Date;
    mealType: "LUNCH" | "DINNER";
    openAt: Date;
    closeAt: Date;
    isOpen: boolean;
  }[];
  deliveryPoints: { id: string; isHidden: boolean }[];
  dishes: {
    id: string;
    shopId: string;
    name: string;
    priceVnd: number | null;
    unitPriceVnd?: number | null;
    isAvailable: boolean;
    isHidden: boolean;
  }[];
  priceTiers: { id: string; shopId: string; priceVnd: number; deletedAt: Date | null }[];
  setMeals: {
    id: string;
    shopId: string;
    name: string;
    priceVnd: number;
    isAvailable: boolean;
    isHidden: boolean;
    dishIds: string[];
  }[];
  orders: {
    id: string;
    code: string;
    shopId: string;
    shopMealId: string;
    deliveryPointId: string;
    phoneNormalized: string;
    status: Status;
    totalVnd: number;
    deliveryChanged: boolean;
    createdAt: Date;
  }[];
  orderItems: {
    id: string;
    orderId: string;
    setMealId: string | null;
    dishId: string | null;
    kind?: "RETAIL" | null;
    ordererName: string;
    itemName: string;
    unitPriceVnd: number;
    quantity: number;
    note: string | null;
  }[];
  knownPhones: {
    phoneNormalized: string;
    lastCustomerName: string | null;
    lastDeliveryPointId: string | null;
    orderCount: number;
    lastOrderAt: Date | null;
  }[];
  notifications: { shopId: string; orderId: string; type: string; title: string; body: string }[];
  locks: unknown[][];
  /** shopId của mỗi lần đọc mức giá (trong transaction). */
  tierChecks: string[];
}

function seed(): State {
  const meal = (id: string, shopId: string, mealType: "LUNCH" | "DINNER", isOpen = true) => ({
    id,
    shopId,
    serviceDate: day(),
    mealType,
    openAt: mealType === "LUNCH" ? vn("09:00") : vn("15:00"),
    closeAt: mealType === "LUNCH" ? vn("14:00") : vn("21:00"),
    isOpen,
  });
  return {
    shops: [
      { id: "shop-a", isLocked: false, saleMode: "COMBO" },
      { id: "shop-b", isLocked: false, saleMode: "COMBO" },
      { id: "shop-locked", isLocked: true, saleMode: "COMBO" },
      { id: "shop-closed", isLocked: false, saleMode: "COMBO" },
      { id: "shop-none", isLocked: false, saleMode: "COMBO" },
      { id: "shop-item", isLocked: false, saleMode: "ITEM" },
    ],
    shopMeals: [
      meal("sm-a-lunch", "shop-a", "LUNCH"),
      meal("sm-a-dinner", "shop-a", "DINNER"),
      meal("sm-b-lunch", "shop-b", "LUNCH"),
      meal("sm-locked-lunch", "shop-locked", "LUNCH"),
      meal("sm-closed-lunch", "shop-closed", "LUNCH", false),
      meal("sm-item-lunch", "shop-item", "LUNCH"),
    ],
    deliveryPoints: [
      { id: "dp-1", isHidden: false },
      { id: "dp-2", isHidden: false },
      { id: "dp-hidden", isHidden: true },
    ],
    dishes: [
      { id: "d-rice", shopId: "shop-a", name: "Cơm trắng", priceVnd: 10000, isAvailable: true, isHidden: false },
      { id: "d-pork", shopId: "shop-a", name: "Thịt kho", priceVnd: 25000, isAvailable: true, isHidden: false },
      { id: "d-egg", shopId: "shop-a", name: "Trứng rán", priceVnd: 8000, isAvailable: false, isHidden: false },
      { id: "d-fish", shopId: "shop-a", name: "Cá kho", priceVnd: 30000, isAvailable: true, isHidden: true },
      { id: "d-b", shopId: "shop-b", name: "Bún chả", priceVnd: 40000, isAvailable: true, isHidden: false },
      { id: "d-veg", shopId: "shop-a", name: "Rau muống", priceVnd: null, isAvailable: true, isHidden: false },
      // Món lẻ (có đơn giá) của quán COMBO.
      { id: "d-tea", shopId: "shop-a", name: "Trà đá", priceVnd: null, unitPriceVnd: 5000, isAvailable: true, isHidden: false },
      { id: "d-coke", shopId: "shop-a", name: "Coca", priceVnd: null, unitPriceVnd: 12000, isAvailable: false, isHidden: false },
      { id: "d-beer", shopId: "shop-a", name: "Bia", priceVnd: null, unitPriceVnd: 20000, isAvailable: true, isHidden: true },
      // Quán ITEM.
      { id: "d-pho", shopId: "shop-item", name: "Phở bò", priceVnd: null, unitPriceVnd: 45000, isAvailable: true, isHidden: false },
      { id: "d-quay", shopId: "shop-item", name: "Quẩy", priceVnd: null, unitPriceVnd: null, isAvailable: true, isHidden: false },
    ],
    priceTiers: [
      { id: "t-35", shopId: "shop-a", priceVnd: 35000, deletedAt: null },
      { id: "t-45", shopId: "shop-a", priceVnd: 45000, deletedAt: null },
      { id: "t-old", shopId: "shop-a", priceVnd: 30000, deletedAt: new Date("2026-12-01T00:00:00Z") },
      { id: "t-b", shopId: "shop-b", priceVnd: 40000, deletedAt: null },
      { id: "t-item", shopId: "shop-item", priceVnd: 40000, deletedAt: null },
    ],
    setMeals: [
      { id: "s-pork", shopId: "shop-a", name: "Suất thịt kho", priceVnd: 35000, isAvailable: true, isHidden: false, dishIds: ["d-rice", "d-pork"] },
      { id: "s-egg", shopId: "shop-a", name: "Suất trứng", priceVnd: 20000, isAvailable: true, isHidden: false, dishIds: ["d-rice", "d-egg"] },
      { id: "s-hidden", shopId: "shop-a", name: "Suất ẩn", priceVnd: 50000, isAvailable: true, isHidden: true, dishIds: ["d-rice"] },
      { id: "s-b", shopId: "shop-b", name: "Suất bún", priceVnd: 45000, isAvailable: true, isHidden: false, dishIds: ["d-b"] },
      { id: "s-item", shopId: "shop-item", name: "Suất phở", priceVnd: 50000, isAvailable: true, isHidden: false, dishIds: ["d-quay"] },
    ],
    orders: [],
    orderItems: [],
    knownPhones: [],
    notifications: [],
    locks: [],
    tierChecks: [],
  };
}

type W = Record<string, unknown>;

function fakeDb(state: State) {
  let seq = 0;
  let clock = 0;
  const nextId = (p: string) => `${p}-${++seq}`;
  let chain: Promise<unknown> = Promise.resolve();

  const tx = {
    $executeRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      state.locks.push(values);
      return Promise.resolve(1);
    },
    mealWindow: {
      async findMany() {
        return [];
      },
      async upsert() {
        throw new Error("not used");
      },
    },
    shop: {
      async findUnique({ where }: { where: { id: string } }) {
        return state.shops.find((s) => s.id === where.id) ?? null;
      },
    },
    shopMeal: {
      async findUnique({
        where,
      }: {
        where: { shopId_serviceDate_mealType: { shopId: string; serviceDate: Date; mealType: string } };
      }) {
        const k = where.shopId_serviceDate_mealType;
        return (
          state.shopMeals.find(
            (m) =>
              m.shopId === k.shopId &&
              m.serviceDate.getTime() === k.serviceDate.getTime() &&
              m.mealType === k.mealType,
          ) ?? null
        );
      },
    },
    deliveryPoint: {
      async findUnique({ where }: { where: { id: string } }) {
        return state.deliveryPoints.find((d) => d.id === where.id) ?? null;
      },
    },
    setMeal: {
      async findMany({ where }: { where: { id: { in: string[] }; shopId: string } }) {
        return state.setMeals
          .filter((s) => where.id.in.includes(s.id) && s.shopId === where.shopId)
          .map((s) => ({
            ...s,
            items: s.dishIds.map((id) => ({ dish: { ...state.dishes.find((d) => d.id === id)! } })),
          }));
      },
    },
    dish: {
      async findMany({ where }: { where: { id: { in: string[] }; shopId: string } }) {
        return state.dishes
          .filter((d) => where.id.in.includes(d.id) && d.shopId === where.shopId)
          .map((d) => ({ ...d, unitPriceVnd: d.unitPriceVnd ?? null }));
      },
    },
    shopPriceTier: {
      async findMany({
        where,
      }: {
        where: { id: { in: string[] }; shopId: string; deletedAt: null };
      }) {
        expect(where.deletedAt).toBeNull();
        state.tierChecks.push(where.shopId);
        return state.priceTiers
          .filter((t) => where.id.in.includes(t.id) && t.shopId === where.shopId && t.deletedAt === null)
          .map((t) => ({ id: t.id, priceVnd: t.priceVnd }));
      },
    },
    order: {
      async findFirst({
        where,
      }: {
        where: { shopMealId: string; phoneNormalized: string; status: { in: Status[] } };
      }) {
        const found = state.orders
          .filter(
            (o) =>
              o.shopMealId === where.shopMealId &&
              o.phoneNormalized === where.phoneNormalized &&
              where.status.in.includes(o.status),
          )
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return found[0] ? { ...found[0] } : null;
      },
      async count({ where }: { where: { shopMealId: string; phoneNormalized: string } }) {
        return state.orders.filter(
          (o) => o.shopMealId === where.shopMealId && o.phoneNormalized === where.phoneNormalized,
        ).length;
      },
      async create({ data }: { data: W }) {
        if (state.orders.some((o) => o.code === data.code)) {
          throw new Prisma.PrismaClientKnownRequestError("Unique constraint", {
            code: "P2002",
            clientVersion: "test",
            meta: { target: ["code"] },
          });
        }
        const row = {
          id: nextId("order"),
          status: "NEW" as Status,
          deliveryChanged: false,
          createdAt: new Date(++clock),
          ...(data as object),
        } as State["orders"][number];
        state.orders.push(row);
        return { ...row };
      },
      async updateMany({
        where,
        data,
      }: {
        where: { id: string; status: { in: Status[] } };
        data: W;
      }) {
        const row = state.orders.find((o) => o.id === where.id && where.status.in.includes(o.status));
        if (!row) return { count: 0 };
        for (const [k, v] of Object.entries(data)) {
          if (v && typeof v === "object" && "increment" in v) {
            (row as unknown as Record<string, number>)[k] += (v as { increment: number }).increment;
          } else {
            (row as unknown as W)[k] = v;
          }
        }
        return { count: 1 };
      },
      async findUniqueOrThrow({ where }: { where: { id: string } }) {
        return { ...state.orders.find((o) => o.id === where.id)! };
      },
    },
    orderItem: {
      async aggregate({ where }: { where: { orderId: string } }) {
        const items = state.orderItems.filter((i) => i.orderId === where.orderId);
        return { _sum: { quantity: items.length ? items.reduce((s, i) => s + i.quantity, 0) : null } };
      },
      async createMany({ data }: { data: W[] }) {
        for (const d of data) {
          state.orderItems.push({ id: nextId("item"), ...(d as object) } as State["orderItems"][number]);
        }
        return { count: data.length };
      },
    },
    knownPhone: {
      async upsert({
        where,
        create,
        update,
      }: {
        where: { phoneNormalized: string };
        create: State["knownPhones"][number];
        update: W;
      }) {
        const row = state.knownPhones.find((k) => k.phoneNormalized === where.phoneNormalized);
        if (!row) {
          state.knownPhones.push({ ...create });
          return { ...create };
        }
        for (const [k, v] of Object.entries(update)) {
          if (v && typeof v === "object" && "increment" in v) {
            (row as unknown as Record<string, number>)[k] += (v as { increment: number }).increment;
          } else {
            (row as unknown as W)[k] = v;
          }
        }
        return { ...row };
      },
    },
    notification: {
      async create({ data }: { data: State["notifications"][number] }) {
        state.notifications.push({ ...data });
        return data;
      },
    },
  };

  const db = {
    // Serializes transactions and rolls back on error, like Postgres would.
    $transaction<T>(fn: (t: typeof tx) => Promise<T>): Promise<T> {
      const run = chain.then(async () => {
        const snapshot = structuredClone({ ...state, locks: [], tierChecks: [] });
        try {
          return await fn(tx);
        } catch (err) {
          const { locks, tierChecks } = state;
          Object.assign(state, snapshot, { locks, tierChecks });
          throw err;
        }
      });
      chain = run.catch(() => undefined);
      return run;
    },
  };
  return db as unknown as PlaceOrderDb;
}

/** Quán không còn mức giá nào hiệu lực (xóa mềm hết). */
function dropTiers(state: State, shopId: string) {
  for (const t of state.priceTiers) if (t.shopId === shopId) t.deletedAt = vn("08:00");
}

function setup(now = vn("10:30")) {
  const state = seed();
  let n = 0;
  const deps = {
    db: fakeDb(state),
    now: () => now,
    generateCode: () => `CODE${++n}`,
  };
  return { state, deps };
}

function input(over: Partial<PlaceOrderInput> = {}): PlaceOrderInput {
  return {
    shopId: "shop-a",
    customerName: "An",
    phone: "0912345678",
    deliveryPointId: "dp-1",
    lines: [{ setMealId: "s-pork", quantity: 1 }],
    ...over,
  };
}

function nothingWritten(state: State) {
  expect(state.orders).toEqual([]);
  expect(state.orderItems).toEqual([]);
  expect(state.knownPhones).toEqual([]);
  expect(state.notifications).toEqual([]);
}

describe("placeOrder — gộp đơn", () => {
  it("hai lần đặt cùng số/quán/bữa thành một đơn, mỗi suất giữ tên người đặt", async () => {
    const { state, deps } = setup();
    const first = await placeOrder(input({ customerName: "An" }), deps);
    const second = await placeOrder(
      input({ customerName: "Bình", phone: "+84 912 345 678", lines: [{ setMealId: "s-pork", quantity: 2 }] }),
      deps,
    );
    expect(first).toMatchObject({ ok: true, merged: false, totalVnd: 35000 });
    expect(second).toMatchObject({ ok: true, merged: true, totalVnd: 105000 });
    expect(state.orders).toHaveLength(1);
    expect(first.ok && second.ok && first.orderId === second.orderId).toBe(true);
    expect(state.orders[0]).toMatchObject({ totalVnd: 105000, phoneNormalized: "0912345678" });
    expect(state.orderItems.map((i) => [i.ordererName, i.itemName, i.unitPriceVnd, i.quantity])).toEqual([
      ["An", "Suất thịt kho", 35000, 1],
      ["Bình", "Suất thịt kho", 35000, 2],
    ]);
    expect(state.notifications.map((n) => n.type)).toEqual(["ORDER_NEW", "ORDER_MERGED"]);
    expect(state.notifications.every((n) => n.shopId === "shop-a")).toBe(true);
    expect(state.knownPhones).toEqual([
      {
        phoneNormalized: "0912345678",
        lastCustomerName: "Bình",
        lastDeliveryPointId: "dp-1",
        orderCount: 2,
        lastOrderAt: vn("10:30"),
      },
    ]);
  });

  it("khóa advisory theo (ShopMeal, số) trước khi tìm đơn để gộp", async () => {
    const { state, deps } = setup();
    await placeOrder(input({ phone: "84912345678" }), deps);
    expect(state.locks).toEqual([["sm-a-lunch", "0912345678"]]);
  });

  it("khác quán thành hai đơn", async () => {
    const { state, deps } = setup();
    await placeOrder(input(), deps);
    await placeOrder(input({ shopId: "shop-b", lines: [{ setMealId: "s-b", quantity: 1 }] }), deps);
    expect(state.orders.map((o) => o.shopMealId)).toEqual(["sm-a-lunch", "sm-b-lunch"]);
  });

  it("khác bữa thành hai đơn", async () => {
    const state = seed();
    let now = vn("10:30");
    const deps = { db: fakeDb(state), now: () => now };
    await placeOrder(input(), deps);
    now = vn("16:00");
    await placeOrder(input(), deps);
    expect(state.orders.map((o) => o.shopMealId)).toEqual(["sm-a-lunch", "sm-a-dinner"]);
    expect(state.orders[0].code).not.toBe(state.orders[1].code);
  });

  it("khác số thành hai đơn", async () => {
    const { state, deps } = setup();
    await placeOrder(input(), deps);
    await placeOrder(input({ phone: "0987654321" }), deps);
    expect(state.orders).toHaveLength(2);
  });

  it.each(["READY", "SHIPPED", "CANCELLED"] as const)(
    "đơn ở %s thì lần đặt mới thành đơn riêng",
    async (status) => {
      const { state, deps } = setup();
      await placeOrder(input(), deps);
      state.orders[0].status = status;
      const r = await placeOrder(input({ customerName: "Bình" }), deps);
      expect(r).toMatchObject({ ok: true, merged: false, totalVnd: 35000 });
      expect(state.orders).toHaveLength(2);
      expect(state.orders[0].totalVnd).toBe(35000);
      expect(state.notifications.map((n) => n.type)).toEqual(["ORDER_NEW", "ORDER_NEW"]);
    },
  );

  it("đơn đang COOKING vẫn được gộp", async () => {
    const { state, deps } = setup();
    await placeOrder(input(), deps);
    state.orders[0].status = "COOKING";
    const r = await placeOrder(input(), deps);
    expect(r).toMatchObject({ ok: true, merged: true, totalVnd: 70000 });
    expect(state.orders).toHaveLength(1);
  });

  it("điểm giao khác thì đơn lấy điểm mới và bật deliveryChanged", async () => {
    const { state, deps } = setup();
    const first = await placeOrder(input(), deps);
    expect(first).toMatchObject({ ok: true, deliveryChanged: false });
    const second = await placeOrder(input({ deliveryPointId: "dp-2" }), deps);
    expect(second).toMatchObject({ ok: true, merged: true, deliveryChanged: true });
    expect(state.orders[0]).toMatchObject({ deliveryPointId: "dp-2", deliveryChanged: true });
    expect(state.knownPhones[0].lastDeliveryPointId).toBe("dp-2");
  });

  it("cùng điểm giao thì không bật deliveryChanged", async () => {
    const { state, deps } = setup();
    await placeOrder(input(), deps);
    await placeOrder(input(), deps);
    expect(state.orders[0]).toMatchObject({ deliveryPointId: "dp-1", deliveryChanged: false });
  });

  it("thử lại với mã mới khi trùng mã đơn", async () => {
    const { state, deps } = setup();
    const codes = ["DUP", "DUP", "FRESH"];
    const d = { ...deps, generateCode: () => codes.shift()! };
    await placeOrder(input(), d);
    const r = await placeOrder(input({ phone: "0987654321" }), d);
    expect(r).toMatchObject({ ok: true, code: "FRESH" });
    expect(state.orders).toHaveLength(2);
  });

  it("gộp làm tổng suất vượt 50 thì tách thành đơn mới cùng số, đơn cũ không đổi", async () => {
    const { state, deps } = setup();
    const first = await placeOrder(input({ lines: [{ setMealId: "s-pork", quantity: 45 }] }), deps);
    expect(first).toMatchObject({ ok: true, merged: false, splitFromFull: false });
    const oldOrder = structuredClone(state.orders[0]);
    const r = await placeOrder(
      input({ deliveryPointId: "dp-2", lines: [{ setMealId: "s-pork", quantity: 6 }] }),
      deps,
    );
    expect(r).toMatchObject({ ok: true, merged: false, splitFromFull: true });
    expect(state.orders).toHaveLength(2);
    expect(state.orders[0]).toEqual(oldOrder);
    expect(state.orders[1]).toMatchObject({
      status: "NEW",
      deliveryPointId: "dp-2",
    });
    expect(state.notifications.at(-1)).toMatchObject({ type: "ORDER_NEW" });

    // Lần sau gộp vào đơn mới nhất còn mở.
    const next = await placeOrder(input({ lines: [{ setMealId: "s-pork", quantity: 5 }] }), deps);
    expect(next).toMatchObject({ ok: true, merged: true, splitFromFull: false, code: r.ok ? r.code : "" });
    expect(state.orders[0]).toEqual(oldOrder);
  });
});

describe("placeOrder — giá", () => {
  it("lấy giá từ DB, bỏ qua giá client; đổi giá sau đó thì đơn cũ không đổi", async () => {
    const { state, deps } = setup();
    const raw = input({
      lines: [{ setMealId: "s-pork", quantity: 2, priceVnd: 1, unitPriceVnd: 1 } as never],
      ...({ totalVnd: 2 } as object),
    });
    const r = await placeOrder(raw, deps);
    expect(r).toMatchObject({ ok: true, totalVnd: 70000 });
    expect(state.orderItems[0].unitPriceVnd).toBe(35000);

    state.setMeals.find((s) => s.id === "s-pork")!.priceVnd = 99000;
    expect(state.orders[0].totalVnd).toBe(70000);
    expect(state.orderItems[0].unitPriceVnd).toBe(35000);

    // Lần đặt sau dùng giá mới, chỉ cộng phần mới vào tổng.
    const r2 = await placeOrder(input({ customerName: "Bình" }), deps);
    expect(r2).toMatchObject({ ok: true, totalVnd: 70000 + 99000 });
    expect(state.orderItems.map((i) => i.unitPriceVnd)).toEqual([35000, 99000]);
  });

  it("suất tự chọn có mức giá: giá theo mức giá, không cộng giá món", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({
        lines: [
          { dishIds: ["d-rice", "d-pork"], priceTierId: "t-45", quantity: 2 },
          { dishIds: ["d-pork"], priceTierId: "t-35", quantity: 1, priceVnd: 1 } as never,
          // Món chưa có giá vẫn đặt được theo mức giá.
          { dishIds: ["d-veg", "d-rice"], priceTierId: "t-35", quantity: 1 },
        ],
      }),
      deps,
    );
    expect(r).toMatchObject({ ok: true, totalVnd: 45000 * 2 + 35000 + 35000 });
    expect(state.orders[0].totalVnd).toBe(45000 * 2 + 35000 + 35000);
    expect(state.orderItems).toMatchObject([
      { itemName: "Suất tự chọn: Cơm trắng + Thịt kho", unitPriceVnd: 45000, quantity: 2, dishId: null },
      { itemName: "Thịt kho", unitPriceVnd: 35000, quantity: 1, dishId: "d-pork" },
      { itemName: "Suất tự chọn: Rau muống + Cơm trắng", unitPriceVnd: 35000, quantity: 1, dishId: null },
    ]);
  });

  it("tổng tiền theo mức giá dù giá món khác; đổi mức giá sau đó thì đơn cũ không đổi", async () => {
    const { state, deps } = setup();
    state.dishes.find((d) => d.id === "d-pork")!.priceVnd = 999000;
    const line = { dishIds: ["d-rice", "d-pork"], priceTierId: "t-35", quantity: 1 };
    expect(await placeOrder(input({ lines: [line] }), deps)).toMatchObject({ ok: true, totalVnd: 35000 });
    state.priceTiers.find((t) => t.id === "t-35")!.priceVnd = 38000;
    expect(state.orderItems[0].unitPriceVnd).toBe(35000);
    const r2 = await placeOrder(input({ customerName: "Bình", lines: [line] }), deps);
    expect(r2).toMatchObject({ ok: true, merged: true, totalVnd: 35000 + 38000 });
  });

  it("quán chưa có mức giá: suất tự chọn thiếu mức giá bị từ chối, không cộng giá món", async () => {
    const { state, deps } = setup();
    dropTiers(state, "shop-a");
    const r = await placeOrder(
      input({ lines: [{ setMealId: "s-pork", quantity: 1 }, { dishIds: ["d-rice", "d-pork"], quantity: 3 }] }),
      deps,
    );
    expect(r).toMatchObject({
      ok: false,
      code: "PRICE_TIER_NOT_FOUND",
      message: "Mức giá suất tự chọn không còn áp dụng. Vui lòng chọn lại mức giá.",
    });
    nothingWritten(state);
  });
});

describe("placeOrder — mức giá suất tự chọn", () => {
  it.each([
    ["mức giá của quán khác", "t-b"],
    ["mức giá đã xóa", "t-old"],
    ["mức giá không tồn tại", "t-x"],
  ])("%s bị từ chối, không ghi gì", async (_label, priceTierId) => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({
        lines: [
          { setMealId: "s-pork", quantity: 1 },
          { dishIds: ["d-rice"], priceTierId, quantity: 1 },
        ],
      }),
      deps,
    );
    expect(r).toMatchObject({
      ok: false,
      code: "PRICE_TIER_NOT_FOUND",
      message: "Mức giá suất tự chọn không còn áp dụng. Vui lòng chọn lại mức giá.",
    });
    nothingWritten(state);
  });

  it("mức giá bị xóa khi đã có đơn để gộp: đơn cũ không đổi", async () => {
    const { state, deps } = setup();
    const line = { dishIds: ["d-rice"], priceTierId: "t-35", quantity: 1 };
    await placeOrder(input({ lines: [line] }), deps);
    state.priceTiers.find((t) => t.id === "t-35")!.deletedAt = vn("10:00");
    const r = await placeOrder(input({ customerName: "Bình", lines: [line] }), deps);
    expect(r).toMatchObject({ ok: false, code: "PRICE_TIER_NOT_FOUND" });
    expect(state.orders).toHaveLength(1);
    expect(state.orders[0].totalVnd).toBe(35000);
    expect(state.orderItems).toHaveLength(1);
  });

  it("món hết vẫn bị báo dù có mức giá hợp lệ", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({ lines: [{ dishIds: ["d-rice", "d-egg"], priceTierId: "t-35", quantity: 1 }] }),
      deps,
    );
    expect(r).toMatchObject({ ok: false, code: "ITEM_UNAVAILABLE", itemNames: ["Trứng rán"] });
    nothingWritten(state);
  });

  it("món của quán khác vẫn bị từ chối dù có mức giá", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({ lines: [{ dishIds: ["d-b"], priceTierId: "t-35", quantity: 1 }] }),
      deps,
    );
    expect(r).toMatchObject({ ok: false, code: "ITEM_NOT_FOUND" });
    nothingWritten(state);
  });

  it("quán có mức giá: suất tự chọn thiếu priceTierId bị từ chối, không ghi gì", async () => {
    const { state, deps } = setup();
    // Giá món (10.000) rẻ hơn mức thấp nhất (35.000): không được lách bằng cách bỏ mức giá.
    const r = await placeOrder(
      input({
        lines: [
          { dishIds: ["d-rice", "d-pork"], priceTierId: "t-35", quantity: 1 },
          { dishIds: ["d-rice"], quantity: 1 },
        ],
      }),
      deps,
    );
    expect(r).toMatchObject({
      ok: false,
      code: "PRICE_TIER_NOT_FOUND",
      message: "Mức giá suất tự chọn không còn áp dụng. Vui lòng chọn lại mức giá.",
    });
    nothingWritten(state);
  });

  it.each([
    ["thiếu priceTierId", { dishIds: ["d-pork"], quantity: 1 }],
    ["priceTierId null", { dishIds: ["d-pork"], priceTierId: null, quantity: 1 }],
  ])("quán chưa có mức giá (quán khác có): %s bị từ chối", async (_label, line) => {
    const { state, deps } = setup();
    dropTiers(state, "shop-a");
    // shop-b vẫn có t-b; shop-a không còn mức nào.
    const r = await placeOrder(input({ lines: [line as never] }), deps);
    expect(r).toMatchObject({ ok: false, code: "PRICE_TIER_NOT_FOUND" });
    nothingWritten(state);
  });

  it("chỉ có suất mẫu thì không kiểm mức giá", async () => {
    const { state, deps } = setup();
    expect((await placeOrder(input(), deps)).ok).toBe(true);
    expect(state.tierChecks).toEqual([]);
  });

  it.each([
    ["mức giá rỗng", { dishIds: ["d-rice"], priceTierId: "  ", quantity: 1 }],
    ["mức giá không phải chuỗi", { dishIds: ["d-rice"], priceTierId: 35000, quantity: 1 }],
    ["suất mẫu kèm mức giá", { setMealId: "s-pork", priceTierId: "t-35", quantity: 1 }],
  ])("%s: INVALID_INPUT", async (_label, line) => {
    const { state, deps } = setup();
    const r = await placeOrder(input({ lines: [line as never] }), deps);
    expect(r).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    nothingWritten(state);
  });
});

describe("placeOrder — ghi chú", () => {
  it("ghi chú của suất mẫu và suất tự chọn được lưu (đã trim); rỗng thành null", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({
        lines: [
          { setMealId: "s-pork", quantity: 1, note: "  ít cơm, nhiều rau  " },
          { dishIds: ["d-rice", "d-pork"], priceTierId: "t-35", quantity: 2, note: "Không hành" },
          { setMealId: "s-pork", quantity: 1, note: "   " },
          { setMealId: "s-pork", quantity: 1 },
        ],
      }),
      deps,
    );
    expect(r.ok).toBe(true);
    expect(state.orderItems.map((i) => i.note)).toEqual([
      "ít cơm, nhiều rau",
      "Không hành",
      null,
      null,
    ]);
  });

  it("xuống dòng thành dấu cách, ký tự điều khiển bị bỏ trước khi kiểm độ dài", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({
        lines: [
          { setMealId: "s-pork", quantity: 1, note: "Ít cơm\nnhiều rau\r\nkhông hành" },
          { setMealId: "s-pork", quantity: 1, note: "a\u0000b\u0007c\td\u001Fe\u007Ff\u001B" },
          { setMealId: "s-pork", quantity: 1, note: "\u0000\u0001\u007F\n" },
          // 200 ký tự thật + 50 ký tự điều khiển: vẫn hợp lệ vì bỏ trước khi đếm.
          {
            setMealId: "s-pork",
            quantity: 1,
            note: "x".repeat(ORDER_NOTE_MAX) + "\u0000".repeat(50),
          },
        ],
      }),
      deps,
    );
    expect(r.ok).toBe(true);
    expect(state.orderItems.map((i) => i.note)).toEqual([
      "Ít cơm nhiều rau không hành",
      "abcdef",
      null,
      "x".repeat(ORDER_NOTE_MAX),
    ]);
  });

  it(`ghi chú đúng ${ORDER_NOTE_MAX} ký tự được nhận`, async () => {
    const { state, deps } = setup();
    const note = "ă".repeat(ORDER_NOTE_MAX);
    const r = await placeOrder(input({ lines: [{ setMealId: "s-pork", quantity: 1, note }] }), deps);
    expect(r.ok).toBe(true);
    expect(state.orderItems[0].note).toBe(note);
  });

  it.each([
    ["suất mẫu", { setMealId: "s-pork", quantity: 1, note: "x".repeat(ORDER_NOTE_MAX + 1) }],
    [
      "suất tự chọn",
      { dishIds: ["d-rice"], priceTierId: "t-35", quantity: 1, note: "ơ".repeat(ORDER_NOTE_MAX + 1) },
    ],
    ["ghi chú không phải chuỗi", { setMealId: "s-pork", quantity: 1, note: 42 }],
  ])("ghi chú quá dài/sai kiểu (%s) bị từ chối bằng tiếng Việt", async (_label, line) => {
    const { state, deps } = setup();
    const r = await placeOrder(input({ lines: [line as never] }), deps);
    expect(r).toMatchObject({
      ok: false,
      code: "INVALID_NOTE",
      message: `Ghi chú mỗi suất tối đa ${ORDER_NOTE_MAX} ký tự.`,
    });
    nothingWritten(state);
  });
});

describe("placeOrder — từ chối, không ghi gì", () => {
  it.each([
    ["quán bị khóa", { shopId: "shop-locked" }, "SHOP_LOCKED"],
    ["quán đã đóng bữa", { shopId: "shop-closed" }, "NOT_OPEN"],
    ["quán chưa mở bữa", { shopId: "shop-none" }, "NOT_OPEN"],
    ["quán không tồn tại", { shopId: "shop-x" }, "SHOP_NOT_FOUND"],
    ["điểm giao ẩn", { deliveryPointId: "dp-hidden" }, "DELIVERY_POINT_NOT_FOUND"],
    ["điểm giao không có", { deliveryPointId: "dp-x" }, "DELIVERY_POINT_NOT_FOUND"],
    ["suất của quán khác", { lines: [{ setMealId: "s-b", quantity: 1 }] }, "ITEM_NOT_FOUND"],
    ["số sai", { phone: "12345" }, "INVALID_PHONE"],
    ["tên trống", { customerName: "   " }, "INVALID_NAME"],
  ] as const)("%s", async (_label, over, code) => {
    const { state, deps } = setup();
    const r = await placeOrder(input(over as Partial<PlaceOrderInput>), deps);
    expect(r).toMatchObject({ ok: false, code });
    nothingWritten(state);
  });

  it("ngoài cửa sổ giờ của mọi bữa", async () => {
    const { state, deps } = setup(vn("14:30"));
    expect(await placeOrder(input(), deps)).toMatchObject({ ok: false, code: "NOT_OPEN" });
    nothingWritten(state);
  });

  it("sau giờ đóng của ShopMeal (đóng sớm)", async () => {
    const { state, deps } = setup(vn("12:00"));
    state.shopMeals.find((m) => m.id === "sm-a-lunch")!.closeAt = vn("11:00");
    expect(await placeOrder(input(), deps)).toMatchObject({ ok: false, code: "NOT_OPEN" });
    nothingWritten(state);
  });

  it("món vừa hết hoặc ẩn: báo tên món", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({
        lines: [
          { setMealId: "s-pork", quantity: 1 },
          { setMealId: "s-egg", quantity: 1 },
          { dishIds: ["d-rice", "d-fish"], priceTierId: "t-35", quantity: 1 },
          { setMealId: "s-hidden", quantity: 1 },
        ],
      }),
      deps,
    );
    expect(r).toMatchObject({
      ok: false,
      code: "ITEM_UNAVAILABLE",
      itemNames: ["Trứng rán", "Cá kho", "Suất ẩn"],
    });
    nothingWritten(state);
  });

  it("món hết khi đã có đơn để gộp: đơn cũ không đổi", async () => {
    const { state, deps } = setup();
    await placeOrder(input(), deps);
    state.dishes.find((d) => d.id === "d-pork")!.isAvailable = false;
    const r = await placeOrder(input({ customerName: "Bình" }), deps);
    expect(r).toMatchObject({ ok: false, code: "ITEM_UNAVAILABLE", itemNames: ["Thịt kho"] });
    expect(state.orders).toHaveLength(1);
    expect(state.orders[0].totalVnd).toBe(35000);
    expect(state.orderItems).toHaveLength(1);
    expect(state.knownPhones[0].orderCount).toBe(1);
    expect(state.notifications).toHaveLength(1);
  });

  it.each([
    ["0 suất", [{ setMealId: "s-pork", quantity: 0 }]],
    ["không có dòng nào", []],
    [">50 suất một dòng", [{ setMealId: "s-pork", quantity: ORDER_MAX_PORTIONS + 1 }]],
    [
      ">50 suất cộng nhiều dòng",
      [
        { setMealId: "s-pork", quantity: 30 },
        { dishIds: ["d-rice"], priceTierId: "t-35", quantity: 21 },
      ],
    ],
    [
      ">50 dòng mỗi dòng 1 suất",
      Array.from({ length: ORDER_MAX_PORTIONS + 1 }, () => ({ setMealId: "s-pork", quantity: 1 })),
    ],
    ["số lẻ", [{ setMealId: "s-pork", quantity: 1.5 }]],
    ["số âm", [{ setMealId: "s-pork", quantity: -1 }]],
  ] as const)("%s bị từ chối", async (_label, lines) => {
    const { state, deps } = setup();
    const r = await placeOrder(input({ lines: lines as unknown as PlaceOrderInput["lines"] }), deps);
    expect(r).toMatchObject({ ok: false, code: "INVALID_QUANTITY" });
    nothingWritten(state);
  });

  it("đúng 50 suất được nhận", async () => {
    const { deps } = setup();
    const r = await placeOrder(input({ lines: [{ setMealId: "s-pork", quantity: 50 }] }), deps);
    expect(r).toMatchObject({ ok: true, totalVnd: 50 * 35000 });
  });
});

describe("placeOrder — món lẻ và kiểu bán của quán", () => {
  it("quán COMBO: 1 suất tự chọn 45.000 + 2 trà đá 5.000 = 55.000 đ, dòng món lẻ có kind RETAIL", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({
        lines: [
          { dishIds: ["d-rice", "d-pork"], priceTierId: "t-45", quantity: 1 },
          { dishId: "d-tea", quantity: 2, note: "ít đá" },
        ],
      }),
      deps,
    );
    expect(r).toMatchObject({ ok: true, totalVnd: 45000 + 10000 });
    const tea = state.orderItems.find((i) => i.dishId === "d-tea")!;
    expect(tea).toMatchObject({
      kind: "RETAIL",
      setMealId: null,
      customDishIds: [],
      itemName: "Trà đá",
      unitPriceVnd: 5000,
      quantity: 2,
      note: "ít đá",
    });
    const custom = state.orderItems.find((i) => i.dishId !== "d-tea")!;
    expect(custom.kind).toBeNull();
    // Thông báo cho quán: có cả suất và món lẻ -> "A suất, B món".
    expect(state.notifications.at(-1)?.body).toContain("đặt 1 suất, 2 món (");
  });

  it("quán COMBO nhận suất mẫu kèm món lẻ; suất mẫu giữ kind null", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({ lines: [{ setMealId: "s-pork", quantity: 1 }, { dishId: "d-tea", quantity: 1 }] }),
      deps,
    );
    expect(r).toMatchObject({ ok: true, totalVnd: 40000 });
    expect(state.orderItems.map((i) => [i.itemName, i.kind])).toEqual([
      ["Suất thịt kho", null],
      ["Trà đá", "RETAIL"],
    ]);
  });

  it("giá món lẻ lấy từ DB, bỏ qua giá client gửi", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({
        lines: [
          { dishId: "d-tea", quantity: 2, unitPriceVnd: 1, priceVnd: 1 } as unknown as PlaceOrderInput["lines"][number],
        ],
      }),
      deps,
    );
    expect(r).toMatchObject({ ok: true, totalVnd: 10000 });
    expect(state.orderItems[0].unitPriceVnd).toBe(5000);
  });

  it("quán ITEM nhận món lẻ có đơn giá", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({ shopId: "shop-item", lines: [{ dishId: "d-pho", quantity: 2 }] }),
      deps,
    );
    expect(r).toMatchObject({ ok: true, totalVnd: 90000 });
    expect(state.orderItems[0]).toMatchObject({ kind: "RETAIL", dishId: "d-pho", unitPriceVnd: 45000 });    // Đơn chỉ có món lẻ: thông báo ghi "N món".
    expect(state.notifications.at(-1)?.body).toContain("đặt 2 món (");
  });

  it("quán ITEM từ chối suất mẫu", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({ shopId: "shop-item", lines: [{ setMealId: "s-item", quantity: 1 }] }),
      deps,
    );
    expect(r).toMatchObject({ ok: false, code: "RETAIL_ONLY" });
    expect(!r.ok && r.message).toMatch(/chỉ bán món lẻ/);
    nothingWritten(state);
  });

  it("quán ITEM từ chối suất tự chọn (kể cả đi kèm món lẻ hợp lệ)", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({
        shopId: "shop-item",
        lines: [
          { dishId: "d-pho", quantity: 1 },
          { dishIds: ["d-quay"], priceTierId: "t-item", quantity: 1 },
        ],
      }),
      deps,
    );
    expect(r).toMatchObject({ ok: false, code: "RETAIL_ONLY" });
    nothingWritten(state);
  });

  it("món chưa có đơn giá bị từ chối khi đặt lẻ (quán COMBO và quán ITEM)", async () => {
    const { state, deps } = setup();
    const combo = await placeOrder(input({ lines: [{ dishId: "d-veg", quantity: 1 }] }), deps);
    expect(combo).toMatchObject({ ok: false, code: "DISH_NOT_PRICED", itemNames: ["Rau muống"] });
    expect(!combo.ok && combo.message).toMatch(/chưa có giá/);
    const item = await placeOrder(
      input({ shopId: "shop-item", lines: [{ dishId: "d-quay", quantity: 1 }] }),
      deps,
    );
    expect(item).toMatchObject({ ok: false, code: "DISH_NOT_PRICED", itemNames: ["Quẩy"] });
    nothingWritten(state);
  });

  it("món lẻ đã hết hoặc bị ẩn bị từ chối, kèm tên", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({
        lines: [
          { dishId: "d-tea", quantity: 1 },
          { dishId: "d-coke", quantity: 1 },
          { dishId: "d-beer", quantity: 1 },
        ],
      }),
      deps,
    );
    expect(r).toMatchObject({ ok: false, code: "ITEM_UNAVAILABLE", itemNames: ["Coca", "Bia"] });
    nothingWritten(state);
  });

  it("món lẻ không thuộc quán bị từ chối", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(input({ lines: [{ dishId: "d-pho", quantity: 1 }] }), deps);
    expect(r).toMatchObject({ ok: false, code: "ITEM_NOT_FOUND" });
    nothingWritten(state);
  });

  it("món có đơn giá bị từ chối trong suất tự chọn", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(
      input({ lines: [{ dishIds: ["d-rice", "d-tea"], priceTierId: "t-35", quantity: 1 }] }),
      deps,
    );
    expect(r).toMatchObject({ ok: false, code: "PRICED_DISH_IN_CUSTOM", itemNames: ["Trà đá"] });
    expect(!r.ok && r.message).toMatch(/suất tự chọn/);
    nothingWritten(state);
  });

  it("dòng sai loại bị từ chối: trộn dishId với setMealId/dishIds, kèm priceTierId, dishId rỗng", async () => {
    const { state, deps } = setup();
    const bad = [
      { dishId: "d-tea", setMealId: "s-pork", quantity: 1 },
      { dishId: "d-tea", dishIds: ["d-rice"], priceTierId: "t-35", quantity: 1 },
      { dishId: "d-tea", priceTierId: "t-35", quantity: 1 },
      { dishId: "  ", quantity: 1 },
      { dishId: 5, quantity: 1 },
    ];
    for (const line of bad) {
      const r = await placeOrder(
        input({ lines: [line as unknown as PlaceOrderInput["lines"][number]] }),
        deps,
      );
      expect(r).toMatchObject({ ok: false, code: "INVALID_INPUT", message: "Đơn hàng không hợp lệ." });
    }
    nothingWritten(state);
  });

  it("số lượng món lẻ vẫn tính vào giới hạn mỗi lần đặt", async () => {
    const { deps } = setup();
    const r = await placeOrder(
      input({ lines: [{ dishId: "d-tea", quantity: ORDER_MAX_PORTIONS + 1 }] }),
      deps,
    );
    expect(r).toMatchObject({ ok: false, code: "INVALID_QUANTITY" });
  });
});

describe("isCustomItem — phân biệt món lẻ", () => {
  const base = { setMealId: null, customDishIds: [] as string[] };
  it("dòng RETAIL không phải suất tự chọn", () => {
    const retail = { ...base, dishId: "d-tea", itemName: "Trà đá", kind: "RETAIL" as const };
    expect(isRetailItem(retail)).toBe(true);
    expect(isCustomItem(retail)).toBe(false);
    expect(isLegacyCustomItem(retail)).toBe(false);
  });
  it("dòng cũ (kind null) vẫn suy như trước", () => {
    const oneDish = { ...base, dishId: "d-rice", itemName: "Cơm trắng", kind: null };
    expect(isRetailItem(oneDish)).toBe(false);
    expect(isCustomItem(oneDish)).toBe(true);
    expect(isCustomItem({ ...base, dishId: null, itemName: "Suất tự chọn: A + B" })).toBe(true);
    expect(isCustomItem({ ...base, setMealId: "s-1", dishId: null, itemName: "Suất" })).toBe(false);
  });
});

describe("placeOrder — giới hạn đặt đơn", () => {
  it("số có 20 đơn riêng trong bữa: đơn thứ 21 bị từ chối, gộp vào đơn đang mở vẫn được", async () => {
    const { state, deps } = setup();
    for (let i = 0; i < 20; i++) {
      const r = await placeOrder(input({ customerName: `K${i}` }), deps);
      expect(r).toMatchObject({ ok: true });
      // Quán chuyển đơn sang "Chuẩn bị ship": lần đặt sau tạo đơn mới.
      state.orders[state.orders.length - 1].status = "READY";
    }
    expect(state.orders).toHaveLength(20);
    const r = await placeOrder(input(), deps);
    expect(r).toMatchObject({ ok: false, code: "PHONE_ORDER_LIMIT" });
    expect(state.orders).toHaveLength(20);

    state.orders[19].status = "NEW";
    const merged = await placeOrder(input({ customerName: "Gộp" }), deps);
    expect(merged).toMatchObject({ ok: true, merged: true });
  });

  it("số khác vẫn đặt được khi một số đã đủ 20 đơn", async () => {
    const { state, deps } = setup();
    for (let i = 0; i < 20; i++) {
      await placeOrder(input(), deps);
      state.orders[state.orders.length - 1].status = "READY";
    }
    expect(await placeOrder(input({ phone: "0987654321" }), deps)).toMatchObject({ ok: true });
  });

  it("IP hết lượt: từ chối bằng câu tiếng Việt, không có đơn mới", async () => {
    const { state, deps } = setup();
    const r = await placeOrder(input(), { ...deps, takeIpSlot: () => false });
    expect(r).toMatchObject({ ok: false, code: "IP_RATE_LIMIT" });
    expect(r.ok === false && r.message).toMatch(/quá nhiều/);
    nothingWritten(state);
  });
});
