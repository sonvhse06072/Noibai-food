import { describe, expect, it } from "vitest";
import {
  countSoldLast7Days,
  findAcceptingShopIds,
  listKhachShops,
  soldWindowStart,
  vnDayStart,
  type KhachShopDb,
} from "@/lib/khach/shops";
import { getKhachShopMenu, isDishOrderable, type KhachMenuDb } from "@/lib/khach/menu";
import { isCustomerShopPath, requiredRoleForPath } from "@/lib/auth/routes";

/* ---------- Fake DB: chỉ đủ cho các truy vấn của src/lib/khach ---------- */

type Row = Record<string, unknown>;

function cmp(value: unknown, cond: unknown): boolean {
  if (cond && typeof cond === "object" && !(cond instanceof Date)) {
    const c = cond as Record<string, unknown>;
    if ("in" in c && !(c.in as unknown[]).includes(value)) return false;
    if ("not" in c && value === c.not) return false;
    if ("gte" in c && !((value as Date) >= (c.gte as Date))) return false;
    if ("gt" in c && !((value as Date) > (c.gt as Date))) return false;
    return true;
  }
  if (value instanceof Date && cond instanceof Date) return value.getTime() === cond.getTime();
  return value === cond;
}

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([k, c]) => cmp(row[k], c));
}

interface Data {
  shops: Row[];
  dishes: Row[];
  setMeals: Row[];
  setMealItems: Row[];
  orders: Row[];
  orderItems: Row[];
  mealWindows: Row[];
  shopMeals: Row[];
}

function fakeDb(data: Partial<Data>): KhachMenuDb {
  const d: Data = {
    shops: [],
    dishes: [],
    setMeals: [],
    setMealItems: [],
    orders: [],
    orderItems: [],
    mealWindows: [],
    shopMeals: [],
    ...data,
  };
  const db = {
    shop: {
      findMany: async ({ where }: { where: Row }) =>
        d.shops.filter((s) => matches(s, where)).sort((a, b) => String(a.name).localeCompare(String(b.name))),
      findFirst: async ({ where }: { where: Row }) => d.shops.find((s) => matches(s, where)) ?? null,
    },
    order: {
      findMany: async ({ where }: { where: Row }) =>
        d.orders
          .filter((o) => matches(o, where))
          .map((o) => ({
            shopId: o.shopId,
            items: d.orderItems.filter((i) => i.orderId === o.id).map((i) => ({ quantity: i.quantity })),
          })),
    },
    mealWindow: { findMany: async () => d.mealWindows },
    shopMeal: {
      findMany: async ({ where }: { where: Row }) => d.shopMeals.filter((r) => matches(r, where)),
    },
    dish: {
      findMany: async ({ where }: { where: Row }) => d.dishes.filter((r) => matches(r, where)),
    },
    setMeal: {
      findMany: async ({ where }: { where: Row }) =>
        d.setMeals
          .filter((r) => matches(r, where))
          .map((sm) => ({
            ...sm,
            items: d.setMealItems
              .filter((i) => i.setMealId === sm.id)
              .map((i) => ({ ...i, dish: d.dishes.find((x) => x.id === i.dishId) })),
          })),
    },
  };
  return db as unknown as KhachMenuDb;
}

const shop = (id: string, extra: Row = {}) => ({
  id,
  name: `Quán ${id}`,
  description: null,
  imageUrl: null,
  theme: "default",
  isLocked: false,
  ...extra,
});

let seq = 0;
function order(shopId: string, createdAt: Date, quantities: number[], status = "NEW") {
  const id = `o${++seq}`;
  return {
    order: { id, shopId, createdAt, status },
    items: quantities.map((quantity, i) => ({ id: `${id}-${i}`, orderId: id, quantity })),
  };
}

/* ---------- Ranh giới ngày theo giờ VN ---------- */

describe("mốc 7 ngày theo giờ VN", () => {
  it("00:00 giờ VN hôm nay, kể cả khi UTC còn là hôm trước", () => {
    // 2026-12-14 01:30 giờ VN = 2026-12-13 18:30 UTC.
    const now = new Date("2026-12-13T18:30:00Z");
    expect(vnDayStart(now).toISOString()).toBe("2026-12-13T17:00:00.000Z");
    // 7 ngày gồm hôm nay: bắt đầu từ 00:00 VN ngày 08/12.
    expect(soldWindowStart(now).toISOString()).toBe("2026-12-07T17:00:00.000Z");
  });

  it("23:59 giờ VN vẫn là cùng ngày VN", () => {
    const now = new Date("2026-12-14T16:59:00Z"); // 23:59 VN ngày 14
    expect(soldWindowStart(now).toISOString()).toBe("2026-12-07T17:00:00.000Z");
    const next = new Date("2026-12-14T17:00:00Z"); // 00:00 VN ngày 15
    expect(soldWindowStart(next).toISOString()).toBe("2026-12-08T17:00:00.000Z");
  });
});

describe("countSoldLast7Days", () => {
  it("cộng số lượng, bỏ đơn hủy và đơn trước 00:00 VN của ngày thứ 7", async () => {
    const now = new Date("2026-12-14T05:00:00Z"); // 12:00 VN ngày 14
    const start = soldWindowStart(now); // 2026-12-07T17:00Z
    const rows = [
      order("a", start, [2, 1]), // đúng mốc: tính (3)
      order("a", new Date(start.getTime() - 1000), [5]), // 23:59:59 VN ngày 07: không tính
      order("a", now, [4], "CANCELLED"), // hủy: không tính
      order("a", now, [1], "SHIPPED"), // tính (1)
      order("b", now, [6], "READY"), // quán khác
    ];
    const db = fakeDb({ orders: rows.map((r) => r.order), orderItems: rows.flatMap((r) => r.items) });
    const sold = await countSoldLast7Days(["a", "b", "c"], { db, now: () => now });
    expect(sold.get("a")).toBe(4);
    expect(sold.get("b")).toBe(6);
    expect(sold.get("c")).toBe(0);
  });
});

/* ---------- Trạng thái nhận đơn ---------- */

describe("findAcceptingShopIds", () => {
  // 12:00 VN ngày 14/12 nằm trong khung trưa mặc định 09:00–14:00.
  const now = new Date("2026-12-14T05:00:00Z");
  const serviceDate = new Date("2026-12-14T00:00:00Z");
  const closeAt = new Date("2026-12-14T07:00:00Z");

  it("chỉ quán có bữa hiện tại đang mở", async () => {
    const db = fakeDb({
      shopMeals: [
        { shopId: "a", serviceDate, mealType: "LUNCH", isOpen: true, closeAt },
        { shopId: "b", serviceDate, mealType: "LUNCH", isOpen: false, closeAt: now },
        { shopId: "c", serviceDate, mealType: "DINNER", isOpen: true, closeAt },
        { shopId: "d", serviceDate: new Date("2026-12-13T00:00:00Z"), mealType: "LUNCH", isOpen: true, closeAt },
      ],
    });
    const ids = await findAcceptingShopIds(["a", "b", "c", "d"], { db, now: () => now });
    expect([...ids]).toEqual(["a"]);
  });

  it("ngoài mọi khung giờ thì không quán nào nhận đơn", async () => {
    const late = new Date("2026-12-14T16:00:00Z"); // 23:00 VN
    const db = fakeDb({
      shopMeals: [{ shopId: "a", serviceDate, mealType: "DINNER", isOpen: true, closeAt: late }],
    });
    expect((await findAcceptingShopIds(["a"], { db, now: () => late })).size).toBe(0);
  });
});

describe("listKhachShops", () => {
  it("bỏ quán khóa, kèm chủ đề, số suất và trạng thái", async () => {
    const now = new Date("2026-12-14T05:00:00Z");
    const r = order("a", now, [2]);
    const db = fakeDb({
      shops: [shop("a", { theme: "emerald" }), shop("b"), shop("x", { isLocked: true })],
      orders: [r.order],
      orderItems: r.items,
      shopMeals: [
        {
          shopId: "a",
          serviceDate: new Date("2026-12-14T00:00:00Z"),
          mealType: "LUNCH",
          isOpen: true,
          closeAt: new Date("2026-12-14T07:00:00Z"),
        },
      ],
    });
    const list = await listKhachShops({ db, now: () => now });
    expect(list.map((s) => s.id)).toEqual(["a", "b"]);
    expect(list[0]).toMatchObject({ theme: "emerald", soldLast7Days: 2, isAcceptingOrders: true });
    expect(list[1]).toMatchObject({ theme: "default", soldLast7Days: 0, isAcceptingOrders: false });
  });
});

/* ---------- Menu quán ---------- */

describe("getKhachShopMenu", () => {
  const dish = (id: string, extra: Row = {}) => ({
    id,
    shopId: "a",
    name: id,
    priceVnd: 10000,
    isAvailable: true,
    isHidden: false,
    ...extra,
  });
  const db = fakeDb({
    shops: [shop("a"), shop("x", { isLocked: true })],
    dishes: [
      dish("ok"),
      dish("het", { isAvailable: false }),
      dish("an", { isHidden: true }),
      dish("khac", { shopId: "b" }),
    ],
    setMeals: [
      { id: "s-ok", shopId: "a", isHidden: false },
      { id: "s-het", shopId: "a", isHidden: false },
      { id: "s-an", shopId: "a", isHidden: false },
      { id: "s-hidden", shopId: "a", isHidden: true },
    ],
    setMealItems: [
      { id: "i1", setMealId: "s-ok", dishId: "ok" },
      { id: "i2", setMealId: "s-het", dishId: "ok" },
      { id: "i3", setMealId: "s-het", dishId: "het" },
      { id: "i4", setMealId: "s-an", dishId: "an" },
      { id: "i5", setMealId: "s-hidden", dishId: "ok" },
    ],
  });

  it("món hết/ẩn và suất chứa món hết/ẩn không đặt được; suất ẩn không hiện", async () => {
    const menu = await getKhachShopMenu("a", { db, now: () => new Date("2026-12-14T05:00:00Z") });
    expect(menu).not.toBeNull();
    expect(Object.fromEntries(menu!.dishes.map((d) => [d.id, d.isOrderable]))).toEqual({
      ok: true,
      het: false,
      an: false,
    });
    expect(Object.fromEntries(menu!.setMeals.map((s) => [s.id, s.isOrderable]))).toEqual({
      "s-ok": true,
      "s-het": false,
      "s-an": false,
    });
    expect(menu!.isAcceptingOrders).toBe(false);
  });

  it("quán khóa, không tồn tại hoặc id lạ trả null", async () => {
    expect(await getKhachShopMenu("x", { db })).toBeNull();
    expect(await getKhachShopMenu("khong-co", { db })).toBeNull();
    expect(await getKhachShopMenu("../a", { db })).toBeNull();
  });

  it("isDishOrderable", () => {
    expect(isDishOrderable({ isAvailable: true, isHidden: false })).toBe(true);
    expect(isDishOrderable({ isAvailable: false, isHidden: false })).toBe(false);
    expect(isDishOrderable({ isAvailable: true, isHidden: true })).toBe(false);
  });
});

/* ---------- Route công khai /quan/<id> ---------- */

describe("isCustomerShopPath", () => {
  it("chỉ /quan/<cuid> là trang khách công khai", () => {
    const id = "cmabcdefghijklmnopqrstuvw";
    expect(isCustomerShopPath(`/quan/${id}`)).toBe(true);
    expect(requiredRoleForPath(`/quan/${id}`)).toBeNull();
    for (const p of ["/quan", "/quan/mon", "/quan/don", "/quan/mon/suat", `/quan/${id}/sua`, "/quan/mon-an-ngon-nhat-quan"]) {
      expect(isCustomerShopPath(p), p).toBe(false);
      expect(requiredRoleForPath(p), p).toBe("SELLER");
    }
  });
});

// Đảm bảo kiểu fake DB khớp với KhachShopDb.
const _typecheck: KhachShopDb = fakeDb({});
void _typecheck;
