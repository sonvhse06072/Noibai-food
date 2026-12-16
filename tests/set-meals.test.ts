import type { Dish, SetMeal, SetMealItem, ShopPriceTier } from "@prisma/client";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/* ---------- Fake DB: đủ cho các truy vấn set-meals.ts dùng, có rollback transaction ---------- */

type Where = Record<string, unknown>;

interface State {
  dishes: Dish[];
  setMeals: SetMeal[];
  items: SetMealItem[];
  tiers: ShopPriceTier[];
}

let state: State = { dishes: [], setMeals: [], items: [], tiers: [] };
let seq = 0;
let failNextItemCreate = false;

function matches(row: object, where: Where = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    const value = (row as Record<string, unknown>)[key];
    if (cond && typeof cond === "object" && "in" in cond) {
      return (cond as { in: unknown[] }).in.includes(value);
    }
    return value === cond;
  });
}

function withItems(sm: SetMeal, include?: unknown) {
  if (!include) return { ...sm };
  return {
    ...sm,
    items: state.items
      .filter((i) => i.setMealId === sm.id)
      .map((i) => ({ ...i, dish: { ...state.dishes.find((d) => d.id === i.dishId)! } })),
  };
}

function addItem(setMealId: string, dishId: string) {
  if (failNextItemCreate) {
    failNextItemCreate = false;
    throw new Error("db down");
  }
  if (state.items.some((i) => i.setMealId === setMealId && i.dishId === dishId)) {
    throw new Error("unique violation");
  }
  state.items.push({ id: `item_${String(++seq).padStart(4, "0")}`, setMealId, dishId, quantity: 1 });
}

const fakeDb = {
  // Suất mẫu chỉ dành cho quán bán suất (COMBO).
  shop: { findUnique: vi.fn(async () => ({ saleMode: "COMBO" as const })) },
  dish: {
    findMany: vi.fn(async ({ where }: { where: Where }) =>
      state.dishes.filter((d) => matches(d, where)).map((d) => ({ ...d })),
    ),
  },
  setMeal: {
    findMany: vi.fn(async ({ where, include }: { where: Where; include?: unknown }) =>
      state.setMeals.filter((s) => matches(s, where)).map((s) => withItems(s, include)),
    ),
    findFirst: vi.fn(async ({ where, include }: { where: Where; include?: unknown }) => {
      const found = state.setMeals.find((s) => matches(s, where));
      return found ? withItems(found, include) : null;
    }),
    create: vi.fn(
      async ({
        data,
        include,
      }: {
        data: {
          shopId: string;
          name: string;
          priceVnd: number;
          imageUrl?: string | null;
          items?: { create: { dishId: string }[] };
        };
        include?: unknown;
      }) => {
        const now = new Date();
        const row: SetMeal = {
          id: `sm_${++seq}`,
          shopId: data.shopId,
          name: data.name,
          description: null,
          imageUrl: data.imageUrl ?? null,
          priceVnd: data.priceVnd,
          isAvailable: true,
          isHidden: false,
          sortOrder: 0,
          createdAt: now,
          updatedAt: now,
        };
        state.setMeals.push(row);
        for (const it of data.items?.create ?? []) addItem(row.id, it.dishId);
        return withItems(row, include);
      },
    ),
    updateMany: vi.fn(async ({ where, data }: { where: Where; data: Partial<SetMeal> }) => {
      let count = 0;
      state.setMeals = state.setMeals.map((s) => {
        if (!matches(s, where)) return s;
        count++;
        return { ...s, ...data, updatedAt: new Date() };
      });
      return { count };
    }),
  },
  shopPriceTier: {
    findMany: vi.fn(async ({ where }: { where: Where }) =>
      state.tiers
        .filter((t) => matches(t, where))
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((t) => ({ ...t })),
    ),
    findFirst: vi.fn(async ({ where }: { where: Where }) => {
      const found = state.tiers.find((t) => matches(t, where));
      return found ? { ...found } : null;
    }),
  },
  setMealItem: {
    deleteMany: vi.fn(async ({ where }: { where: Where }) => {
      const before = state.items.length;
      state.items = state.items.filter((i) => !matches(i, where));
      return { count: before - state.items.length };
    }),
    createMany: vi.fn(async ({ data }: { data: { setMealId: string; dishId: string }[] }) => {
      for (const d of data) addItem(d.setMealId, d.dishId);
      return { count: data.length };
    }),
  },
  $transaction: vi.fn(async <T,>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
    const snapshot = structuredClone(state);
    try {
      return await fn(txClient);
    } catch (err) {
      state = snapshot;
      throw err;
    }
  }),
};

const txClient = {
  dish: fakeDb.dish,
  setMeal: fakeDb.setMeal,
  setMealItem: fakeDb.setMealItem,
  shopPriceTier: fakeDb.shopPriceTier,
};

/* ---------- Mock cho server actions / page ---------- */

let sessionShopId: string | null = "shop_A";

vi.mock("@/lib/db", () => ({ prisma: fakeDb, db: fakeDb }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));
vi.mock("@/lib/auth/guards", () => {
  class AuthError extends Error {
    constructor(
      public readonly status: number,
      message: string,
    ) {
      super(message);
    }
  }
  return {
    AuthError,
    requireSeller: vi.fn(async () => {
      if (!sessionShopId) throw new AuthError(401, "no session");
      return { user: { role: "SELLER", shopId: sessionShopId } };
    }),
  };
});
const saveUploadedImage = vi.fn();
vi.mock("@/lib/upload", () => ({
  UPLOAD_NAME_PATTERN: /^[a-f0-9]{32}\.(jpg|png|webp)$/,
  saveUploadedImage: (...args: unknown[]) => saveUploadedImage(...args),
}));
const IMG_A = `${"a".repeat(32)}.jpg`;
const IMG_B = `${"b".repeat(32)}.png`;

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) =>
    React.createElement("a", { href, ...rest }, children),
}));
vi.mock("@/lib/auth/page-guard", () => ({
  requireRolePage: vi.fn(async () => ({ user: { role: "SELLER", shopId: sessionShopId } })),
}));
vi.mock("@/app/quan/mon/suat/set-meal-form", () => ({
  SetMealForm: (props: {
    dishes: { id: string }[];
    priceTiers: number[];
    currentImageUrl?: string | null;
    initialValues?: { dishIds?: string[]; price?: string };
  }) =>
    React.createElement("div", {
      "data-dishes": props.dishes.map((d) => d.id).join(","),
      "data-selected": (props.initialValues?.dishIds ?? []).join(","),
      "data-tiers": props.priceTiers.join(","),
      "data-price": props.initialValues?.price ?? "",
      "data-image": props.currentImageUrl ?? "",
    }),
}));

const lib = await import("@/lib/quan/set-meals");
const actions = await import("@/app/quan/mon/suat/actions");
const { default: SetMealsPage } = await import("@/app/quan/mon/suat/page");
const { default: EditSetMealPage } = await import("@/app/quan/mon/suat/[id]/sua/page");
const { default: CreateSetMealPage } = await import("@/app/quan/mon/suat/them/page");

/** Mức giá còn hiệu lực của mỗi quán trong các test (trừ khi test tự đổi). */
const TIERS = [45000, 50000, 55000, 60000, 65000, 75000];

function seedTier(shopId: string, priceVnd: number, extra: Partial<ShopPriceTier> = {}) {
  const now = new Date();
  const row: ShopPriceTier = {
    id: `tier_${++seq}`,
    shopId,
    priceTierId: `pt_${priceVnd}`,
    priceVnd,
    sortOrder: state.tiers.filter((t) => t.shopId === shopId).length,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
  state.tiers.push(row);
  return row;
}

function seedDish(shopId: string, extra: Partial<Dish> = {}): Dish {
  const now = new Date();
  const row: Dish = {
    id: `dish_${++seq}`,
    shopId,
    name: `Món ${seq}`,
    description: null,
    imageUrl: null,
    priceVnd: 30000,
    unitPriceVnd: null,
    groupId: null,
    isAvailable: true,
    isHidden: false,
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
  state.dishes.push(row);
  return row;
}

async function seedSetMeal(shopId: string, dishIds: string[], extra: Partial<SetMeal> = {}) {
  const res = await lib.createSetMeal(shopId, { name: "Suất seed", price: "50000", dishIds });
  if (!res.ok) throw new Error(`seed failed: ${res.code}`);
  if (Object.keys(extra).length > 0) {
    state.setMeals = state.setMeals.map((s) => (s.id === res.setMeal.id ? { ...s, ...extra } : s));
  }
  return res.setMeal;
}

function form(fields: Record<string, string | string[]>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const one of Array.isArray(v) ? v : [v]) fd.append(k, one);
  }
  return fd;
}

const emptyState = { error: null, fieldErrors: {}, values: { name: "", price: "", dishIds: [] } };

function render(node: React.ReactNode): string {
  return renderToStaticMarkup(node);
}

// Các page dùng JSX runtime cổ điển trong vitest: cần React toàn cục khi gọi component.
const g = globalThis as { React?: typeof React };
const prevReact = g.React;
beforeAll(() => {
  g.React = React;
});
afterAll(() => {
  if (prevReact === undefined) delete g.React;
  else g.React = prevReact;
});

beforeEach(() => {
  state = { dishes: [], setMeals: [], items: [], tiers: [] };
  for (const shop of ["shop_A", "shop_B"]) for (const price of TIERS) seedTier(shop, price);
  sessionShopId = "shop_A";
  failNextItemCreate = false;
  vi.clearAllMocks();
  saveUploadedImage.mockReset();
});

/* ---------- isSetMealOrderable ---------- */

describe("isSetMealOrderable", () => {
  const ok = { isAvailable: true, isHidden: false };

  it("đủ món sẵn và suất không ẩn → true", () => {
    expect(lib.isSetMealOrderable({ isHidden: false, items: [{ dish: ok }, { dish: ok }] })).toBe(true);
    expect(lib.setMealBlockReason({ isHidden: false, items: [{ dish: ok }] })).toBeNull();
  });

  it("có ≥1 món hết → false", () => {
    const sm = { isHidden: false, items: [{ dish: ok }, { dish: { isAvailable: false, isHidden: false } }] };
    expect(lib.isSetMealOrderable(sm)).toBe(false);
    expect(lib.setMealBlockReason(sm)).toBe("Có món đã hết");
  });

  it("có ≥1 món bị ẩn → false (kể cả món ẩn vẫn đang 'còn')", () => {
    const sm = { isHidden: false, items: [{ dish: ok }, { dish: { isAvailable: true, isHidden: true } }] };
    expect(lib.isSetMealOrderable(sm)).toBe(false);
    expect(lib.setMealBlockReason(sm)).toBe("Có món đã ẩn");
  });

  it("suất bị ẩn → false dù đủ món", () => {
    expect(lib.isSetMealOrderable({ isHidden: true, items: [{ dish: ok }] })).toBe(false);
  });

  it("suất không có món hoặc món mất liên kết → false", () => {
    expect(lib.isSetMealOrderable({ isHidden: false, items: [] })).toBe(false);
    expect(lib.isSetMealOrderable({ isHidden: false, items: [{ dish: null }] })).toBe(false);
  });

  it("dùng được trực tiếp với dữ liệu từ DB", async () => {
    const a = seedDish("shop_A");
    const b = seedDish("shop_A");
    const sm = await seedSetMeal("shop_A", [a.id, b.id]);
    expect(lib.isSetMealOrderable(sm)).toBe(true);
    state.dishes = state.dishes.map((d) => (d.id === b.id ? { ...d, isAvailable: false } : d));
    const [reloaded] = await lib.listShopSetMeals("shop_A");
    expect(lib.isSetMealOrderable(reloaded)).toBe(false);
  });
});

/* ---------- validateSetMealInput ---------- */

describe("validateSetMealInput", () => {
  it("báo lỗi theo trường: thiếu tên, giá sai, chưa chọn món", () => {
    const res = lib.validateSetMealInput({ name: " ", price: "abc", dishIds: [] });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.code).toBe("du-lieu-khong-hop-le");
    expect(Object.keys(res.fieldErrors).sort()).toEqual(["dishIds", "name", "priceVnd"]);
  });

  it("chuẩn hóa: trim tên, giá '55.000', bỏ id trùng", () => {
    const res = lib.validateSetMealInput({ name: "  Suất A ", price: "55.000", dishIds: ["d1", "d2", "d1"] });
    expect(res).toEqual({ ok: true, data: { name: "Suất A", priceVnd: 55000, dishIds: ["d1", "d2"] } });
  });

  it("dishIds không phải mảng chuỗi hợp lệ → lỗi", () => {
    for (const bad of [undefined, "d1", [123], [""], [{}]]) {
      const res = lib.validateSetMealInput({ name: "X", price: "1000", dishIds: bad });
      expect(res.ok, String(bad)).toBe(false);
    }
    const many = Array.from({ length: lib.SET_MEAL_MAX_DISHES + 1 }, (_, i) => `d${i}`);
    expect(lib.validateSetMealInput({ name: "X", price: "1000", dishIds: many }).ok).toBe(false);
  });

  it("chưa chọn giá, giá 0 hoặc âm → lỗi", () => {
    expect(lib.validateSetMealInput({ name: "X", price: "", dishIds: ["d"] }).ok).toBe(false);
    expect(lib.validateSetMealInput({ name: "X", price: "0", dishIds: ["d"] }).ok).toBe(false);
    expect(lib.validateSetMealInput({ name: "X", price: "-5", dishIds: ["d"] }).ok).toBe(false);
  });
});

/* ---------- lib: tạo/sửa/ẩn, giới hạn theo quán ---------- */

describe("set-meals lib", () => {
  it("tạo suất từ 2 món của quán, ghi SetMeal + SetMealItem trong một transaction", async () => {
    const a = seedDish("shop_A");
    const b = seedDish("shop_A");
    const res = await lib.createSetMeal("shop_A", { name: "Suất trưa", price: "60000", dishIds: [a.id, b.id] });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.setMeal).toMatchObject({ shopId: "shop_A", name: "Suất trưa", priceVnd: 60000, isHidden: false });
    expect(res.setMeal.items.map((i) => i.dishId)).toEqual([a.id, b.id]);
    expect(fakeDb.$transaction).toHaveBeenCalledTimes(1);
    expect(state.items).toHaveLength(2);
  });

  it("không đưa món của quán B hoặc món đã ẩn vào suất của quán A", async () => {
    const a = seedDish("shop_A");
    const b = seedDish("shop_B");
    const hidden = seedDish("shop_A", { isHidden: true });
    for (const ids of [[a.id, b.id], [b.id], [a.id, hidden.id], [a.id, "khong-ton-tai"]]) {
      const res = await lib.createSetMeal("shop_A", { name: "X", price: "50000", dishIds: ids });
      expect(res, ids.join()).toMatchObject({ ok: false, code: "mon-khong-hop-le" });
    }
    expect(state.setMeals).toHaveLength(0);
    expect(state.items).toHaveLength(0);
  });

  it("danh sách của quán có cả suất đã ẩn (xếp cuối), chỉ của đúng quán", async () => {
    const a = seedDish("shop_A");
    const b = seedDish("shop_B");
    const hidden = await seedSetMeal("shop_A", [a.id], { isHidden: true });
    const mine = await seedSetMeal("shop_A", [a.id]);
    const mine2 = await seedSetMeal("shop_A", [a.id]);
    await seedSetMeal("shop_B", [b.id]);
    expect((await lib.listShopSetMeals("shop_A")).map((s) => s.id)).toEqual([
      mine.id,
      mine2.id,
      hidden.id,
    ]);
    expect(await lib.listShopSetMeals("")).toEqual([]);
  });

  it("sửa giá, tên và món của suất; món cũ được thay hết", async () => {
    const a = seedDish("shop_A");
    const b = seedDish("shop_A");
    const c = seedDish("shop_A");
    const sm = await seedSetMeal("shop_A", [a.id, b.id]);
    const res = await lib.updateSetMeal("shop_A", sm.id, { name: "Suất mới", price: "75000", dishIds: [b.id, c.id] });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.setMeal).toMatchObject({ name: "Suất mới", priceVnd: 75000 });
    expect(res.setMeal.items.map((i) => i.dishId).sort()).toEqual([b.id, c.id].sort());
    expect(state.items.filter((i) => i.setMealId === sm.id)).toHaveLength(2);
  });

  it("lỗi giữa chừng khi sửa thì rollback: giá và món cũ giữ nguyên", async () => {
    const a = seedDish("shop_A");
    const b = seedDish("shop_A");
    const sm = await seedSetMeal("shop_A", [a.id]);
    const before = structuredClone(state);
    failNextItemCreate = true;
    await expect(
      lib.updateSetMeal("shop_A", sm.id, { name: "Đổi", price: "75000", dishIds: [b.id] }),
    ).rejects.toThrow("db down");
    expect(state).toEqual(before);
  });

  it("quán A không xem/sửa/ẩn suất của quán B, không đưa món B vào suất mình", async () => {
    const a = seedDish("shop_A");
    const b = seedDish("shop_B");
    const smB = await seedSetMeal("shop_B", [b.id]);
    const smA = await seedSetMeal("shop_A", [a.id]);
    const before = structuredClone(state);

    expect(await lib.getShopSetMeal("shop_A", smB.id)).toBeNull();
    expect(
      await lib.updateSetMeal("shop_A", smB.id, { name: "Hack", price: "1", dishIds: [a.id] }),
    ).toMatchObject({ ok: false, code: "khong-tim-thay" });
    expect(await lib.hideSetMeal("shop_A", smB.id)).toMatchObject({ ok: false, code: "khong-tim-thay" });
    expect(
      await lib.updateSetMeal("shop_A", smA.id, { name: "Hack", price: "50000", dishIds: [a.id, b.id] }),
    ).toMatchObject({ ok: false, code: "mon-khong-hop-le" });
    expect(state).toEqual(before);

    // Mọi lệnh ghi suất đều có điều kiện shopId.
    for (const call of fakeDb.setMeal.updateMany.mock.calls) {
      expect(call[0].where.shopId).toBeDefined();
    }
  });

  it("ẩn suất chỉ bật cờ, không xóa SetMeal/SetMealItem; suất ẩn vẫn sửa được, hiện lại được", async () => {
    const a = seedDish("shop_A");
    const sm = await seedSetMeal("shop_A", [a.id]);
    expect(await lib.hideSetMeal("shop_A", sm.id)).toEqual({ ok: true });
    expect(state.setMeals.find((s) => s.id === sm.id)?.isHidden).toBe(true);
    expect(state.items.filter((i) => i.setMealId === sm.id)).toHaveLength(1);
    expect(await lib.getShopSetMeal("shop_A", sm.id)).toMatchObject({ id: sm.id, isHidden: true });
    expect(
      await lib.updateSetMeal("shop_A", sm.id, { name: "Đổi tên", price: "50000", dishIds: [a.id] }),
    ).toMatchObject({ ok: true, setMeal: { name: "Đổi tên", isHidden: true } });
    // Ẩn lại lần nữa không lỗi (bấm hai lần).
    expect(await lib.hideSetMeal("shop_A", sm.id)).toEqual({ ok: true });

    expect(await lib.unhideSetMeal("shop_A", sm.id)).toEqual({ ok: true });
    expect(state.setMeals.find((s) => s.id === sm.id)?.isHidden).toBe(false);
  });

  it("quán A không hiện lại được suất đã ẩn của quán B", async () => {
    const b = seedDish("shop_B");
    const smB = await seedSetMeal("shop_B", [b.id], { isHidden: true });
    const before = structuredClone(state);
    expect(await lib.unhideSetMeal("shop_A", smB.id)).toMatchObject({ ok: false, code: "khong-tim-thay" });
    expect(await lib.unhideSetMeal("shop_A", "")).toMatchObject({ ok: false, code: "khong-tim-thay" });
    expect(state).toEqual(before);
  });

  it("module không có hàm xóa cứng suất", () => {
    expect(Object.keys(lib).filter((k) => /delete|remove|destroy/i.test(k))).toEqual([]);
    expect("delete" in fakeDb.setMeal).toBe(false);
  });
});

/* ---------- giá suất chọn từ mức giá của quán; ảnh suất ---------- */

describe("suất mẫu: giá theo mức giá quán và ảnh", () => {
  it("tạo suất với giá không thuộc mức giá còn hiệu lực của quán → từ chối, không ghi gì", async () => {
    const a = seedDish("shop_A");
    seedTier("shop_B", 52000);
    seedTier("shop_A", 58000, { deletedAt: new Date() });
    // 52000: chỉ là mức của quán B; 58000: mức đã xóa mềm; 41000: không có ở đâu.
    for (const price of ["52000", "58.000", "41000"]) {
      const res = await lib.createSetMeal("shop_A", { name: "X", price, dishIds: [a.id] });
      expect(res, price).toMatchObject({
        ok: false,
        code: "gia-khong-thuoc-muc",
        fieldErrors: { priceVnd: lib.SET_MEAL_ERROR_MESSAGES["gia-khong-thuoc-muc"] },
      });
    }
    expect(state.setMeals).toHaveLength(0);
    expect(state.items).toHaveLength(0);
  });

  it("sửa suất sang giá không thuộc mức giá quán → từ chối, suất giữ nguyên", async () => {
    const a = seedDish("shop_A");
    const sm = await seedSetMeal("shop_A", [a.id]);
    const before = structuredClone(state);
    const res = await lib.updateSetMeal("shop_A", sm.id, { name: "Đổi", price: "52000", dishIds: [a.id] });
    expect(res).toMatchObject({ ok: false, code: "gia-khong-thuoc-muc" });
    expect(state).toEqual(before);

    // Mức giá đang dùng bị xóa mềm thì lưu lại với giá cũ cũng bị từ chối.
    state.tiers = state.tiers.map((t) =>
      t.shopId === "shop_A" && t.priceVnd === 50000 ? { ...t, deletedAt: new Date() } : t,
    );
    const stale = await lib.updateSetMeal("shop_A", sm.id, { name: "Suất seed", price: "50000", dishIds: [a.id] });
    expect(stale).toMatchObject({ ok: false, code: "gia-khong-thuoc-muc" });
  });

  it("tạo suất lưu ảnh /uploads/<tên>; tên ảnh không hợp lệ bị từ chối", async () => {
    const a = seedDish("shop_A");
    const res = await lib.createSetMeal("shop_A", {
      name: "Suất có ảnh",
      price: "45000",
      dishIds: [a.id],
      imageName: IMG_A,
    });
    expect(res).toMatchObject({ ok: true, setMeal: { imageUrl: `/uploads/${IMG_A}`, priceVnd: 45000 } });
    expect(state.setMeals[0].imageUrl).toBe(`/uploads/${IMG_A}`);

    for (const bad of ["../etc/passwd", "https://evil.example/x.jpg", "x.jpg"]) {
      const r = await lib.createSetMeal("shop_A", { name: "X", price: "45000", dishIds: [a.id], imageName: bad });
      expect(r, bad).toMatchObject({ ok: false, code: "anh-khong-hop-le" });
    }
    expect(state.setMeals).toHaveLength(1);
  });

  it("sửa suất: ảnh mới thay ảnh cũ, không có ảnh mới thì giữ ảnh cũ", async () => {
    const a = seedDish("shop_A");
    const sm = await seedSetMeal("shop_A", [a.id], { imageUrl: `/uploads/${IMG_A}` });
    const keep = await lib.updateSetMeal("shop_A", sm.id, { name: "Giữ ảnh", price: "55000", dishIds: [a.id] });
    expect(keep).toMatchObject({ ok: true, setMeal: { imageUrl: `/uploads/${IMG_A}`, priceVnd: 55000 } });
    const replaced = await lib.updateSetMeal("shop_A", sm.id, {
      name: "Đổi ảnh",
      price: "55000",
      dishIds: [a.id],
      imageName: IMG_B,
    });
    expect(replaced).toMatchObject({ ok: true, setMeal: { imageUrl: `/uploads/${IMG_B}` } });
  });

  it("createSetMealAction: giá ngoài mức bị từ chối trước khi lưu ảnh", async () => {
    const a = seedDish("shop_A");
    saveUploadedImage.mockResolvedValue({ ok: true, name: IMG_A });
    const res = await actions.createSetMealAction(
      emptyState,
      form({ name: "Suất", price: "52000", dishIds: [a.id] }),
    );
    expect(res.error).toBe(lib.SET_MEAL_ERROR_MESSAGES["gia-khong-thuoc-muc"]);
    expect(res.fieldErrors.priceVnd).toBeDefined();
    expect(res.values.price).toBe("52000");
    expect(saveUploadedImage).not.toHaveBeenCalled();
    expect(state.setMeals).toHaveLength(0);
  });

  it("createSetMealAction lưu ảnh tải lên; ảnh lỗi thì báo theo trường", async () => {
    const a = seedDish("shop_A");
    saveUploadedImage.mockResolvedValue({ ok: true, name: IMG_A });
    const fd = form({ name: "Suất ảnh", price: "45000", dishIds: [a.id], imageUrl: `/uploads/${IMG_B}` });
    fd.append("image", new Blob(["x"], { type: "image/png" }));
    await expect(actions.createSetMealAction(emptyState, fd)).rejects.toThrow("REDIRECT:/quan/mon/suat");
    expect(saveUploadedImage).toHaveBeenCalledTimes(1);
    expect(state.setMeals[0]).toMatchObject({ name: "Suất ảnh", priceVnd: 45000, imageUrl: `/uploads/${IMG_A}` });

    saveUploadedImage.mockResolvedValue({ ok: false, code: "sai-dinh-dang", message: "Sai định dạng" });
    const fd2 = form({ name: "Suất lỗi", price: "45000", dishIds: [a.id] });
    fd2.append("image", new Blob(["x"]));
    const res = await actions.createSetMealAction(emptyState, fd2);
    expect(res.fieldErrors.image).toBe("Sai định dạng");
    expect(state.setMeals).toHaveLength(1);
  });

  it("updateSetMealAction đổi ảnh suất của chính quán; suất quán B không lưu ảnh", async () => {
    const a = seedDish("shop_A");
    const b = seedDish("shop_B");
    const sm = await seedSetMeal("shop_A", [a.id]);
    const smB = await seedSetMeal("shop_B", [b.id]);
    saveUploadedImage.mockResolvedValue({ ok: true, name: IMG_B });

    const hack = form({ name: "Hack", price: "45000", dishIds: [a.id] });
    hack.append("image", new Blob(["x"]));
    const res = await actions.updateSetMealAction(smB.id, emptyState, hack);
    expect(res.error).toBe(lib.SET_MEAL_ERROR_MESSAGES["khong-tim-thay"]);
    expect(saveUploadedImage).not.toHaveBeenCalled();

    const fd = form({ name: "Suất seed", price: "45000", dishIds: [a.id] });
    fd.append("image", new Blob(["x"]));
    await expect(actions.updateSetMealAction(sm.id, emptyState, fd)).rejects.toThrow("REDIRECT:/quan/mon/suat");
    expect(state.setMeals.find((s) => s.id === sm.id)?.imageUrl).toBe(`/uploads/${IMG_B}`);
    expect(state.setMeals.find((s) => s.id === smB.id)?.imageUrl).toBeNull();
  });

  it("trang tạo/sửa chỉ đưa mức giá còn hiệu lực của quán mình; giá cũ ngoài mức thì phải chọn lại", async () => {
    const a = seedDish("shop_A");
    seedTier("shop_B", 52000);
    seedTier("shop_A", 58000, { deletedAt: new Date() });
    const sm = await seedSetMeal("shop_A", [a.id], { imageUrl: `/uploads/${IMG_A}` });

    const create = render(await CreateSetMealPage());
    expect(create).toContain(`data-tiers="${TIERS.join(",")}"`);

    const edit = render(await EditSetMealPage({ params: Promise.resolve({ id: sm.id }) }));
    expect(edit).toContain(`data-tiers="${TIERS.join(",")}"`);
    expect(edit).toContain('data-price="50000"');
    expect(edit).toContain(`data-image="/uploads/${IMG_A}"`);
    expect(edit).not.toContain("không còn trong mức giá");

    state.setMeals = state.setMeals.map((s) => (s.id === sm.id ? { ...s, priceVnd: 58000 } : s));
    const stale = render(await EditSetMealPage({ params: Promise.resolve({ id: sm.id }) }));
    expect(stale).toContain('data-price=""');
    expect(stale).toContain("không còn trong mức giá của quán");
  });
});

/* ---------- server actions: shopId luôn lấy từ phiên ---------- */

describe("server actions suất mẫu", () => {
  it("createSetMealAction tạo suất cho quán trong phiên, bỏ qua shopId client gửi", async () => {
    const a = seedDish("shop_A");
    const b = seedDish("shop_A");
    await expect(
      actions.createSetMealAction(
        emptyState,
        form({ name: "Suất 1", price: "55.000", dishIds: [a.id, b.id], shopId: "shop_B" }),
      ),
    ).rejects.toThrow("REDIRECT:/quan/mon/suat");
    expect(state.setMeals).toHaveLength(1);
    expect(state.setMeals[0]).toMatchObject({ shopId: "shop_A", name: "Suất 1", priceVnd: 55000 });
  });

  it("createSetMealAction với món quán B → báo lỗi, không tạo", async () => {
    const a = seedDish("shop_A");
    const b = seedDish("shop_B");
    const res = await actions.createSetMealAction(
      emptyState,
      form({ name: "Suất", price: "50000", dishIds: [a.id, b.id] }),
    );
    expect(res.error).toBe(lib.SET_MEAL_ERROR_MESSAGES["mon-khong-hop-le"]);
    expect(res.fieldErrors.dishIds).toBeDefined();
    expect(res.values.dishIds).toEqual([a.id, b.id]);
    expect(state.setMeals).toHaveLength(0);
  });

  it("gọi thẳng updateSetMealAction / hideSetMealAction với id suất quán B → không đổi gì", async () => {
    const a = seedDish("shop_A");
    const b = seedDish("shop_B");
    const smB = await seedSetMeal("shop_B", [b.id]);
    const before = structuredClone(state);

    const res = await actions.updateSetMealAction(
      smB.id,
      emptyState,
      form({ name: "Hack", price: "1000", dishIds: [a.id] }),
    );
    expect(res.error).toBe(lib.SET_MEAL_ERROR_MESSAGES["khong-tim-thay"]);
    await expect(actions.hideSetMealAction(form({ setMealId: smB.id }))).rejects.toThrow(
      "REDIRECT:/quan/mon/suat?loi=khong-tim-thay",
    );
    expect(state).toEqual(before);
  });

  it("gọi thẳng unhideSetMealAction với id suất đã ẩn của quán B → từ chối, B vẫn ẩn", async () => {
    const b = seedDish("shop_B");
    const smB = await seedSetMeal("shop_B", [b.id], { isHidden: true });
    const before = structuredClone(state);
    await expect(actions.unhideSetMealAction(form({ setMealId: smB.id }))).rejects.toThrow(
      "REDIRECT:/quan/mon/suat?loi=khong-tim-thay",
    );
    expect(state).toEqual(before);
  });

  it("hideSetMealAction / unhideSetMealAction ẩn rồi hiện lại suất của chính quán", async () => {
    const a = seedDish("shop_A");
    const sm = await seedSetMeal("shop_A", [a.id]);
    await expect(actions.hideSetMealAction(form({ setMealId: sm.id }))).rejects.toThrow(
      /^REDIRECT:\/quan\/mon\/suat$/,
    );
    expect(state.setMeals[0].isHidden).toBe(true);
    await expect(actions.unhideSetMealAction(form({ setMealId: sm.id }))).rejects.toThrow(
      /^REDIRECT:\/quan\/mon\/suat$/,
    );
    expect(state.setMeals[0].isHidden).toBe(false);
  });

  it("updateSetMealAction với id rỗng/không phải chuỗi → không tìm thấy", async () => {
    const a = seedDish("shop_A");
    for (const badId of ["", "  ", null, undefined, 1, {}]) {
      const res = await actions.updateSetMealAction(
        badId as unknown as string,
        emptyState,
        form({ name: "X", price: "1000", dishIds: [a.id] }),
      );
      expect(res.error).toBe(lib.SET_MEAL_ERROR_MESSAGES["khong-tim-thay"]);
    }
    expect(state.setMeals).toHaveLength(0);
  });

  it("updateSetMealAction sửa giá suất của chính quán", async () => {
    const a = seedDish("shop_A");
    const sm = await seedSetMeal("shop_A", [a.id]);
    await expect(
      actions.updateSetMealAction(sm.id, emptyState, form({ name: "Suất seed", price: "65000", dishIds: [a.id] })),
    ).rejects.toThrow("REDIRECT:/quan/mon/suat");
    expect(state.setMeals[0].priceVnd).toBe(65000);
  });

  it("chưa đăng nhập → chuyển về /dang-nhap", async () => {
    sessionShopId = null;
    await expect(actions.hideSetMealAction(form({ setMealId: "x" }))).rejects.toThrow("REDIRECT:/dang-nhap");
    await expect(actions.unhideSetMealAction(form({ setMealId: "x" }))).rejects.toThrow("REDIRECT:/dang-nhap");
    await expect(
      actions.createSetMealAction(emptyState, form({ name: "X", price: "1", dishIds: ["d"] })),
    ).rejects.toThrow("REDIRECT:/dang-nhap");
  });
});

/* ---------- pages ---------- */

describe("trang suất mẫu", () => {
  it("danh sách chỉ hiện suất của quán mình, đánh dấu suất không đặt được", async () => {
    const a = seedDish("shop_A", { name: "Cơm gà" });
    const sold = seedDish("shop_A", { name: "Canh chua", isAvailable: false });
    const b = seedDish("shop_B", { name: "Món của B" });
    const ok = await seedSetMeal("shop_A", [a.id]);
    const blocked = await seedSetMeal("shop_A", [a.id, sold.id]);
    const smB = await seedSetMeal("shop_B", [b.id]);

    const html = render(await SetMealsPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Suất mẫu (2)");
    expect(html).toContain(`data-set-meal-id="${ok.id}" data-orderable="true"`);
    expect(html).toContain(`data-set-meal-id="${blocked.id}" data-orderable="false"`);
    expect(html).toContain("Có món đã hết");
    expect(html).not.toContain(smB.id);
    expect(html).not.toContain("Món của B");
  });

  it("?loi=__proto__ không hiện khung lỗi; mã hợp lệ thì hiện", async () => {
    for (const bad of ["__proto__", "toString", "constructor"]) {
      const html = render(await SetMealsPage({ searchParams: Promise.resolve({ loi: bad }) }));
      expect(html).not.toContain('role="alert"');
    }
    const html = render(await SetMealsPage({ searchParams: Promise.resolve({ loi: "khong-tim-thay" }) }));
    expect(html).toContain(lib.SET_MEAL_ERROR_MESSAGES["khong-tim-thay"]);
  });

  it("trang tạo/sửa chỉ đưa món đang hiện của quán mình ra để chọn", async () => {
    const a = seedDish("shop_A");
    const hidden = seedDish("shop_A", { isHidden: true });
    const b = seedDish("shop_B");
    const sm = await seedSetMeal("shop_A", [a.id]);
    // Món bị ẩn sau khi đã nằm trong suất.
    state.items.push({ id: "item_x", setMealId: sm.id, dishId: hidden.id, quantity: 1 });

    const create = render(await CreateSetMealPage());
    expect(create).toContain(`data-dishes="${a.id}"`);
    expect(create).not.toContain(b.id);

    const edit = render(await EditSetMealPage({ params: Promise.resolve({ id: sm.id }) }));
    expect(edit).toContain(`data-dishes="${a.id}"`);
    expect(edit).toContain(`data-selected="${a.id}"`);
    expect(edit).toContain("Món đã ẩn sẽ bị bỏ khỏi suất khi lưu");
  });

  it("trang sửa suất của quán B → 404", async () => {
    const b = seedDish("shop_B");
    const smB = await seedSetMeal("shop_B", [b.id]);
    await expect(EditSetMealPage({ params: Promise.resolve({ id: smB.id }) })).rejects.toThrow("NOT_FOUND");
  });
});
