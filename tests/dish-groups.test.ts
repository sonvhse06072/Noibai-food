import { beforeEach, describe, expect, it, vi } from "vitest";

/* ---------- Fake DB: nhóm món, món, mức giá, giới hạn ---------- */

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

interface State {
  shops: Row[];
  groups: Row[];
  dishes: Row[];
  tiers: Row[];
  ticks: Row[];
  limits: Row[];
  groupLimits: Row[];
}

let db: State;
let seq = 0;

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === "NOT") return !matches(row, cond as Where);
    if (key === "priceTier") {
      const tier = db.tiers.find((t) => t.id === row.priceTierId);
      return Boolean(tier) && matches(tier!, cond as Where);
    }
    const value = row[key];
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond) return (cond as { in: unknown[] }).in.includes(value);
      if ("not" in cond) return value !== (cond as { not: unknown }).not;
    }
    return value === cond;
  });
}

function pick(row: Row, select?: Record<string, boolean>): Row {
  if (!select) return { ...row };
  return Object.fromEntries(Object.keys(select).map((k) => [k, row[k]]));
}

function table(name: keyof State) {
  return {
    findMany: vi.fn(async (args: { where?: Where; select?: Record<string, boolean>; include?: { groups?: boolean } } = {}) =>
      db[name]
        .filter((r) => matches(r, args.where))
        .sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0))
        .map((r) =>
          args.include?.groups
            ? { ...r, groups: db.groupLimits.filter((g) => g.limitId === r.id).map((g) => ({ ...g })) }
            : pick(r, args.select),
        ),
    ),
    findFirst: vi.fn(async (args: { where?: Where; select?: Record<string, boolean> } = {}) => {
      const row = db[name].find((r) => matches(r, args.where));
      return row ? pick(row, args.select) : null;
    }),
    findUnique: vi.fn(async (args: { where: Where; select?: Record<string, boolean> }) => {
      const row = db[name].find((r) => matches(r, args.where));
      return row ? pick(row, args.select) : null;
    }),
    create: vi.fn(async ({ data }: { data: Row }) => {
      const defaults: Row = name === "dishes" ? { isHidden: false, isAvailable: true } : {};
      const row: Row = { id: `${name}_${++seq}`, createdAt: new Date(), updatedAt: new Date(), ...defaults, ...data };
      if (name === "groups" && db.groups.some((g) => g.shopId === row.shopId && g.nameKey === row.nameKey)) {
        throw new Error("unique");
      }
      db[name].push(row);
      return { ...row };
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Row }) => {
      const row = db[name].find((r) => r.id === where.id)!;
      Object.assign(row, data, { updatedAt: new Date() });
      return { ...row };
    }),
    updateMany: vi.fn(async ({ where, data }: { where: Where; data: Row }) => {
      const rows = db[name].filter((r) => matches(r, where));
      for (const r of rows) Object.assign(r, data);
      return { count: rows.length };
    }),
    delete: vi.fn(async ({ where }: { where: { id: string } }) => {
      const row = db[name].find((r) => r.id === where.id)!;
      db[name] = db[name].filter((r) => r !== row);
      // FK: món về Không tính, giới hạn của nhóm bị xóa (như ON DELETE SET NULL / CASCADE).
      if (name === "groups") {
        for (const d of db.dishes) if (d.groupId === row.id) d.groupId = null;
        db.groupLimits = db.groupLimits.filter((g) => g.groupId !== row.id);
      }
      return { ...row };
    }),
    deleteMany: vi.fn(async ({ where }: { where: Where }) => {
      const before = db[name].length;
      db[name] = db[name].filter((r) => !matches(r, where));
      return { count: before - db[name].length };
    }),
    createMany: vi.fn(async ({ data }: { data: Row[] }) => {
      for (const d of data) db[name].push({ ...d });
      return { count: data.length };
    }),
    groupBy: vi.fn(async ({ where }: { where?: Where }) => {
      const counts = new Map<unknown, number>();
      for (const r of db[name].filter((x) => matches(x, where))) {
        counts.set(r.groupId, (counts.get(r.groupId) ?? 0) + 1);
      }
      return [...counts].map(([groupId, n]) => ({ groupId, _count: { _all: n } }));
    }),
    upsert: vi.fn(
      async ({
        where,
        create,
        update,
      }: {
        where: { shopId_priceTierId: { shopId: string; priceTierId: string } };
        create: Row;
        update: Row;
      }) => {
        const key = where.shopId_priceTierId;
        const row = db[name].find((r) => r.shopId === key.shopId && r.priceTierId === key.priceTierId);
        if (row) {
          Object.assign(row, update);
          return { ...row };
        }
        const created = { id: `${name}_${++seq}`, ...create };
        db[name].push(created);
        return { ...created };
      },
    ),
  };
}

const tables = {
  shop: table("shops"),
  shopDishGroup: table("groups"),
  dish: table("dishes"),
  priceTier: table("tiers"),
  shopPriceTier: table("ticks"),
  shopTierLimit: table("limits"),
  shopTierGroupLimit: table("groupLimits"),
};
const fakeDb = {
  ...tables,
  async $transaction<T>(fn: (tx: typeof tables) => Promise<T>): Promise<T> {
    const snapshot = structuredClone(db);
    try {
      return await fn(tables);
    } catch (err) {
      db = snapshot;
      throw err;
    }
  },
};

/* ---------- Phiên đăng nhập giả ---------- */

type Session = { role: "ADMIN" } | { role: "SELLER"; shopId: string } | null;
let session: Session = { role: "ADMIN" };

vi.mock("@/lib/db", () => ({ prisma: fakeDb, db: fakeDb }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
vi.mock("@/lib/upload", () => ({
  UPLOAD_NAME_PATTERN: /^[a-f0-9]{32}\.(jpg|png|webp)$/,
  saveUploadedImage: vi.fn(),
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
    requireAdmin: vi.fn(async () => {
      if (!session) throw new AuthError(401, "no session");
      if (session.role !== "ADMIN") throw new AuthError(403, "not admin");
      return { user: { role: "ADMIN", shopId: null } };
    }),
    requireSeller: vi.fn(async () => {
      if (!session || session.role !== "SELLER") throw new AuthError(403, "not seller");
      return { user: { role: "SELLER", shopId: session.shopId } };
    }),
  };
});

const lib = await import("@/lib/admin/dish-groups");
const dishes = await import("@/lib/quan/dishes");
const adminActions = await import("@/app/admin/quan/[id]/sua/dish-group-actions");
const dishActions = await import("@/app/quan/mon/actions");
const guards = await import("@/lib/auth/guards");

function form(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.append(k, v);
  return fd;
}

const groupState = { version: 0, error: null, success: null, fieldErrors: {}, name: "" };
const limitState = { version: 0, error: null, success: null, fieldErrors: {}, maxTotal: "", groupMax: {} };

function group(shopId: string, name: string): string {
  const id = `g_${++seq}`;
  db.groups.push({ id, shopId, name, nameKey: name.toLowerCase(), sortOrder: db.groups.length });
  return id;
}

function dish(shopId: string, groupId: string | null = null): string {
  const id = `d_${++seq}`;
  db.dishes.push({ id, shopId, name: `Món ${id}`, groupId, isHidden: false, unitPriceVnd: null });
  return id;
}

beforeEach(() => {
  seq = 0;
  session = { role: "ADMIN" };
  db = {
    shops: [
      { id: "shop_A", saleMode: "COMBO" },
      { id: "shop_B", saleMode: "COMBO" },
      { id: "shop_I", saleMode: "ITEM" },
    ],
    groups: [],
    dishes: [],
    tiers: [
      { id: "pt_35", priceVnd: 35000, sortOrder: 0, deletedAt: null },
      { id: "pt_40", priceVnd: 40000, sortOrder: 1, deletedAt: null },
    ],
    ticks: [{ id: "t1", shopId: "shop_A", priceTierId: "pt_35", priceVnd: 35000, sortOrder: 0, deletedAt: null }],
    limits: [],
    groupLimits: [],
  };
  vi.mocked(guards.requireAdmin).mockClear();
});

/* ---------- Lib ---------- */

describe("nhóm món (lib quản trị)", () => {
  it("tạo nhóm: tên bắt buộc, không trùng (không phân biệt hoa/dấu) trong cùng quán", async () => {
    const ok = await lib.createDishGroup("shop_A", { name: "  Mặn  " });
    expect(ok.ok && ok.group.name).toBe("Mặn");
    const dup = await lib.createDishGroup("shop_A", { name: "MAN" });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.code).toBe("trung-ten");
    const other = await lib.createDishGroup("shop_B", { name: "Mặn" });
    expect(other.ok).toBe(true);
    const empty = await lib.createDishGroup("shop_A", { name: "   " });
    expect(!empty.ok && empty.code).toBe("ten-trong");
  });

  it("chỉ quán COMBO có nhóm món", async () => {
    const r = await lib.createDishGroup("shop_I", { name: "Mặn" });
    expect(!r.ok && r.code).toBe("chi-quan-suat");
    expect(db.groups).toHaveLength(0);
  });

  it("sửa tên nhóm của quán khác: không tìm thấy", async () => {
    const g = group("shop_B", "Rau");
    const r = await lib.renameDishGroup("shop_A", g, { name: "Rau xanh" });
    expect(!r.ok && r.code).toBe("khong-tim-thay-nhom");
    expect(db.groups[0].name).toBe("Rau");
  });

  it("xóa nhóm: món của nhóm về Không tính, giới hạn của nhóm bị xóa, nhóm khác giữ nguyên", async () => {
    const man = group("shop_A", "Mặn");
    const rau = group("shop_A", "Rau");
    const d1 = dish("shop_A", man);
    const d2 = dish("shop_A", man);
    const d3 = dish("shop_A", rau);
    await lib.saveShopTierLimit("shop_A", "pt_35", { maxTotal: "3", groupMax: { [man]: "2", [rau]: "1" } });

    const r = await lib.deleteDishGroup("shop_A", man);
    expect(r).toEqual({ ok: true, movedDishes: 2 });
    expect(db.dishes.find((d) => d.id === d1)!.groupId).toBeNull();
    expect(db.dishes.find((d) => d.id === d2)!.groupId).toBeNull();
    expect(db.dishes.find((d) => d.id === d3)!.groupId).toBe(rau);
    expect(db.groups.map((g) => g.id)).toEqual([rau]);
    expect(db.groupLimits).toEqual([expect.objectContaining({ groupId: rau, maxCount: 1 })]);
  });

  it("xóa nhóm của quán khác: không tìm thấy, không đụng món", async () => {
    const g = group("shop_B", "Mặn");
    const d = dish("shop_B", g);
    const r = await lib.deleteDishGroup("shop_A", g);
    expect(!r.ok && r.code).toBe("khong-tim-thay-nhom");
    expect(db.dishes.find((x) => x.id === d)!.groupId).toBe(g);
  });
});

describe("giới hạn theo mức giá (lib quản trị)", () => {
  it("lưu 35k = mặn ≤2, rau ≤1, tổng trống; đọc lại theo mức quán đang tick", async () => {
    const man = group("shop_A", "Mặn");
    const rau = group("shop_A", "Rau");
    const r = await lib.saveShopTierLimit("shop_A", "pt_35", {
      maxTotal: "",
      groupMax: { [man]: "2", [rau]: "1" },
    });
    expect(r.ok).toBe(true);
    expect(await lib.listShopTierLimits("shop_A")).toEqual([
      { priceTierId: "pt_35", priceVnd: 35000, maxTotal: null, groupMax: { [man]: 2, [rau]: 1 } },
    ]);
  });

  it("giới hạn giữ khi quán bỏ tick rồi tick lại", async () => {
    const man = group("shop_A", "Mặn");
    await lib.saveShopTierLimit("shop_A", "pt_35", { maxTotal: "4", groupMax: { [man]: "2" } });
    db.ticks[0].deletedAt = new Date();
    expect(await lib.listShopTierLimits("shop_A")).toEqual([]);
    db.ticks.push({ id: "t2", shopId: "shop_A", priceTierId: "pt_35", priceVnd: 35000, sortOrder: 0, deletedAt: null });
    expect(await lib.listShopTierLimits("shop_A")).toEqual([
      { priceTierId: "pt_35", priceVnd: 35000, maxTotal: 4, groupMax: { [man]: 2 } },
    ]);
  });

  it("lưu lại thay thế giới hạn cũ; để trống = không giới hạn nhóm đó", async () => {
    const man = group("shop_A", "Mặn");
    const rau = group("shop_A", "Rau");
    await lib.saveShopTierLimit("shop_A", "pt_35", { maxTotal: "3", groupMax: { [man]: "2", [rau]: "1" } });
    await lib.saveShopTierLimit("shop_A", "pt_35", { maxTotal: "", groupMax: { [man]: "", [rau]: "2" } });
    expect(db.limits).toHaveLength(1);
    expect((await lib.listShopTierLimits("shop_A"))[0]).toMatchObject({ maxTotal: null, groupMax: { [rau]: 2 } });
  });

  it("từ chối số không hợp lệ, nhóm của quán khác, mức đã ẩn, quán ITEM", async () => {
    const man = group("shop_A", "Mặn");
    const other = group("shop_B", "Rau");
    for (const bad of ["0", "21", "-1", "1.5", "abc"]) {
      const r = await lib.saveShopTierLimit("shop_A", "pt_35", { maxTotal: "", groupMax: { [man]: bad } });
      expect(!r.ok && r.fieldErrors[`group:${man}`], bad).toBeTruthy();
    }
    const total = await lib.saveShopTierLimit("shop_A", "pt_35", { maxTotal: "99", groupMax: {} });
    expect(!total.ok && total.fieldErrors.maxTotal).toBeTruthy();
    const foreign = await lib.saveShopTierLimit("shop_A", "pt_35", { maxTotal: "", groupMax: { [other]: "1" } });
    expect(!foreign.ok && foreign.code).toBe("khong-tim-thay-nhom");
    db.tiers[1].deletedAt = new Date();
    const hidden = await lib.saveShopTierLimit("shop_A", "pt_40", { maxTotal: "2", groupMax: {} });
    expect(!hidden.ok && hidden.code).toBe("khong-tim-thay-muc");
    const item = await lib.saveShopTierLimit("shop_I", "pt_35", { maxTotal: "2", groupMax: {} });
    expect(!item.ok && item.code).toBe("chi-quan-suat");
    expect(db.limits).toHaveLength(0);
    expect(db.groupLimits).toHaveLength(0);
  });
});

/* ---------- Server actions quản trị: requireAdmin ---------- */

describe("action nhóm/giới hạn gọi requireAdmin", () => {
  it("quản trị viên: thêm, sửa, lưu giới hạn, xóa nhóm đều qua requireAdmin", async () => {
    const created = await adminActions.createDishGroupAction(groupState, form({ shopId: "shop_A", name: "Mặn" }));
    expect(created.success).toBe('Đã thêm nhóm "Mặn".');
    expect(guards.requireAdmin).toHaveBeenCalledTimes(1);
    const id = db.groups[0].id as string;

    const renamed = await adminActions.renameDishGroupAction(
      groupState,
      form({ shopId: "shop_A", groupId: id, name: "Món mặn" }),
    );
    expect(renamed.success).toBe("Đã lưu tên nhóm.");
    expect(guards.requireAdmin).toHaveBeenCalledTimes(2);

    const limit = await adminActions.saveTierLimitAction(
      limitState,
      form({ shopId: "shop_A", priceTierId: "pt_35", maxTotal: "", [`group:${id}`]: "2" }),
    );
    expect(limit.success).toBe("Đã lưu giới hạn.");
    expect(limit.groupMax).toEqual({ [id]: "2" });
    expect(guards.requireAdmin).toHaveBeenCalledTimes(3);

    const d = dish("shop_A", id);
    const deleted = await adminActions.deleteDishGroupAction({ error: null }, form({ shopId: "shop_A", groupId: id }));
    expect(deleted).toEqual({ error: null });
    expect(guards.requireAdmin).toHaveBeenCalledTimes(4);
    expect(db.dishes.find((x) => x.id === d)!.groupId).toBeNull();
  });

  it("tài khoản quán bị từ chối (chuyển về đăng nhập), không ghi gì", async () => {
    const id = group("shop_A", "Mặn");
    const d = dish("shop_A", id);
    session = { role: "SELLER", shopId: "shop_A" };
    const before = JSON.stringify(db);
    await expect(
      adminActions.createDishGroupAction(groupState, form({ shopId: "shop_A", name: "Rau" })),
    ).rejects.toThrow("REDIRECT:/dang-nhap");
    await expect(
      adminActions.renameDishGroupAction(groupState, form({ shopId: "shop_A", groupId: id, name: "X" })),
    ).rejects.toThrow("REDIRECT:/dang-nhap");
    await expect(
      adminActions.saveTierLimitAction(
        limitState,
        form({ shopId: "shop_A", priceTierId: "pt_35", [`group:${id}`]: "5" }),
      ),
    ).rejects.toThrow("REDIRECT:/dang-nhap");
    await expect(
      adminActions.deleteDishGroupAction({ error: null }, form({ shopId: "shop_A", groupId: id })),
    ).rejects.toThrow("REDIRECT:/dang-nhap");
    expect(guards.requireAdmin).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(db)).toBe(before);
    expect(db.dishes.find((x) => x.id === d)!.groupId).toBe(id);
  });

  it("chưa đăng nhập cũng bị từ chối", async () => {
    session = null;
    await expect(
      adminActions.createDishGroupAction(groupState, form({ shopId: "shop_A", name: "Rau" })),
    ).rejects.toThrow("REDIRECT:/dang-nhap");
    expect(db.groups).toHaveLength(0);
  });
});

/* ---------- Quán gắn nhóm cho món ---------- */

describe("quán gắn nhóm cho món", () => {
  const dishState = { error: null, fieldErrors: {}, values: { name: "", description: "", unitPrice: "" } };

  it("tạo/sửa món với nhóm của quán; chọn Không tính đưa về null; không gửi ô nhóm = giữ nguyên", async () => {
    const man = group("shop_A", "Mặn");
    const rau = group("shop_A", "Rau");
    const created = await dishes.createDish("shop_A", { name: "Thịt kho", groupId: man });
    expect(created.ok && created.dish.groupId).toBe(man);
    const id = created.ok ? created.dish.id : "";

    const moved = await dishes.updateDish("shop_A", id, { name: "Thịt kho", groupId: rau });
    expect(moved.ok && moved.dish.groupId).toBe(rau);
    const kept = await dishes.updateDish("shop_A", id, { name: "Thịt kho tộ" });
    expect(kept.ok && kept.dish.groupId).toBe(rau);
    const none = await dishes.updateDish("shop_A", id, { name: "Thịt kho", groupId: "" });
    expect(none.ok && none.dish.groupId).toBeNull();
  });

  it("nhóm của quán khác bị từ chối", async () => {
    const other = group("shop_B", "Mặn");
    const r = await dishes.createDish("shop_A", { name: "Cá", groupId: other });
    expect(!r.ok && r.code).toBe("nhom-khong-hop-le");
    expect(db.dishes).toHaveLength(0);
  });

  it("quán ITEM: bỏ qua nhóm", async () => {
    const r = await dishes.createDish("shop_I", { name: "Phở", unitPrice: "40000", groupId: "g_x" });
    expect(r.ok && r.dish.groupId).toBeUndefined();
  });

  it("action của quán: shopId lấy từ phiên, nhóm quán khác báo lỗi ở ô nhóm", async () => {
    const man = group("shop_A", "Mặn");
    const other = group("shop_B", "Rau");
    session = { role: "SELLER", shopId: "shop_A" };
    await expect(
      dishActions.createDishAction(dishState, form({ name: "Sườn", groupId: man })),
    ).rejects.toThrow("REDIRECT:/quan/mon");
    expect(db.dishes[0]).toMatchObject({ shopId: "shop_A", groupId: man });

    const bad = await dishActions.createDishAction(dishState, form({ name: "Cá", groupId: other }));
    expect(bad.fieldErrors.group).toBe(dishes.DISH_ERROR_MESSAGES["nhom-khong-hop-le"]);
    expect(bad.values.groupId).toBe(other);
    expect(db.dishes).toHaveLength(1);
  });

  it("quán chỉ đọc được tên nhóm (không có giới hạn)", async () => {
    const man = group("shop_A", "Mặn");
    await lib.saveShopTierLimit("shop_A", "pt_35", { maxTotal: "3", groupMax: { [man]: "2" } });
    expect(await dishes.listDishGroupOptions("shop_A")).toEqual([{ id: man, name: "Mặn" }]);
    expect(await dishes.listDishGroupOptions("shop_B")).toEqual([]);
  });
});
