import type { ShopPriceTier } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

/* ---------- Fake DB: bảng ShopPriceTier, chỉ mục duy nhất một phần, rollback transaction ---------- */

type Where = Record<string, unknown>;

let rows: ShopPriceTier[] = [];
let seq = 0;
let failNextCreate = false;

function matches(row: object, where: Where = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    const value = (row as Record<string, unknown>)[key];
    if (cond && typeof cond === "object" && "in" in cond) {
      return (cond as { in: unknown[] }).in.includes(value);
    }
    return value === cond;
  });
}

function sortRows(list: ShopPriceTier[]) {
  return [...list].sort((a, b) => a.sortOrder - b.sortOrder || a.priceVnd - b.priceVnd);
}

/** Mô phỏng chỉ mục (shopId, priceVnd) WHERE deletedAt IS NULL. */
function assertUniqueActive() {
  const keys = new Set<string>();
  for (const r of rows) {
    if (r.deletedAt) continue;
    const key = `${r.shopId}:${r.priceVnd}`;
    if (keys.has(key)) throw new Error(`unique violation ${key}`);
    keys.add(key);
  }
}

const tierTable = {
    findMany: vi.fn(async ({ where }: { where: Where }) =>
      sortRows(rows.filter((r) => matches(r, where))).map((r) => ({ ...r })),
    ),
    updateMany: vi.fn(
      async ({ where, data }: { where: Where; data: Partial<ShopPriceTier> }) => {
        let count = 0;
        rows = rows.map((r) => {
          if (!matches(r, where)) return r;
          count++;
          return { ...r, ...data, updatedAt: new Date() };
        });
        assertUniqueActive();
        return { count };
      },
    ),
    createMany: vi.fn(
      async ({ data }: { data: { shopId: string; priceVnd: number; sortOrder: number }[] }) => {
        if (failNextCreate) {
          failNextCreate = false;
          throw new Error("db down");
        }
        const now = new Date();
        for (const d of data) {
          rows.push({
            id: `tier_${++seq}`,
            shopId: d.shopId,
            priceVnd: d.priceVnd,
            sortOrder: d.sortOrder,
            deletedAt: null,
            createdAt: now,
            updatedAt: now,
          });
        }
        assertUniqueActive();
        return { count: data.length };
      },
    ),
};

const fakeDb = {
  shopPriceTier: tierTable,
  // Mức giá chỉ dành cho quán bán suất (COMBO).
  shop: { findUnique: async () => ({ saleMode: "COMBO" as const }) },
  async $transaction<T>(fn: (tx: { shopPriceTier: typeof tierTable }) => Promise<T>): Promise<T> {
    const snapshot = rows.map((r) => ({ ...r }));
    try {
      return await fn({ shopPriceTier: tierTable });
    } catch (err) {
      rows = snapshot;
      throw err;
    }
  },
};

let sessionShopId: string | null = "shop_A";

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
  };
});

const lib = await import("@/lib/quan/price-tiers");
const actions = await import("@/app/quan/mon/gia/actions");

function active(shopId: string) {
  return sortRows(rows.filter((r) => r.shopId === shopId && !r.deletedAt)).map((r) => r.priceVnd);
}

function formWith(prices: string[]): FormData {
  const fd = new FormData();
  for (const p of prices) fd.append("price", p);
  return fd;
}

beforeEach(() => {
  rows = [];
  seq = 0;
  failNextCreate = false;
  sessionShopId = "shop_A";
});

describe("validatePriceTierPrices", () => {
  it("nhận 1–6 mức hợp lệ, bỏ dòng trống, sắp tăng dần, chấp nhận dấu chấm", () => {
    expect(lib.validatePriceTierPrices(["45.000", "", "35000", "40000 đ"])).toEqual({
      ok: true,
      prices: [35000, 40000, 45000],
    });
    expect(lib.validatePriceTierPrices(["10000"])).toEqual({ ok: true, prices: [10000] });
    expect(lib.validatePriceTierPrices(["500000"])).toEqual({ ok: true, prices: [500000] });
  });

  it("từ chối 0 mức", () => {
    for (const raw of [[], ["", "  "], undefined, "35000"]) {
      const res = lib.validatePriceTierPrices(raw);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("khong-co-muc");
        expect(res.message).toBe("Vui lòng nhập ít nhất 1 mức giá.");
      }
    }
  });

  it("từ chối hơn 6 mức", () => {
    const res = lib.validatePriceTierPrices(["10000", "20000", "30000", "40000", "50000", "60000", "70000"]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("qua-nhieu-muc");
      expect(res.message).toBe("Mỗi quán tối đa 6 mức giá.");
    }
    expect(lib.validatePriceTierPrices(["10000", "20000", "30000", "40000", "50000", "60000"]).ok).toBe(true);
  });

  it("từ chối giá <10.000 hoặc >500.000", () => {
    for (const p of ["9000", "0", "501000", "1000000"]) {
      const res = lib.validatePriceTierPrices(["35000", p]);
      expect(res.ok, p).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("ngoai-khoang-gia");
        expect(res.rowErrors).toEqual({ 1: "Giá phải từ 10.000 đến 500.000 đ." });
      }
    }
  });

  it("từ chối giá không chia hết cho 1.000", () => {
    const res = lib.validatePriceTierPrices(["35500"]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("khong-chia-het");
      expect(res.rowErrors).toEqual({ 0: "Giá phải là bội số của 1.000 đ." });
    }
  });

  it("từ chối mức trùng (kể cả viết khác kiểu)", () => {
    const res = lib.validatePriceTierPrices(["35000", "40000", "35.000"]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("trung-muc");
      expect(res.message).toBe("Có mức giá bị trùng.");
      expect(res.rowErrors).toEqual({ 2: "Có mức giá bị trùng." });
    }
  });

  it("từ chối giá không phải số", () => {
    for (const p of ["abc", "-35000", "35000.5k", null]) {
      const res = lib.validatePriceTierPrices([p]);
      expect(res.ok, String(p)).toBe(false);
      if (!res.ok) expect(res.code).toBe("gia-khong-hop-le");
    }
  });
});

describe("saveShopPriceTiers / listShopPriceTiers", () => {
  it("tạo, sửa (đổi giá) và xóa mềm mức giá; mức giữ lại giữ nguyên id", async () => {
    const created = await lib.saveShopPriceTiers("shop_A", ["35000", "40000", "45000", "50000"]);
    expect(created.ok).toBe(true);
    expect(active("shop_A")).toEqual([35000, 40000, 45000, 50000]);
    const id35 = rows.find((r) => r.priceVnd === 35000)!.id;

    // Sửa 40.000 → 42.000, xóa 50.000.
    const edited = await lib.saveShopPriceTiers("shop_A", ["35000", "42000", "45000"]);
    expect(edited.ok).toBe(true);
    if (edited.ok) expect(edited.tiers.map((t) => t.priceVnd)).toEqual([35000, 42000, 45000]);
    expect(active("shop_A")).toEqual([35000, 42000, 45000]);
    expect(rows.find((r) => r.priceVnd === 35000 && !r.deletedAt)!.id).toBe(id35);

    // Xóa mềm: bản ghi cũ vẫn còn, có deletedAt.
    const deleted = rows.filter((r) => r.deletedAt).map((r) => r.priceVnd).sort();
    expect(deleted).toEqual([40000, 50000]);
    expect(rows).toHaveLength(5);

    const listed = await lib.listShopPriceTiers("shop_A");
    expect(listed.map((t) => [t.priceVnd, t.sortOrder])).toEqual([
      [35000, 0],
      [42000, 1],
      [45000, 2],
    ]);
  });

  it("thêm lại mức đã xóa mềm tạo bản ghi mới, không đụng chỉ mục duy nhất", async () => {
    await lib.saveShopPriceTiers("shop_A", ["35000", "40000"]);
    await lib.saveShopPriceTiers("shop_A", ["35000"]);
    const res = await lib.saveShopPriceTiers("shop_A", ["40000", "35000"]);
    expect(res.ok).toBe(true);
    expect(active("shop_A")).toEqual([35000, 40000]);
  });

  it("không ghi gì khi dữ liệu không hợp lệ", async () => {
    await lib.saveShopPriceTiers("shop_A", ["35000"]);
    const before = JSON.stringify(rows);
    for (const raw of [[], ["9000"], ["35500"], ["35000", "35000"], Array(7).fill(0).map((_, i) => String((i + 1) * 10000))]) {
      const res = await lib.saveShopPriceTiers("shop_A", raw);
      expect(res.ok).toBe(false);
    }
    expect(JSON.stringify(rows)).toBe(before);
  });

  it("lỗi giữa transaction thì rollback toàn bộ", async () => {
    await lib.saveShopPriceTiers("shop_A", ["35000", "40000"]);
    failNextCreate = true;
    await expect(lib.saveShopPriceTiers("shop_A", ["35000", "50000"])).rejects.toThrow("db down");
    expect(active("shop_A")).toEqual([35000, 40000]);
    expect(rows.every((r) => !r.deletedAt)).toBe(true);
  });

  it("mỗi quán một danh sách riêng", async () => {
    await lib.saveShopPriceTiers("shop_A", ["35000"]);
    await lib.saveShopPriceTiers("shop_B", ["35000", "60000"]);
    await lib.saveShopPriceTiers("shop_A", ["40000"]);
    expect(active("shop_A")).toEqual([40000]);
    expect(active("shop_B")).toEqual([35000, 60000]);
    expect((await lib.listShopPriceTiers("shop_B")).map((t) => t.priceVnd)).toEqual([35000, 60000]);
  });

  it("shopId rỗng: không tìm thấy, danh sách rỗng", async () => {
    const res = await lib.saveShopPriceTiers("  ", ["35000"]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("khong-tim-thay");
    expect(await lib.listShopPriceTiers("")).toEqual([]);
  });
});

describe("savePriceTiersAction", () => {
  const initial = { version: 0, error: null, success: null, rowErrors: {}, values: [] };

  it("lưu theo quán trong phiên và trả danh sách đã sắp", async () => {
    const state = await actions.savePriceTiersAction(initial, formWith(["50000", "35000"]));
    expect(state).toEqual({
      version: 1,
      error: null,
      success: "Đã lưu mức giá.",
      rowErrors: {},
      values: ["35000", "50000"],
    });
    expect(active("shop_A")).toEqual([35000, 50000]);
  });

  it("trả lỗi tiếng Việt theo dòng, giữ giá trị đã nhập", async () => {
    const state = await actions.savePriceTiersAction(initial, formWith(["35000", "35500"]));
    expect(state.version).toBe(1);
    expect(state.error).toBe("Giá phải là bội số của 1.000 đ.");
    expect(state.rowErrors).toEqual({ 1: "Giá phải là bội số của 1.000 đ." });
    expect(state.values).toEqual(["35000", "35500"]);
    expect(rows).toHaveLength(0);
  });

  it("chưa đăng nhập thì chuyển về trang đăng nhập", async () => {
    sessionShopId = null;
    await expect(actions.savePriceTiersAction(initial, formWith(["35000"]))).rejects.toThrow(
      /^REDIRECT:/,
    );
    expect(rows).toHaveLength(0);
  });
});
