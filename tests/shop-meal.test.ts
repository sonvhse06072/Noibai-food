import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashSessionToken } from "@/lib/auth/session";
import {
  closeShopMeal,
  getShopMealStatus,
  openShopMeal,
  runShopMealAction,
  vnServiceDate,
  type ShopMealDb,
} from "@/lib/quan/shop-meal";
import type { SessionDb } from "@/lib/auth/session";

const state = vi.hoisted(() => ({
  fake: null as null | ReturnType<typeof fakeDb>,
  token: "tok-a",
}));

// Only the real server action test below relies on these mocks; the other
// tests inject their own db.
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (state.token ? { value: state.token } : undefined),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/db", () => {
  const proxy = new Proxy(
    {},
    {
      get: (_t, prop) =>
        (state.fake!.db as unknown as Record<string | symbol, unknown>)[prop],
    },
  );
  return { prisma: proxy, db: proxy };
});

type Row = {
  id: string;
  shopId: string;
  serviceDate: Date;
  mealType: "LUNCH" | "DINNER";
  openAt: Date;
  closeAt: Date;
  isOpen: boolean;
};

function vn(hhmm: string, date = "2026-12-14"): Date {
  return new Date(`${date}T${hhmm}:00+07:00`);
}

const WINDOWS = [
  { mealType: "LUNCH", startTime: "10:00", endTime: "13:00" },
  { mealType: "DINNER", startTime: "16:00", endTime: "20:00" },
];

function fakeDb() {
  const shops = new Map([
    ["shop-a", { id: "shop-a", isLocked: false }],
    ["shop-b", { id: "shop-b", isLocked: false }],
    ["shop-locked", { id: "shop-locked", isLocked: true }],
  ]);
  const accounts = {
    "acc-a": { id: "acc-a", username: "a", displayName: "A", role: "SELLER", shopId: "shop-a", isLocked: false },
    "acc-b": { id: "acc-b", username: "b", displayName: "B", role: "SELLER", shopId: "shop-b", isLocked: false },
    "acc-admin": { id: "acc-admin", username: "ad", displayName: "Ad", role: "ADMIN", shopId: null, isLocked: false },
  } as const;
  const sessions = new Map<string, { id: string; accountId: keyof typeof accounts }>([
    [hashSessionToken("tok-a"), { id: "s-a", accountId: "acc-a" }],
    [hashSessionToken("tok-b"), { id: "s-b", accountId: "acc-b" }],
    [hashSessionToken("tok-admin"), { id: "s-ad", accountId: "acc-admin" }],
  ]);
  const rows: Row[] = [];
  const key = (w: { shopId: string; serviceDate: Date; mealType: string }) =>
    `${w.shopId}|${w.serviceDate.toISOString()}|${w.mealType}`;
  const find = (w: { shopId: string; serviceDate: Date; mealType: string }) =>
    rows.find((r) => key(r) === key(w)) ?? null;

  const db = {
    session: {
      async findUnique({ where }: { where: { tokenHash: string } }) {
        const s = sessions.get(where.tokenHash);
        if (!s) return null;
        return {
          ...s,
          expiresAt: new Date("2100-01-01"),
          lastSeenAt: new Date(),
          account: accounts[s.accountId],
        };
      },
      async updateMany() {
        return { count: 1 };
      },
      async deleteMany() {
        return { count: 0 };
      },
    },
    mealWindow: {
      async findMany() {
        return WINDOWS;
      },
    },
    shop: {
      async findUnique({ where }: { where: { id: string } }) {
        return shops.get(where.id) ?? null;
      },
    },
    shopMeal: {
      async findUnique({ where }: { where: { shopId_serviceDate_mealType: Row } }) {
        const r = find(where.shopId_serviceDate_mealType);
        return r ? { ...r } : null;
      },
      async upsert({
        where,
        create,
        update,
      }: {
        where: { shopId_serviceDate_mealType: Row };
        create: Omit<Row, "id">;
        update: Partial<Row>;
      }) {
        const r = find(where.shopId_serviceDate_mealType);
        if (r) {
          Object.assign(r, update);
          return { ...r };
        }
        const next = { id: `sm-${rows.length + 1}`, ...create };
        rows.push(next);
        return { ...next };
      },
      async updateMany({
        where,
        data,
      }: {
        where: Partial<Row>;
        data: Partial<Row>;
      }) {
        let count = 0;
        for (const r of rows) {
          if (
            r.shopId === where.shopId &&
            r.serviceDate.getTime() === where.serviceDate!.getTime() &&
            r.mealType === where.mealType &&
            (where.isOpen === undefined || r.isOpen === where.isOpen)
          ) {
            Object.assign(r, data);
            count += 1;
          }
        }
        return { count };
      },
    },
  } as unknown as ShopMealDb & SessionDb;
  return { db, rows };
}

describe("shop meal (mở / đóng bữa)", () => {
  it("ngày phục vụ theo giờ VN", () => {
    // 23:30 UTC ngày 13 = 06:30 ngày 14 giờ VN
    expect(vnServiceDate(new Date("2026-12-13T23:30:00Z")).toISOString()).toBe(
      "2026-12-14T00:00:00.000Z",
    );
  });

  it("ngoài khung giờ: không có bữa hiện tại, mở/đóng bị từ chối, không ghi DB", async () => {
    const { db, rows } = fakeDb();
    const now = () => vn("14:30");
    expect(await getShopMealStatus("shop-a", { db, now })).toEqual({ meal: null, state: null });
    expect(await openShopMeal("shop-a", "lunch", { db, now })).toEqual({
      ok: false,
      code: "OUTSIDE_WINDOW",
    });
    expect(await openShopMeal("shop-a", "dinner", { db, now })).toEqual({
      ok: false,
      code: "OUTSIDE_WINDOW",
    });
    expect(rows).toHaveLength(0);
  });

  it("trong khung trưa không mở được bữa tối", async () => {
    const { db, rows } = fakeDb();
    const r = await openShopMeal("shop-a", "dinner", { db, now: () => vn("11:00") });
    expect(r).toEqual({ ok: false, code: "OUTSIDE_WINDOW" });
    expect(rows).toHaveLength(0);
  });

  it("mở → đóng (ghi giờ đóng) → mở lại trong khung", async () => {
    const { db, rows } = fakeDb();
    const opened = await openShopMeal("shop-a", "lunch", { db, now: () => vn("10:15") });
    expect(opened.ok).toBe(true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      shopId: "shop-a",
      mealType: "LUNCH",
      isOpen: true,
      openAt: vn("10:15"),
      closeAt: vn("13:00"),
    });
    expect(rows[0].serviceDate.toISOString()).toBe("2026-12-14T00:00:00.000Z");

    const status = await getShopMealStatus("shop-a", { db, now: () => vn("10:20") });
    expect(status.meal).toBe("lunch");
    expect(status.state?.isOpen).toBe(true);

    const closed = await closeShopMeal("shop-a", "lunch", { db, now: () => vn("11:45") });
    expect(closed.ok).toBe(true);
    expect(rows[0]).toMatchObject({ isOpen: false, closeAt: vn("11:45") });

    expect(await closeShopMeal("shop-a", "lunch", { db, now: () => vn("11:46") })).toEqual({
      ok: false,
      code: "NOT_OPEN",
    });

    const reopened = await openShopMeal("shop-a", "lunch", { db, now: () => vn("12:00") });
    expect(reopened.ok).toBe(true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ isOpen: true, openAt: vn("12:00") });
  });

  it("đóng sau khi hết khung bị từ chối", async () => {
    const { db, rows } = fakeDb();
    await openShopMeal("shop-a", "lunch", { db, now: () => vn("10:15") });
    expect(await closeShopMeal("shop-a", "lunch", { db, now: () => vn("13:00") })).toEqual({
      ok: false,
      code: "OUTSIDE_WINDOW",
    });
    expect(rows[0].isOpen).toBe(true);
  });

  it("quán bị khóa / không tồn tại không mở được", async () => {
    const { db, rows } = fakeDb();
    const now = () => vn("17:00");
    expect(await openShopMeal("shop-locked", "dinner", { db, now })).toEqual({
      ok: false,
      code: "SHOP_LOCKED",
    });
    expect(await openShopMeal("shop-x", "dinner", { db, now })).toEqual({
      ok: false,
      code: "SHOP_NOT_FOUND",
    });
    expect(rows).toHaveLength(0);
  });
});

describe("runShopMealAction (thân server action)", () => {
  it("gọi thẳng action ngoài khung bị từ chối", async () => {
    const { db, rows } = fakeDb();
    const r = await runShopMealAction(
      { intent: "open", meal: "lunch" },
      { db, token: "tok-a", now: () => vn("09:59") },
    );
    expect(r).toEqual({ ok: false, code: "OUTSIDE_WINDOW" });
    expect(rows).toHaveLength(0);
  });

  it("chưa đăng nhập hoặc không phải quán bị từ chối", async () => {
    const { db, rows } = fakeDb();
    const now = () => vn("11:00");
    for (const token of [null, "sai", "tok-admin"]) {
      expect(
        await runShopMealAction({ intent: "open", meal: "lunch" }, { db, token, now }),
      ).toEqual({ ok: false, code: "UNAUTHORIZED" });
    }
    expect(rows).toHaveLength(0);
  });

  it("đầu vào sai bị từ chối", async () => {
    const { db } = fakeDb();
    const deps = { db, token: "tok-a", now: () => vn("11:00") };
    expect(await runShopMealAction({ intent: "open", meal: "breakfast" }, deps)).toEqual({
      ok: false,
      code: "INVALID_INPUT",
    });
    expect(await runShopMealAction({ intent: "xoa", meal: "lunch" }, deps)).toEqual({
      ok: false,
      code: "INVALID_INPUT",
    });
  });

  it("quán A không đổi được bữa của quán B", async () => {
    const { db, rows } = fakeDb();
    const now = () => vn("11:00");
    // Quán B mở bữa trưa.
    expect(
      (await runShopMealAction({ intent: "open", meal: "lunch" }, { db, token: "tok-b", now }))
        .ok,
    ).toBe(true);
    // Quán A gửi kèm shopId của B: bị bỏ qua, chỉ tác động lên quán A.
    const closeByA = await runShopMealAction(
      { intent: "close", meal: "lunch", shopId: "shop-b" } as never,
      { db, token: "tok-a", now },
    );
    expect(closeByA).toEqual({ ok: false, code: "NOT_OPEN" });
    expect(rows.find((r) => r.shopId === "shop-b")?.isOpen).toBe(true);

    await runShopMealAction({ intent: "open", meal: "lunch" }, { db, token: "tok-a", now });
    await runShopMealAction({ intent: "close", meal: "lunch" }, { db, token: "tok-a", now });
    expect(rows.find((r) => r.shopId === "shop-a")?.isOpen).toBe(false);
    expect(rows.find((r) => r.shopId === "shop-b")?.isOpen).toBe(true);
  });
});

describe("toggleShopMealAction (server action thật)", () => {
  beforeEach(() => {
    state.fake = fakeDb();
    state.token = "tok-a";
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function call(intent: string, meal: string, extra: Record<string, string> = {}) {
    const { toggleShopMealAction } = await import("@/app/quan/actions");
    const fd = new FormData();
    fd.set("intent", intent);
    fd.set("meal", meal);
    for (const [k, v] of Object.entries(extra)) fd.set(k, v);
    return toggleShopMealAction({ error: null, code: null }, fd);
  }

  it("ngoài khung: trả mã OUTSIDE_WINDOW, không ghi DB", async () => {
    vi.setSystemTime(vn("14:00"));
    const r = await call("open", "lunch");
    expect(r.code).toBe("OUTSIDE_WINDOW");
    expect(r.error).toMatch(/khung giờ/);
    expect(state.fake!.rows).toHaveLength(0);
  });

  it("trong khung: mở cho đúng quán của phiên, bỏ qua shopId gửi lên", async () => {
    vi.setSystemTime(vn("17:00"));
    const r = await call("open", "dinner", { shopId: "shop-b" });
    expect(r).toEqual({ error: null, code: null });
    expect(state.fake!.rows.map((x) => [x.shopId, x.mealType, x.isOpen])).toEqual([
      ["shop-a", "DINNER", true],
    ]);
  });
});
