import { Prisma, type Shop } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createShop,
  DEFAULT_SHOP_THEME,
  getShopById,
  getShopTheme,
  isValidShopTheme,
  listShops,
  setShopLocked,
  SHOP_THEMES,
  slugifyShopName,
  updateShop,
  validateShopInput,
  type ShopDb,
} from "@/lib/admin/shops";

function createFakeShopDb() {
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
      async create({ data }: { data: Record<string, unknown> }) {
        const now = new Date(Date.now() + seq * 1000);
        const created: Shop = {
          id: `shop_${++seq}`,
          slug: String(data.slug),
          name: String(data.name),
          description: (data.description as string | null) ?? null,
          imageUrl: (data.imageUrl as string | null) ?? null,
          theme: String(data.theme ?? DEFAULT_SHOP_THEME),
          isLocked: Boolean(data.isLocked ?? false),
          phone: (data.phone as string | null) ?? null,
          address: (data.address as string | null) ?? null,
          createdAt: now,
          updatedAt: now,
        };
        rows.push(created);
        return { ...created };
      },
      async update({
        where,
        data,
      }: {
        where: { id?: string };
        data: Record<string, unknown>;
      }) {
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
        return { ...rows[idx] };
      },
    } as unknown as ShopDb["shop"],
  };

  return { rows, db };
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

describe("shop themes", () => {
  it("validates supported themes and falls back to default", () => {
    for (const theme of SHOP_THEMES) {
      expect(isValidShopTheme(theme.id)).toBe(true);
      expect(getShopTheme(theme.id).id).toBe(theme.id);
    }
    expect(isValidShopTheme("unknown-theme")).toBe(false);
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
      theme: "emerald",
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
        theme: "emerald",
        phone: "0912 345 678",
        address: "Sóc Sơn, Hà Nội",
      },
    });
  });

  it("accepts https, http, and relative image URLs", () => {
    for (const imageUrl of [
      "https://example.com/shop.jpg",
      "http://localhost:3000/img.png",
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
      "//evil.example/a.png",
      "khong-phai-url",
      "data:image/png;base64,abc",
    ]) {
      const res = validateShopInput({ name: "Quán A", imageUrl });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.fieldErrors.imageUrl).toBeTruthy();
    }
  });

  it("rejects missing name, invalid slug, invalid theme, and bad phone", () => {
    const emptyName = validateShopInput({ name: "   " });
    expect(emptyName.ok).toBe(false);
    if (!emptyName.ok) expect(emptyName.fieldErrors.name).toBeTruthy();

    const badSlug = validateShopInput({ name: "Quán A", slug: "Quan A!" });
    expect(badSlug.ok).toBe(false);
    if (!badSlug.ok) expect(badSlug.fieldErrors.slug).toBeTruthy();

    const badTheme = validateShopInput({ name: "Quán A", theme: "neon" });
    expect(badTheme.ok).toBe(false);
    if (!badTheme.ok) expect(badTheme.fieldErrors.theme).toBeTruthy();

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
        theme: "crimson",
        description: "Nước dùng đậm đà",
      },
      { db: fake.db },
    );

    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.shop.slug).toBe("bun-bo-hue-noi-bai");
    expect(created.shop.imageUrl).toBeNull();
    expect(created.shop.theme).toBe("crimson");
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
        theme: "ocean",
        phone: "0988111222",
        address: "Nhà ga T1",
      },
      { db: fake.db },
    );
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.shop.name).toBe("Bún Bò Huế Sân Bay");
    expect(updated.shop.theme).toBe("ocean");
    expect(updated.shop.imageUrl).toBe("https://example.com/bun-bo.jpg");

    // Clearing imageUrl back to empty is allowed.
    const clearedImg = await updateShop(
      created.shop.id,
      {
        name: "Bún Bò Huế Sân Bay",
        slug: "bun-bo-hue-noi-bai",
        imageUrl: "",
        theme: "ocean",
      },
      { db: fake.db },
    );
    expect(clearedImg.ok).toBe(true);
    if (clearedImg.ok) expect(clearedImg.shop.imageUrl).toBeNull();

    const locked = await setShopLocked(created.shop.id, true, { db: fake.db });
    expect(locked.ok).toBe(true);
    if (locked.ok) expect(locked.shop.isLocked).toBe(true);

    const unlocked = await setShopLocked(created.shop.id, false, { db: fake.db });
    expect(unlocked.ok).toBe(true);
    if (unlocked.ok) expect(unlocked.shop.isLocked).toBe(false);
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
