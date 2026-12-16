import { Prisma, type SaleMode, type Shop } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createShop,
  DEFAULT_SHOP_THEME,
  getShopById,
  getShopTheme,
  listShops,
  setShopLocked,
  SHOP_THEMES,
  slugifyShopName,
  updateShop,
  validateShopInput,
  type ShopDb,
} from "@/lib/admin/shops";
import {
  getShopCategoryNames,
  listCategoryNames,
  type CategoryDb,
} from "@/lib/admin/categories";

type NestedCategories = {
  deleteMany?: Record<string, never>;
  create?: { category: { connect: { id: string } } }[];
};

/** Fake DishCategory + ShopDishCategory tables (unique nameKey, composite key). */
function createFakeCategoryDb() {
  let seq = 0;
  const categories: { id: string; name: string; nameKey: string }[] = [];
  const links: { shopId: string; categoryId: string }[] = [];

  const db: CategoryDb = {
    dishCategory: {
      async createMany({
        data,
        skipDuplicates,
      }: {
        data: { name: string; nameKey: string }[];
        skipDuplicates?: boolean;
      }) {
        let count = 0;
        for (const row of data) {
          if (categories.some((c) => c.nameKey === row.nameKey)) {
            if (skipDuplicates) continue;
            throw new Error(`unique violation ${row.nameKey}`);
          }
          categories.push({ id: `cat_${++seq}`, ...row });
          count++;
        }
        return { count };
      },
      async findMany({ where }: { where?: { nameKey?: { in: string[] } } } = {}) {
        const keys = where?.nameKey?.in;
        return categories
          .filter((c) => !keys || keys.includes(c.nameKey))
          .map((c) => ({ ...c }));
      },
    } as unknown as CategoryDb["dishCategory"],
    shopDishCategory: {
      async findMany({ where }: { where: { shopId: { in: string[] } } }) {
        return links
          .filter((l) => where.shopId.in.includes(l.shopId))
          .map((l) => ({
            shopId: l.shopId,
            category: { name: categories.find((c) => c.id === l.categoryId)!.name },
          }));
      },
    } as unknown as CategoryDb["shopDishCategory"],
  };

  function applyNested(shopId: string, nested: NestedCategories | undefined) {
    if (!nested) return;
    if (nested.deleteMany) {
      for (let i = links.length - 1; i >= 0; i--) {
        if (links[i].shopId === shopId) links.splice(i, 1);
      }
    }
    for (const item of nested.create ?? []) {
      const categoryId = item.category.connect.id;
      if (!categories.some((c) => c.id === categoryId)) throw new Error("no category");
      if (links.some((l) => l.shopId === shopId && l.categoryId === categoryId)) {
        throw new Error("duplicate link");
      }
      links.push({ shopId, categoryId });
    }
  }

  return { categories, links, db, applyNested };
}

function createFakeShopDb(cats = createFakeCategoryDb()) {
  let seq = 0;
  const rows: Shop[] = [];

  const db: ShopDb = {
    shop: {
      async findMany() {
        return [...rows]
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map((row) => ({ ...row }));
      },
      async findUnique({ where }: { where: { id?: string; slug?: string } }) {
        const found = rows.find(
          (row) =>
            (where.id !== undefined && row.id === where.id) ||
            (where.slug !== undefined && row.slug === where.slug),
        );
        return found ? { ...found } : null;
      },
      async create({ data: input }: { data: Record<string, unknown> }) {
        const { dishCategories, ...data } = input;
        const now = new Date(Date.now() + seq * 1000);
        const created: Shop = {
          id: `shop_${++seq}`,
          slug: String(data.slug),
          name: String(data.name),
          description: (data.description as string | null) ?? null,
          imageUrl: (data.imageUrl as string | null) ?? null,
          theme: String(data.theme ?? DEFAULT_SHOP_THEME),
          isLocked: Boolean(data.isLocked ?? false),
          saleMode: (data.saleMode as SaleMode | undefined) ?? "ITEM",
          phone: (data.phone as string | null) ?? null,
          address: (data.address as string | null) ?? null,
          createdAt: now,
          updatedAt: now,
        };
        rows.push(created);
        cats.applyNested(created.id, dishCategories as NestedCategories | undefined);
        return { ...created };
      },
      async update({
        where,
        data: input,
      }: {
        where: { id?: string };
        data: Record<string, unknown>;
      }) {
        const { dishCategories, ...data } = input;
        const idx = rows.findIndex((row) => row.id === where.id);
        if (idx === -1) {
          throw new Prisma.PrismaClientKnownRequestError("Not found", {
            code: "P2025",
            clientVersion: "6.19.3",
          });
        }
        rows[idx] = {
          ...rows[idx],
          ...data,
          updatedAt: new Date(),
        } as Shop;
        cats.applyNested(rows[idx].id, dishCategories as NestedCategories | undefined);
        return { ...rows[idx] };
      },
    } as unknown as ShopDb["shop"],
    $transaction: async (fn) =>
      fn({
        shop: db.shop,
        order: {
          findMany: async () => [],
          updateMany: async () => ({ count: 0 }),
        } as never,
      }),
  };

  return { rows, db, cats, deps: { db, categories: { db: cats.db } } };
}

describe("slugifyShopName", () => {
  it("converts Vietnamese names including đ/Đ to clean URL slugs", () => {
    expect(slugifyShopName("Cơm Nhà Nội Bài")).toBe("com-nha-noi-bai");
    expect(slugifyShopName("Phở Đêm Đường Sân Bay")).toBe("pho-dem-duong-san-bay");
    expect(slugifyShopName("  Bún Chả  123!!  ")).toBe("bun-cha-123");
  });

  it("caps slug length at 80 characters without trailing dashes", () => {
    const longName = "Quan An ".repeat(20);
    const slug = slugifyShopName(longName);
    expect(slug.length).toBeLessThanOrEqual(80);
    expect(slug.endsWith("-")).toBe(false);
  });
});

describe("shop themes (read-only, kept for customer pages)", () => {
  it("resolves stored themes and falls back to default", () => {
    for (const theme of SHOP_THEMES) {
      expect(getShopTheme(theme.id).id).toBe(theme.id);
    }
    expect(getShopTheme("unknown-theme").id).toBe(DEFAULT_SHOP_THEME);
    expect(getShopTheme(null).id).toBe(DEFAULT_SHOP_THEME);
  });
});

describe("validateShopInput", () => {
  it("accepts valid shop with empty imageUrl and auto-generated slug", () => {
    const res = validateShopInput({
      name: "  Cơm Nhà Nội Bài ",
      slug: "",
      description: "  Cơm văn phòng  ",
      imageUrl: "   ",
      categories: [" Cơm  văn phòng ", "Bún", "BUN", ""],
      phone: "0912 345 678",
      address: "Sóc Sơn, Hà Nội",
    });

    expect(res).toEqual({
      ok: true,
      data: {
        name: "Cơm Nhà Nội Bài",
        slug: "com-nha-noi-bai",
        description: "Cơm văn phòng",
        imageUrl: null,
        categories: ["Cơm văn phòng", "Bún"],
        phone: "0912 345 678",
        address: "Sóc Sơn, Hà Nội",
      },
    });
  });

  it("accepts https and /uploads/ image URLs", () => {
    for (const imageUrl of [
      "https://example.com/shop.jpg",
      "/uploads/shop-1.webp",
    ]) {
      const res = validateShopInput({ name: "Quán A", imageUrl });
      expect(res.ok).toBe(true);
      if (res.ok) expect(res.data.imageUrl).toBe(imageUrl);
    }
  });

  it("rejects unsafe or malformed image URLs", () => {
    for (const imageUrl of [
      "javascript:alert(1)",
      "http://x/a.png",
      "/other/a.png",
      "//evil.example/a.png",
      "khong-phai-url",
      "data:image/png;base64,abc",
    ]) {
      const res = validateShopInput({ name: "Quán A", imageUrl });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.fieldErrors.imageUrl).toBeTruthy();
    }
  });

  it("ignores a theme sent by an old form", () => {
    const res = validateShopInput({ name: "Quán A", theme: "neon" } as never);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data).not.toHaveProperty("theme");
  });

  it("rejects missing name, invalid slug, bad categories, and bad phone", () => {
    const emptyName = validateShopInput({ name: "   " });
    expect(emptyName.ok).toBe(false);
    if (!emptyName.ok) expect(emptyName.fieldErrors.name).toBeTruthy();

    const badSlug = validateShopInput({ name: "Quán A", slug: "Quan A!" });
    expect(badSlug.ok).toBe(false);
    if (!badSlug.ok) expect(badSlug.fieldErrors.slug).toBeTruthy();

    const longCategory = validateShopInput({ name: "Quán A", categories: ["x".repeat(41)] });
    expect(longCategory.ok).toBe(false);
    if (!longCategory.ok) expect(longCategory.fieldErrors.categories).toBeTruthy();

    const tooMany = validateShopInput({
      name: "Quán A",
      categories: Array.from({ length: 13 }, (_, i) => `Loại ${i}`),
    });
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.fieldErrors.categories).toBeTruthy();

    const badPhone = validateShopInput({ name: "Quán A", phone: "abc" });
    expect(badPhone.ok).toBe(false);
    if (!badPhone.ok) expect(badPhone.fieldErrors.phone).toBeTruthy();
  });

  it("accepts formatted phone numbers with 8 to 15 digits", () => {
    for (const phone of [
      "12345678",
      "0912 345 678",
      "+84 (912) 345-678",
      "024.3884.0008",
      "123456789012345",
    ]) {
      const res = validateShopInput({ name: "Quán A", phone });
      expect(res.ok, phone).toBe(true);
      if (res.ok) expect(res.data.phone).toBe(phone);
    }
  });

  it("rejects phone values with no digits or outside 8 to 15 digits", () => {
    for (const phone of [
      "--------",
      "((((((((",
      "+-().   ",
      "1234567",
      "---1234---",
      "1234567890123456",
      "091234567a",
    ]) {
      const res = validateShopInput({ name: "Quán A", phone });
      expect(res.ok, phone).toBe(false);
      if (!res.ok) expect(res.fieldErrors.phone, phone).toBeTruthy();
    }
  });
});

describe("shop saleMode", () => {
  it("defaults new shops to ITEM, saves a chosen mode, and keeps it when omitted on update", async () => {
    const fake = createFakeShopDb();
    const a = await createShop({ name: "Quán Lẻ" }, fake.deps);
    const b = await createShop({ name: "Quán Suất", saleMode: "COMBO" }, fake.deps);
    expect(a.ok && a.shop.saleMode).toBe("ITEM");
    expect(b.ok && b.shop.saleMode).toBe("COMBO");
    if (!a.ok || !b.ok) return;

    const keep = await updateShop(b.shop.id, { name: "Quán Suất 2" }, fake.deps);
    expect(keep.ok && keep.shop.saleMode).toBe("COMBO");
    const change = await updateShop(a.shop.id, { name: "Quán Lẻ", saleMode: "COMBO" }, fake.deps);
    expect(change.ok && change.shop.saleMode).toBe("COMBO");
  });

  it("rejects an unknown sale mode", () => {
    const res = validateShopInput({ name: "Quán A", saleMode: "BUFFET" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.fieldErrors.saleMode).toBeTruthy();
  });
});

describe("shop admin CRUD service", () => {
  let fake: ReturnType<typeof createFakeShopDb>;

  beforeEach(() => {
    fake = createFakeShopDb();
  });

  it("creates, lists, fetches, updates, locks, and unlocks a shop", async () => {
    const created = await createShop(
      {
        name: "Bún Bò Huế Nội Bài",
        imageUrl: "",
        categories: ["Bún bò", "Đồ uống"],
        description: "Nước dùng đậm đà",
      },
      fake.deps,
    );

    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.shop.slug).toBe("bun-bo-hue-noi-bai");
    expect(created.shop.imageUrl).toBeNull();
    expect(created.shop.theme).toBe(DEFAULT_SHOP_THEME);
    expect((await getShopCategoryNames([created.shop.id], fake.deps.categories)).get(created.shop.id)).toEqual(
      ["Bún bò", "Đồ uống"],
    );
    expect(created.shop.isLocked).toBe(false);

    const list = await listShops({ db: fake.db });
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(created.shop.id);

    const fetched = await getShopById(created.shop.id, { db: fake.db });
    expect(fetched?.name).toBe("Bún Bò Huế Nội Bài");
    expect(await getShopById("   ", { db: fake.db })).toBeNull();

    const updated = await updateShop(
      created.shop.id,
      {
        name: "Bún Bò Huế Sân Bay",
        slug: "bun-bo-hue-noi-bai",
        imageUrl: "https://example.com/bun-bo.jpg",
        categories: ["BUN BO", "Phở"],
        phone: "0988111222",
        address: "Nhà ga T1",
      },
      fake.deps,
    );
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.shop.name).toBe("Bún Bò Huế Sân Bay");
    // "BUN BO" reuses the saved "Bún bò"; "Đồ uống" is unlinked but stays in the list.
    expect((await getShopCategoryNames([created.shop.id], fake.deps.categories)).get(created.shop.id)).toEqual(
      ["Bún bò", "Phở"],
    );
    expect(fake.cats.categories.map((c) => c.name)).toEqual(["Bún bò", "Đồ uống", "Phở"]);
    expect(updated.shop.imageUrl).toBe("https://example.com/bun-bo.jpg");

    // Clearing imageUrl back to empty is allowed.
    const clearedImg = await updateShop(
      created.shop.id,
      {
        name: "Bún Bò Huế Sân Bay",
        slug: "bun-bo-hue-noi-bai",
        imageUrl: "",
      },
      fake.deps,
    );
    expect(clearedImg.ok).toBe(true);
    if (clearedImg.ok) expect(clearedImg.shop.imageUrl).toBeNull();
    expect(fake.cats.links).toEqual([]);

    const locked = await setShopLocked(created.shop.id, true, { db: fake.db });
    expect(locked.ok).toBe(true);
    if (locked.ok) expect(locked.shop.isLocked).toBe(true);

    const unlocked = await setShopLocked(created.shop.id, false, { db: fake.db });
    expect(unlocked.ok).toBe(true);
    if (unlocked.ok) expect(unlocked.shop.isLocked).toBe(false);
  });

  it("locking cancels NEW/COOKING orders only; unlocking leaves orders alone", async () => {
    const created = await createShop({ name: "Quán Khóa" }, fake.deps);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const id = created.shop.id;
    const orders = [
      { id: "o1", shopId: id, status: "NEW" },
      { id: "o2", shopId: id, status: "COOKING", prevStatus: "NEW" },
      { id: "o3", shopId: id, status: "READY" },
      { id: "o4", shopId: id, status: "SHIPPED" },
      { id: "o5", shopId: id, status: "CANCELLED" },
      { id: "o6", shopId: "other", status: "NEW" },
    ] as Record<string, unknown>[];
    const db: ShopDb = {
      ...fake.db,
      $transaction: async (fn) =>
        fn({
          shop: fake.db.shop,
          order: {
            async findMany({ where }: { where: W }) {
              return orders.filter(
                (o) => o.shopId === where.shopId && where.status.in.includes(String(o.status)),
              ) as never;
            },
            async updateMany({ where, data }: { where: W; data: object }) {
              const hit = orders.filter(
                (o) =>
                  o.shopId === where.shopId &&
                  where.status.in.includes(String(o.status)) &&
                  where.id.in.includes(String(o.id)),
              );
              hit.forEach((o) => Object.assign(o, data));
              return { count: hit.length };
            },
          } as never,
        }),
    };
    type W = { shopId: string; status: { in: string[] }; id: { in: string[] } };
    const status = () => orders.map((o) => o.status);

    const unlockedFirst = await setShopLocked(id, false, { db });
    expect(unlockedFirst.ok).toBe(true);
    expect(status()).toEqual(["NEW", "COOKING", "READY", "SHIPPED", "CANCELLED", "NEW"]);

    const locked = await setShopLocked(id, true, { db });
    expect(locked.ok).toBe(true);
    expect(status()).toEqual(["CANCELLED", "CANCELLED", "READY", "SHIPPED", "CANCELLED", "NEW"]);
    for (const o of orders.slice(0, 2)) {
      expect(o.cancelledBy).toBe("SHOP");
      expect(o.cancelReason).toBe("Quán tạm khóa");
      expect(o.prevStatus ?? null).toBeNull();
    }
    expect(orders[2].cancelReason).toBeUndefined();

    const before = status();
    const unlocked = await setShopLocked(id, false, { db });
    expect(unlocked.ok).toBe(true);
    expect(status()).toEqual(before);
  });

  it("saves a typed category once and reuses it across shops (no accent/case duplicates)", async () => {
    const a = await createShop({ name: "Quán A", categories: ["Cơm rang"] }, fake.deps);
    const b = await createShop(
      { name: "Quán B", categories: ["com rang", "CƠM RANG", "Cháo"] },
      fake.deps,
    );
    expect(a.ok && b.ok).toBe(true);
    expect(fake.cats.categories.map((c) => c.name)).toEqual(["Cơm rang", "Cháo"]);
    const byShop = await getShopCategoryNames(
      [a.ok ? a.shop.id : "", b.ok ? b.shop.id : ""],
      fake.deps.categories,
    );
    expect([...byShop.values()]).toEqual([["Cơm rang"], ["Cháo", "Cơm rang"]]);
    expect(await listCategoryNames(fake.deps.categories)).toEqual(["Cháo", "Cơm rang"]);
  });

  it("does not report a non-slug unique error as a slug clash", async () => {
    const racingDb: ShopDb = {
      shop: {
        ...fake.db.shop,
        async create() {
          throw new Prisma.PrismaClientKnownRequestError("Unique constraint", {
            code: "P2002",
            clientVersion: "6.19.3",
            meta: { target: ["nameKey"] },
          });
        },
      } as unknown as ShopDb["shop"],
    };
    await expect(createShop({ name: "Quán Đua" }, { db: racingDb })).rejects.toThrow();
  });

  it("rejects duplicate slugs on create and update", async () => {
    const first = await createShop({ name: "Quán Một", slug: "quan-mot" }, { db: fake.db });
    expect(first.ok).toBe(true);

    const dup = await createShop({ name: "Quán Một Bản Sao", slug: "quan-mot" }, { db: fake.db });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.fieldErrors.slug).toBeTruthy();

    const second = await createShop({ name: "Quán Hai", slug: "quan-hai" }, { db: fake.db });
    expect(second.ok).toBe(true);
    if (!second.ok) return;

    const conflict = await updateShop(
      second.shop.id,
      { name: "Quán Hai", slug: "quan-mot" },
      { db: fake.db },
    );
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.fieldErrors.slug).toBeTruthy();
  });

  it("handles concurrent P2002 unique constraint error cleanly", async () => {
    const racingDb: ShopDb = {
      shop: {
        ...fake.db.shop,
        async create() {
          throw new Prisma.PrismaClientKnownRequestError("Unique constraint", {
            code: "P2002",
            clientVersion: "6.19.3",
          });
        },
      } as unknown as ShopDb["shop"],
    };

    const res = await createShop({ name: "Quán Đua", slug: "quan-dua" }, { db: racingDb });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.fieldErrors.slug).toBeTruthy();
  });

  it("returns not-found error when updating or locking an unknown shop", async () => {
    const upd = await updateShop("missing-id", { name: "Quán Mới" }, { db: fake.db });
    expect(upd.ok).toBe(false);

    const lock = await setShopLocked("missing-id", true, { db: fake.db });
    expect(lock.ok).toBe(false);
  });
});
