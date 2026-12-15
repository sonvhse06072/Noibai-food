import fs from "node:fs";
import path from "node:path";
import { OrderStatus, Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  countSoldLast7Days,
  findAcceptingShopIds,
  listKhachShops,
  soldWindowStart,
  vnDayStart,
  type KhachShopDb,
} from "@/lib/khach/shops";
import {
  getKhachShopMenu,
  isDishOrderable,
  type KhachMenuDb,
} from "@/lib/khach/menu";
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
  if (value instanceof Date && cond instanceof Date)
    return value.getTime() === cond.getTime();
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

function fakeDb(data: Partial<Data>, rawQueries?: Prisma.Sql[]): KhachMenuDb {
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
        d.shops
          .filter((s) => matches(s, where))
          .sort((a, b) => String(a.name).localeCompare(String(b.name))),
      findFirst: async ({ where }: { where: Row }) =>
        d.shops.find((s) => matches(s, where)) ?? null,
    },
    $queryRaw: async (query: Prisma.Sql) => {
      rawQueries?.push(query);
      if (
        !query.sql.includes('SUM(oi."quantity")') ||
        !query.sql.includes('JOIN "OrderItem"') ||
        !query.sql.includes('GROUP BY o."shopId"') ||
        !query.sql.includes("CAST(? AS timestamp(3))")
      ) {
        throw new Error(`Unexpected raw SQL: ${query.sql}`);
      }
      const values = query.values;
      const sinceUtc = values[values.length - 1];
      if (
        typeof sinceUtc !== "string" ||
        !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/.test(sinceUtc)
      ) {
        throw new Error(
          `Expected UTC timestamp(3) string without timezone, got: ${String(sinceUtc)}`,
        );
      }
      const since = new Date(`${sinceUtc.replace(" ", "T")}Z`);
      const excludedStatus = values[values.length - 2] as string;
      const shopIds = new Set(values.slice(0, -2) as string[]);
      const totals = new Map<string, number>();
      for (const o of d.orders) {
        if (!shopIds.has(String(o.shopId))) continue;
        if (o.status === excludedStatus) continue;
        if (!((o.createdAt as Date) >= since)) continue;
        const qty = d.orderItems
          .filter((i) => i.orderId === o.id)
          .reduce((sum, i) => sum + Number(i.quantity), 0);
        if (qty > 0) {
          totals.set(
            String(o.shopId),
            (totals.get(String(o.shopId)) ?? 0) + qty,
          );
        }
      }
      return [...totals.entries()].map(([shopId, sold]) => ({
        shopId,
        sold: BigInt(sold),
      }));
    },
    mealWindow: { findMany: async () => d.mealWindows },
    shopMeal: {
      findMany: async ({ where }: { where: Row }) =>
        d.shopMeals.filter((r) => matches(r, where)),
    },
    dish: {
      findMany: async ({ where }: { where: Row }) =>
        d.dishes.filter((r) => matches(r, where)),
    },
    setMeal: {
      findMany: async ({ where }: { where: Row }) =>
        d.setMeals
          .filter((r) => matches(r, where))
          .map((sm) => ({
            ...sm,
            items: d.setMealItems
              .filter((i) => i.setMealId === sm.id)
              .map((i) => ({
                ...i,
                dish: d.dishes.find((x) => x.id === i.dishId),
              })),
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
function order(
  shopId: string,
  createdAt: Date,
  quantities: number[],
  status = "NEW",
) {
  const id = `o${++seq}`;
  return {
    order: { id, shopId, createdAt, status },
    items: quantities.map((quantity, i) => ({
      id: `${id}-${i}`,
      orderId: id,
      quantity,
    })),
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
    expect(soldWindowStart(next).toISOString()).toBe(
      "2026-12-08T17:00:00.000Z",
    );
  });
});

describe("countSoldLast7Days", () => {
  it("gộp tổng bằng một truy vấn SQL tham số hóa, bỏ đơn hủy, đơn trước mốc 7 ngày VN và quán ngoài danh sách", async () => {
    const now = new Date("2026-12-14T05:00:00Z"); // 12:00 VN ngày 14
    const start = soldWindowStart(now); // 2026-12-07T17:00Z
    const rows = [
      order("a", start, [2, 1, 3], OrderStatus.NEW), // đúng mốc, nhiều món: tính (6)
      order("a", new Date(start.getTime() - 1000), [5, 7], OrderStatus.SHIPPED), // 23:59:59 VN ngày 07: không tính
      order("a", now, [4, 6], OrderStatus.CANCELLED), // hủy, nhiều món: không tính
      order(
        "a",
        new Date(now.getTime() - 3600_000),
        [2, 2],
        OrderStatus.COOKING,
      ), // tính (4)
      order("a", now, [1], OrderStatus.SHIPPED), // tính (1)
      order("b", now, [6, 3], OrderStatus.READY), // quán b: tính (9)
      order("other", now, [99], OrderStatus.SHIPPED), // không nằm trong shopIds: không tính
    ];
    const queries: Prisma.Sql[] = [];
    const db = fakeDb(
      {
        orders: rows.map((r) => r.order),
        orderItems: rows.flatMap((r) => r.items),
      },
      queries,
    );
    const sold = await countSoldLast7Days(["a", "b", "c"], {
      db,
      now: () => now,
    });
    expect(sold.get("a")).toBe(11);
    expect(sold.get("b")).toBe(9);
    expect(sold.get("c")).toBe(0);
    expect(sold.has("other")).toBe(false);

    expect(queries).toHaveLength(1);
    expect(queries[0].values).toEqual([
      "a",
      "b",
      "c",
      OrderStatus.CANCELLED,
      "2026-12-07 17:00:00.000",
    ]);
    expect(queries[0].sql).toContain('SUM(oi."quantity")');
    expect(queries[0].sql).toContain('GROUP BY o."shopId"');
    expect(queries[0].sql).toContain("CAST(? AS timestamp(3))");
    expect(queries[0].sql).not.toContain("other");
  });

  it("danh sách quán rỗng không chạy truy vấn", async () => {
    const queries: Prisma.Sql[] = [];
    const db = fakeDb({}, queries);
    const sold = await countSoldLast7Days([], { db });
    expect(sold.size).toBe(0);
    expect(queries).toHaveLength(0);
  });

  it("migration mới thêm chỉ mục Order(shopId, createdAt)", () => {
    const migrationsDir = path.join(process.cwd(), "prisma", "migrations");
    const dirs = fs
      .readdirSync(migrationsDir)
      .filter((entry) => /^\d{14}_order_shop_created_at_idx$/.test(entry));
    expect(dirs).toHaveLength(1);
    const sql = fs.readFileSync(
      path.join(migrationsDir, dirs[0], "migration.sql"),
      "utf8",
    );
    expect(sql).toContain(
      'CREATE INDEX "Order_shopId_createdAt_idx" ON "Order"("shopId", "createdAt")',
    );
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
        {
          shopId: "b",
          serviceDate,
          mealType: "LUNCH",
          isOpen: false,
          closeAt: now,
        },
        { shopId: "c", serviceDate, mealType: "DINNER", isOpen: true, closeAt },
        {
          shopId: "d",
          serviceDate: new Date("2026-12-13T00:00:00Z"),
          mealType: "LUNCH",
          isOpen: true,
          closeAt,
        },
      ],
    });
    const ids = await findAcceptingShopIds(["a", "b", "c", "d"], {
      db,
      now: () => now,
    });
    expect([...ids]).toEqual(["a"]);
  });

  it("ngoài mọi khung giờ thì không quán nào nhận đơn", async () => {
    const late = new Date("2026-12-14T16:00:00Z"); // 23:00 VN
    const db = fakeDb({
      shopMeals: [
        {
          shopId: "a",
          serviceDate,
          mealType: "DINNER",
          isOpen: true,
          closeAt: late,
        },
      ],
    });
    expect(
      (await findAcceptingShopIds(["a"], { db, now: () => late })).size,
    ).toBe(0);
  });
});

describe("listKhachShops", () => {
  it("bỏ quán khóa, kèm địa chỉ, SĐT, loại món, số suất và trạng thái", async () => {
    const now = new Date("2026-12-14T05:00:00Z");
    const r = order("a", now, [2]);
    const db = fakeDb({
      shops: [
        shop("a", {
          saleMode: "ITEM",
          address: "1 A",
          phone: "090",
          dishCategories: [{ category: { name: "Cơm" } }],
        }),
        shop("b"),
        shop("x", { isLocked: true }),
      ],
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
    expect(list[0]).toMatchObject({
      address: "1 A",
      phone: "090",
      saleMode: "ITEM",
      categories: ["Cơm"],
      soldLast7Days: 2,
      isAcceptingOrders: true,
    });
    expect(list[1]).toMatchObject({
      categories: [],
      soldLast7Days: 0,
      isAcceptingOrders: false,
    });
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
    const menu = await getKhachShopMenu("a", {
      db,
      now: () => new Date("2026-12-14T05:00:00Z"),
    });
    expect(menu).not.toBeNull();
    expect(
      Object.fromEntries(menu!.dishes.map((d) => [d.id, d.isOrderable])),
    ).toEqual({
      ok: true,
      het: false,
      an: false,
    });
    expect(
      Object.fromEntries(menu!.setMeals.map((s) => [s.id, s.isOrderable])),
    ).toEqual({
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
    expect(isDishOrderable({ isAvailable: false, isHidden: false })).toBe(
      false,
    );
    expect(isDishOrderable({ isAvailable: true, isHidden: true })).toBe(false);
  });
});

/* ---------- Route công khai /quan/<id> ---------- */

describe("isCustomerShopPath", () => {
  it("chỉ /quan/<cuid> là trang khách công khai", () => {
    const id = "cmabcdefghijklmnopqrstuvw";
    expect(isCustomerShopPath(`/quan/${id}`)).toBe(true);
    expect(requiredRoleForPath(`/quan/${id}`)).toBeNull();
    expect(isCustomerShopPath(`/quan/${id}/dat-don`)).toBe(true);
    expect(requiredRoleForPath(`/quan/${id}/dat-don`)).toBeNull();
    for (const p of [
      "/quan",
      "/quan/mon",
      "/quan/don",
      "/quan/mon/suat",
      `/quan/${id}/sua`,
      `/quan/${id}/dat-don/x`,
      "/quan/mon/dat-don",
      "/quan/mon-an-ngon-nhat-quan",
    ]) {
      expect(isCustomerShopPath(p), p).toBe(false);
      expect(requiredRoleForPath(p), p).toBe("SELLER");
    }
  });
});

// Đảm bảo kiểu fake DB khớp với KhachShopDb.
const _typecheck: KhachShopDb = fakeDb({});
void _typecheck;
