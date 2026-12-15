import type { PriceTier, ShopPriceTier } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

/* ---------- Fake DB: PriceTier (mức chung) + ShopPriceTier (tick của quán) ---------- */

type Where = Record<string, unknown>;
type Row = Record<string, unknown>;

let shared: PriceTier[] = [];
let ticks: ShopPriceTier[] = [];
let seq = 0;
let failNextCreate = false;

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === "NOT") return !matches(row, cond as Where);
    const value = row[key];
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond) return (cond as { in: unknown[] }).in.includes(value);
      if ("not" in cond) return value !== (cond as { not: unknown }).not;
    }
    return value === cond;
  });
}

function byOrder<T extends { sortOrder: number; priceVnd: number }>(list: T[]): T[] {
  return [...list].sort((a, b) => a.sortOrder - b.sortOrder || a.priceVnd - b.priceVnd);
}

/** Mô phỏng các chỉ mục duy nhất một phần (WHERE deletedAt IS NULL). */
function assertUnique() {
  const seen = new Set<string>();
  const check = (key: string) => {
    if (seen.has(key)) throw new Error(`unique violation ${key}`);
    seen.add(key);
  };
  for (const t of shared) if (!t.deletedAt) check(`price:${t.priceVnd}`);
  for (const t of ticks) {
    if (t.deletedAt) continue;
    check(`shop-price:${t.shopId}:${t.priceVnd}`);
    check(`shop-tier:${t.shopId}:${t.priceTierId}`);
  }
}

function updateRows<T extends Row>(list: T[], where: Where, data: Partial<T>): [T[], number] {
  let count = 0;
  const next = list.map((r) => {
    if (!matches(r, where)) return r;
    count++;
    return { ...r, ...data, updatedAt: new Date() };
  });
  return [next, count];
}

const priceTierTable = {
  findMany: vi.fn(async ({ where }: { where?: Where } = {}) =>
    byOrder(shared.filter((r) => matches(r, where))).map((r) => ({ ...r })),
  ),
  findFirst: vi.fn(
    async ({ where, orderBy }: { where?: Where; orderBy?: { deletedAt?: "desc" } } = {}) => {
      const found = shared.filter((r) => matches(r, where));
      if (orderBy?.deletedAt === "desc") {
        found.sort((a, b) => (b.deletedAt?.getTime() ?? 0) - (a.deletedAt?.getTime() ?? 0));
      }
      const row = found[0];
      return row ? { ...row } : null;
    },
  ),
  create: vi.fn(async ({ data }: { data: { priceVnd: number; sortOrder: number } }) => {
    const now = new Date();
    const row: PriceTier = {
      id: `pt_${++seq}`,
      priceVnd: data.priceVnd,
      sortOrder: data.sortOrder,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    shared.push(row);
    assertUnique();
    return { ...row };
  }),
  update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<PriceTier> }) => {
    [shared] = updateRows(shared, where, data);
    assertUnique();
    return { ...shared.find((r) => r.id === where.id)! };
  }),
  updateMany: vi.fn(async ({ where, data }: { where: Where; data: Partial<PriceTier> }) => {
    let count: number;
    [shared, count] = updateRows(shared, where, data);
    assertUnique();
    return { count };
  }),
  aggregate: vi.fn(async ({ where }: { where?: Where }) => {
    const rows = shared.filter((r) => matches(r, where));
    return { _max: { sortOrder: rows.length ? Math.max(...rows.map((r) => r.sortOrder)) : null } };
  }),
};

const shopTierTable = {
  findMany: vi.fn(async ({ where }: { where?: Where } = {}) =>
    byOrder(ticks.filter((r) => matches(r, where))).map((r) => ({ ...r })),
  ),
  updateMany: vi.fn(async ({ where, data }: { where: Where; data: Partial<ShopPriceTier> }) => {
    let count: number;
    [ticks, count] = updateRows(ticks, where, data);
    assertUnique();
    return { count };
  }),
  createMany: vi.fn(
    async ({
      data,
    }: {
      data: { shopId: string; priceTierId: string; priceVnd: number; sortOrder: number }[];
    }) => {
      if (failNextCreate) {
        failNextCreate = false;
        throw new Error("db down");
      }
      const now = new Date();
      for (const d of data) {
        ticks.push({ id: `tick_${++seq}`, ...d, deletedAt: null, createdAt: now, updatedAt: now });
      }
      assertUnique();
      return { count: data.length };
    },
  ),
  groupBy: vi.fn(async ({ where }: { where?: Where }) => {
    const counts = new Map<string, number>();
    for (const t of ticks.filter((r) => matches(r, where))) {
      counts.set(t.priceTierId, (counts.get(t.priceTierId) ?? 0) + 1);
    }
    return [...counts].map(([priceTierId, n]) => ({ priceTierId, _count: { _all: n } }));
  }),
};

const tables = { priceTier: priceTierTable, shopPriceTier: shopTierTable };
const fakeDb = {
  ...tables,
  // Mức giá chỉ dành cho quán bán suất (COMBO).
  shop: { findUnique: async () => ({ saleMode: "COMBO" as const }) },
  async $transaction<T>(fn: (tx: typeof tables) => Promise<T>): Promise<T> {
    const snapshot = { shared: shared.map((r) => ({ ...r })), ticks: ticks.map((r) => ({ ...r })) };
    try {
      return await fn(tables);
    } catch (err) {
      shared = snapshot.shared;
      ticks = snapshot.ticks;
      throw err;
    }
  },
};

let sessionShopId: string | null = "shop_A";
let adminSignedIn = true;

vi.mock("@/lib/db", () => ({ prisma: fakeDb, db: fakeDb }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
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
    requireAdmin: vi.fn(async () => {
      if (!adminSignedIn) throw new AuthError(403, "not admin");
      return { user: { role: "ADMIN", shopId: null } };
    }),
  };
});

const lib = await import("@/lib/quan/price-tiers");
const admin = await import("@/lib/admin/price-tiers");
const actions = await import("@/app/quan/mon/gia/actions");
const adminActions = await import("@/app/admin/muc-gia/actions");
const guards = await import("@/lib/auth/guards");

function addShared(priceVnd: number, sortOrder = shared.length): PriceTier {
  const now = new Date();
  const row: PriceTier = {
    id: `pt_${++seq}`,
    priceVnd,
    sortOrder,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  shared.push(row);
  return row;
}

function idOf(priceVnd: number): string {
  return shared.find((t) => t.priceVnd === priceVnd && !t.deletedAt)!.id;
}

function active(shopId: string) {
  return byOrder(ticks.filter((r) => r.shopId === shopId && !r.deletedAt)).map((r) => r.priceVnd);
}

function formWith(entries: [string, string][]): FormData {
  const fd = new FormData();
  for (const [k, v] of entries) fd.append(k, v);
  return fd;
}

beforeEach(() => {
  shared = [];
  ticks = [];
  seq = 0;
  failNextCreate = false;
  sessionShopId = "shop_A";
  adminSignedIn = true;
  vi.mocked(guards.requireAdmin).mockClear();
  for (const p of [35000, 40000, 45000, 50000]) addShared(p);
});

describe("validatePriceTierIds", () => {
  it("nhận 1–6 id, bỏ trùng, giữ thứ tự", () => {
    expect(lib.validatePriceTierIds(["a", "b", "a"])).toEqual({ ok: true, ids: ["a", "b"] });
  });

  it("từ chối 0 mức, hơn 6 mức, id không hợp lệ", () => {
    for (const raw of [[], undefined, "a"]) {
      const res = lib.validatePriceTierIds(raw);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.message).toBe("Vui lòng chọn ít nhất 1 mức giá.");
    }
    const many = lib.validatePriceTierIds(["1", "2", "3", "4", "5", "6", "7"]);
    expect(many.ok).toBe(false);
    if (!many.ok) expect(many.message).toBe("Mỗi quán tối đa 6 mức giá.");
    for (const bad of [[""], [null], ["x".repeat(65)]]) {
      const res = lib.validatePriceTierIds(bad);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("muc-khong-hop-le");
    }
  });
});

describe("saveShopPriceTiers / listShopPriceTiers (quán chỉ tick)", () => {
  it("tick mức chung: chép giá/thứ tự, trỏ vào mức chung; bỏ tick là xóa mềm", async () => {
    const res = await lib.saveShopPriceTiers("shop_A", [idOf(45000), idOf(35000)]);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.tiers.map((t) => t.priceVnd)).toEqual([35000, 45000]);
    expect(active("shop_A")).toEqual([35000, 45000]);
    for (const t of ticks) expect(shared.find((s) => s.id === t.priceTierId)?.priceVnd).toBe(t.priceVnd);
    const kept = ticks.find((t) => t.priceVnd === 35000)!.id;

    await lib.saveShopPriceTiers("shop_A", [idOf(35000), idOf(50000)]);
    expect(active("shop_A")).toEqual([35000, 50000]);
    expect(ticks.find((t) => t.priceVnd === 35000 && !t.deletedAt)!.id).toBe(kept);
    expect(ticks.filter((t) => t.deletedAt).map((t) => t.priceVnd)).toEqual([45000]);

    const listed = await lib.listShopPriceTiers("shop_A");
    expect(listed.map((t) => t.priceVnd)).toEqual([35000, 50000]);
  });

  it("bỏ tick rồi tick lại cùng mức: trỏ cùng mức chung", async () => {
    const id40 = idOf(40000);
    await lib.saveShopPriceTiers("shop_A", [idOf(35000), id40]);
    await lib.saveShopPriceTiers("shop_A", [idOf(35000)]);
    const res = await lib.saveShopPriceTiers("shop_A", [id40, idOf(35000)]);
    expect(res.ok).toBe(true);
    const rows40 = ticks.filter((t) => t.priceVnd === 40000);
    expect(rows40).toHaveLength(2);
    expect(rows40.every((t) => t.priceTierId === id40)).toBe(true);
    expect(rows40.filter((t) => !t.deletedAt)).toHaveLength(1);
  });

  it("chỉ tick được mức có trong danh sách chung (không có / đã ẩn bị từ chối, không ghi gì)", async () => {
    await lib.saveShopPriceTiers("shop_A", [idOf(35000)]);
    const before = JSON.stringify(ticks);
    const hiddenId = idOf(50000);
    await admin.hidePriceTier(hiddenId);
    for (const ids of [["khong-co"], [idOf(35000), hiddenId]]) {
      const res = await lib.saveShopPriceTiers("shop_A", ids);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("muc-khong-hop-le");
        expect(res.message).toBe(
          "Có mức giá không còn trong danh sách chung. Vui lòng tải lại trang.",
        );
      }
    }
    expect(JSON.stringify(ticks)).toBe(before);
  });

  it("lỗi giữa transaction thì rollback toàn bộ", async () => {
    await lib.saveShopPriceTiers("shop_A", [idOf(35000), idOf(40000)]);
    failNextCreate = true;
    await expect(lib.saveShopPriceTiers("shop_A", [idOf(35000), idOf(50000)])).rejects.toThrow(
      "db down",
    );
    expect(active("shop_A")).toEqual([35000, 40000]);
    expect(ticks.every((r) => !r.deletedAt)).toBe(true);
  });

  it("mỗi quán một danh sách tick riêng", async () => {
    await lib.saveShopPriceTiers("shop_A", [idOf(35000)]);
    await lib.saveShopPriceTiers("shop_B", [idOf(35000), idOf(50000)]);
    await lib.saveShopPriceTiers("shop_A", [idOf(40000)]);
    expect(active("shop_A")).toEqual([40000]);
    expect(active("shop_B")).toEqual([35000, 50000]);
  });

  it("listShopPriceTierChoices: mọi mức chung đang hiện, đánh dấu mức đã tick", async () => {
    await lib.saveShopPriceTiers("shop_A", [idOf(40000)]);
    const choices = await lib.listShopPriceTierChoices("shop_A");
    expect(choices.map((c) => [c.priceVnd, c.checked])).toEqual([
      [35000, false],
      [40000, true],
      [45000, false],
      [50000, false],
    ]);
  });

  it("shopId rỗng: không tìm thấy, danh sách rỗng", async () => {
    const res = await lib.saveShopPriceTiers("  ", [idOf(35000)]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("khong-tim-thay");
    expect(await lib.listShopPriceTiers("")).toEqual([]);
  });
});

describe("savePriceTiersAction (quán)", () => {
  const initial = { version: 0, error: null, success: null, checkedIds: [] };

  it("lưu theo quán trong phiên, trả các id đã tick", async () => {
    const state = await actions.savePriceTiersAction(
      initial,
      formWith([
        ["priceTierId", idOf(50000)],
        ["priceTierId", idOf(35000)],
      ]),
    );
    expect(state).toEqual({
      version: 1,
      error: null,
      success: "Đã lưu mức giá.",
      checkedIds: [idOf(35000), idOf(50000)],
    });
    expect(active("shop_A")).toEqual([35000, 50000]);
  });

  it("không tick mức nào: báo lỗi tiếng Việt, không ghi gì", async () => {
    const state = await actions.savePriceTiersAction(initial, formWith([]));
    expect(state.error).toBe("Vui lòng chọn ít nhất 1 mức giá.");
    expect(ticks).toHaveLength(0);
  });

  it("form không thể đặt giá: trường price bị bỏ qua", async () => {
    const state = await actions.savePriceTiersAction(
      initial,
      formWith([
        ["price", "1000"],
        ["priceTierId", idOf(35000)],
      ]),
    );
    expect(state.error).toBeNull();
    expect(active("shop_A")).toEqual([35000]);
  });

  it("chưa đăng nhập thì chuyển về trang đăng nhập", async () => {
    sessionShopId = null;
    await expect(
      actions.savePriceTiersAction(initial, formWith([["priceTierId", idOf(35000)]])),
    ).rejects.toThrow(/^REDIRECT:/);
    expect(ticks).toHaveLength(0);
  });
});

describe("mức giá chung (quản trị)", () => {
  it("thêm: kiểm tra giá, chặn trùng, thứ tự trống thì thêm cuối", async () => {
    const ok = await admin.createPriceTier({ priceVnd: "60.000", sortOrder: "" });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect([ok.tier.priceVnd, ok.tier.sortOrder]).toEqual([60000, 4]);

    const cases: [unknown, string][] = [
      ["abc", "Giá phải là số nguyên, ví dụ 35000."],
      ["9000", "Giá phải từ 10.000 đến 500.000 đ."],
      ["501000", "Giá phải từ 10.000 đến 500.000 đ."],
      ["35500", "Giá phải là bội số của 1.000 đ."],
      ["35000", "Mức giá này đã có trong danh sách."],
    ];
    for (const [priceVnd, message] of cases) {
      const res = await admin.createPriceTier({ priceVnd });
      expect(res.ok, String(priceVnd)).toBe(false);
      if (!res.ok) expect(res.fieldErrors.priceVnd).toBe(message);
    }
    const badSort = await admin.createPriceTier({ priceVnd: "70000", sortOrder: "-1" });
    expect(badSort.ok).toBe(false);
    if (!badSort.ok) expect(badSort.fieldErrors.sortOrder).toBe("Thứ tự phải là số nguyên từ 0 đến 999.");
    expect(shared.filter((t) => !t.deletedAt)).toHaveLength(5);
  });

  it("sửa: chỉ đổi thứ tự (chép sang tick đang dùng); giá của mức không đổi được", async () => {
    const id40 = idOf(40000);
    await lib.saveShopPriceTiers("shop_A", [idOf(35000), id40]);
    await lib.saveShopPriceTiers("shop_B", [id40]);
    const before = JSON.stringify({ shared, ticks });

    // Gửi giá khác giá hiện tại (kể cả giá sai, giá trùng mức khác): bị từ chối, không ghi gì.
    for (const priceVnd of ["42000", "35000", "abc", "", 41000]) {
      const res = await admin.updatePriceTier(id40, { priceVnd, sortOrder: "9" });
      expect(res.ok, String(priceVnd)).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("khong-doi-gia");
        expect(res.fieldErrors.priceVnd).toBe(
          "Không sửa được giá của mức. Muốn đổi giá, hãy thêm mức mới rồi ẩn mức cũ.",
        );
      }
    }
    expect(JSON.stringify({ shared, ticks })).toBe(before);

    // Không gửi giá, hoặc gửi đúng giá hiện tại: đổi thứ tự được, giá giữ nguyên.
    const res = await admin.updatePriceTier(id40, { sortOrder: "9" });
    expect(res.ok).toBe(true);
    if (res.ok) expect([res.tier.priceVnd, res.tier.sortOrder]).toEqual([40000, 9]);
    const same = await admin.updatePriceTier(id40, { priceVnd: "40.000", sortOrder: "8" });
    expect(same.ok).toBe(true);
    expect(active("shop_A")).toEqual([35000, 40000]);
    expect(active("shop_B")).toEqual([40000]);
    expect(ticks.filter((t) => t.priceTierId === id40).every((t) => t.sortOrder === 8)).toBe(true);
    expect(shared.find((t) => t.id === id40)!.priceVnd).toBe(40000);

    const badSort = await admin.updatePriceTier(id40, { sortOrder: "1000" });
    expect(badSort.ok).toBe(false);
    if (!badSort.ok) expect(badSort.code).toBe("thu-tu-khong-hop-le");
  });

  it("thêm lại giá đang ở mức đã ẩn: hiện lại chính mức đó (cùng id), quán không tự tick lại", async () => {
    const id45 = idOf(45000);
    await lib.saveShopPriceTiers("shop_A", [idOf(35000), id45]);
    await admin.hidePriceTier(id45);
    const count = shared.length;

    const again = await admin.createPriceTier({ priceVnd: "45.000", sortOrder: "7" });
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.revived).toBe(true);
      expect(again.tier.id).toBe(id45);
      expect(again.tier.sortOrder).toBe(7);
    }
    expect(shared).toHaveLength(count);
    expect(shared.find((t) => t.id === id45)!.deletedAt).toBeNull();
    // Tick cũ của quán vẫn đã xóa; quán phải tự tick lại.
    expect(active("shop_A")).toEqual([35000]);
    expect(
      (await lib.listShopPriceTierChoices("shop_A")).find((c) => c.priceTierId === id45)?.checked,
    ).toBe(false);
    // Tick lại thì trỏ đúng mức cũ.
    await lib.saveShopPriceTiers("shop_A", [idOf(35000), id45]);
    expect(active("shop_A")).toEqual([35000, 45000]);

    // Đang hiện rồi thì vẫn báo trùng.
    const dup = await admin.createPriceTier({ priceVnd: "45000" });
    expect(dup.ok).toBe(false);
  });

  it("nhiều mức đã ẩn cùng giá: hiện lại mức ẩn gần nhất", async () => {
    const now = Date.now();
    const older = addShared(70000);
    older.deletedAt = new Date(now - 60_000);
    const newer = addShared(70000);
    newer.deletedAt = new Date(now - 1_000);
    const res = await admin.createPriceTier({ priceVnd: "70000" });
    expect(res.ok && res.tier.id).toBe(newer.id);
    expect(shared.find((t) => t.id === older.id)!.deletedAt).not.toBeNull();
  });

  it("ẩn: mọi quán mất tick, quán/khách không còn mức đó; sửa mức đã ẩn bị từ chối", async () => {
    const id45 = idOf(45000);
    await lib.saveShopPriceTiers("shop_A", [idOf(35000), id45]);
    await lib.saveShopPriceTiers("shop_B", [id45]);
    const usage = await admin.listPriceTiersWithUsage();
    expect(usage.find((t) => t.id === id45)?.shopCount).toBe(2);

    const res = await admin.hidePriceTier(id45);
    expect(res).toEqual({ ok: true, shopCount: 2 });
    expect((await lib.listShopPriceTiers("shop_A")).map((t) => t.priceVnd)).toEqual([35000]);
    expect(await lib.listShopPriceTiers("shop_B")).toEqual([]);
    expect((await lib.listShopPriceTierChoices("shop_A")).map((c) => c.priceVnd)).toEqual([
      35000, 40000, 50000,
    ]);
    expect((await admin.listActivePriceTiers()).map((t) => t.priceVnd)).toEqual([35000, 40000, 50000]);
    expect(shared.find((t) => t.id === id45)!.deletedAt).not.toBeNull();

    expect((await admin.hidePriceTier(id45)).ok).toBe(false);
    const hiddenEdit = await admin.updatePriceTier(id45, { sortOrder: "1" });
    expect(hiddenEdit.ok).toBe(false);
    if (!hiddenEdit.ok) expect(hiddenEdit.code).toBe("khong-tim-thay");
  });
});

describe("action quản trị mức giá gọi requireAdmin", () => {
  const initial = {
    version: 0,
    error: null,
    success: null,
    fieldErrors: {},
    values: { priceVnd: "", sortOrder: "" },
  };

  it("thêm/sửa/ẩn đều gọi requireAdmin rồi mới ghi", async () => {
    const created = await adminActions.createPriceTierAction(
      initial,
      formWith([["priceVnd", "60000"]]),
    );
    expect(created.success).toBe("Đã thêm mức giá.");
    expect(guards.requireAdmin).toHaveBeenCalledTimes(1);

    const updated = await adminActions.updatePriceTierAction(
      initial,
      formWith([
        ["tierId", idOf(60000)],
        ["sortOrder", "2"],
      ]),
    );
    expect(updated.success).toBe("Đã lưu thứ tự.");
    expect(updated.values).toEqual({ priceVnd: "60000", sortOrder: "2" });
    expect(guards.requireAdmin).toHaveBeenCalledTimes(2);

    const hidden = await adminActions.hidePriceTierAction(
      { error: null },
      formWith([["tierId", idOf(60000)]]),
    );
    expect(hidden).toEqual({ error: null });
    expect(guards.requireAdmin).toHaveBeenCalledTimes(3);
    expect(shared.some((t) => t.priceVnd === 60000 && !t.deletedAt)).toBe(false);

    // Thêm lại 60.000: hiện lại mức cũ.
    const revived = await adminActions.createPriceTierAction(
      initial,
      formWith([["priceVnd", "60000"]]),
    );
    expect(revived.success).toBe("Đã hiện lại mức giá đã ẩn.");
    expect(shared.filter((t) => t.priceVnd === 60000)).toHaveLength(1);
  });

  it("không phải quản trị viên: chuyển về đăng nhập, không ghi gì", async () => {
    adminSignedIn = false;
    const before = JSON.stringify(shared);
    await expect(
      adminActions.createPriceTierAction(initial, formWith([["priceVnd", "60000"]])),
    ).rejects.toThrow(/^REDIRECT:/);
    await expect(
      adminActions.updatePriceTierAction(
        initial,
        formWith([
          ["tierId", idOf(35000)],
          ["priceVnd", "36000"],
        ]),
      ),
    ).rejects.toThrow(/^REDIRECT:/);
    await expect(
      adminActions.hidePriceTierAction({ error: null }, formWith([["tierId", idOf(35000)]])),
    ).rejects.toThrow(/^REDIRECT:/);
    expect(guards.requireAdmin).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(shared)).toBe(before);
  });

  it("action sửa nhận priceVnd khác giá hiện tại (gọi thẳng server action): từ chối, giá không đổi", async () => {
    const id35 = idOf(35000);
    await lib.saveShopPriceTiers("shop_A", [id35]);
    const state = await adminActions.updatePriceTierAction(
      initial,
      formWith([
        ["tierId", id35],
        ["priceVnd", "36000"],
        ["sortOrder", "3"],
      ]),
    );
    expect(state.error).toBe(
      "Không sửa được giá của mức. Muốn đổi giá, hãy thêm mức mới rồi ẩn mức cũ.",
    );
    expect(guards.requireAdmin).toHaveBeenCalledTimes(1);
    expect(shared.find((t) => t.id === id35)).toMatchObject({ priceVnd: 35000, sortOrder: 0 });
    expect(active("shop_A")).toEqual([35000]);
  });

  it("lỗi kiểm tra trả về tiếng Việt, giữ giá trị đã nhập", async () => {
    const state = await adminActions.createPriceTierAction(
      initial,
      formWith([
        ["priceVnd", "35500"],
        ["sortOrder", "1"],
      ]),
    );
    expect(state.error).toBe("Giá phải là bội số của 1.000 đ.");
    expect(state.values).toEqual({ priceVnd: "35500", sortOrder: "1" });
  });
});
