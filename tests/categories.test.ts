import { describe, expect, it } from "vitest";
import {
  categoryKey,
  cleanCategoryName,
  ensureCategories,
  parseCategoryNames,
  suggestCategories,
  type CategoryDb,
} from "@/lib/admin/categories";

const NAMES = ["Bún bò", "Bún chả", "Cơm rang", "Cơm văn phòng", "Đồ uống", "Phở bò", "Bánh mì"];

describe("categoryKey / cleanCategoryName", () => {
  it("strips accents, đ and case, collapses spaces", () => {
    expect(categoryKey("  Bún   Bò ")).toBe("bun bo");
    expect(categoryKey("ĐỒ UỐNG")).toBe("do uong");
    expect(categoryKey("đồ uống")).toBe(categoryKey("Do Uong"));
    expect(cleanCategoryName("  Cơm \t rang ")).toBe("Cơm rang");
  });

  it("treats precomposed and decomposed Vietnamese the same", () => {
    expect(categoryKey("Phở".normalize("NFD"))).toBe(categoryKey("Phở".normalize("NFC")));
  });
});

describe("suggestCategories", () => {
  it("matches the first letters with or without accents, any case", () => {
    expect(suggestCategories("bun", NAMES)).toEqual(["Bún bò", "Bún chả"]);
    expect(suggestCategories("Bún", NAMES)).toEqual(["Bún bò", "Bún chả"]);
    expect(suggestCategories("BÚN C", NAMES)).toEqual(["Bún chả"]);
    expect(suggestCategories("do u", NAMES)).toEqual(["Đồ uống"]);
    expect(suggestCategories("đồ", NAMES)).toEqual(["Đồ uống"]);
  });

  it("ranks names starting with the query before words and inner matches", () => {
    expect(suggestCategories("bo", NAMES)).toEqual(["Bún bò", "Phở bò"]);
    expect(suggestCategories("b", NAMES)).toEqual(["Bánh mì", "Bún bò", "Bún chả", "Phở bò"]);
  });

  it("returns nothing for an empty query and skips excluded keys, respects limit", () => {
    expect(suggestCategories("   ", NAMES)).toEqual([]);
    expect(suggestCategories("com", NAMES, new Set([categoryKey("Cơm rang")]))).toEqual([
      "Cơm văn phòng",
    ]);
    expect(suggestCategories("b", NAMES, new Set(), 2)).toHaveLength(2);
  });
});

describe("parseCategoryNames", () => {
  it("drops blanks and merges duplicates by key, first spelling wins", () => {
    expect(parseCategoryNames(["Bún bò", " ", "BUN BO", "bún  bò", "Phở"])).toEqual({
      ok: true,
      names: ["Bún bò", "Phở"],
    });
  });

  it("rejects too-long names, control characters and too many categories", () => {
    expect(parseCategoryNames(["x".repeat(41)]).ok).toBe(false);
    expect(parseCategoryNames(["x".repeat(40)]).ok).toBe(true);
    expect(parseCategoryNames(["Bún\u0007bò"]).ok).toBe(false);
    expect(parseCategoryNames(Array.from({ length: 13 }, (_, i) => `L${i}`)).ok).toBe(false);
    expect(parseCategoryNames(Array.from({ length: 12 }, (_, i) => `L${i}`)).ok).toBe(true);
  });
});

describe("ensureCategories", () => {
  function fakeDb() {
    const rows: { id: string; name: string; nameKey: string }[] = [];
    let calls = 0;
    const db: CategoryDb = {
      dishCategory: {
        async createMany({ data, skipDuplicates }: { data: { name: string; nameKey: string }[]; skipDuplicates?: boolean }) {
          calls++;
          expect(skipDuplicates).toBe(true);
          for (const d of data) {
            if (!rows.some((r) => r.nameKey === d.nameKey)) rows.push({ id: `c${rows.length + 1}`, ...d });
          }
          return { count: data.length };
        },
        async findMany({ where }: { where: { nameKey: { in: string[] } } }) {
          return rows.filter((r) => where.nameKey.in.includes(r.nameKey));
        },
      } as unknown as CategoryDb["dishCategory"],
      shopDishCategory: {} as CategoryDb["shopDishCategory"],
    };
    return { rows, db, calls: () => calls };
  }

  it("creates new names, keeps the saved spelling of existing ones, returns ids in order", async () => {
    const fake = fakeDb();
    const first = await ensureCategories(["Bún bò", "Cháo"], { db: fake.db });
    expect(first).toEqual(["c1", "c2"]);
    const second = await ensureCategories(["CHAO", "bun bo", "Xôi"], { db: fake.db });
    expect(second).toEqual(["c2", "c1", "c3"]);
    expect(fake.rows.map((r) => r.name)).toEqual(["Bún bò", "Cháo", "Xôi"]);
  });

  it("does not touch the database for an empty list", async () => {
    const fake = fakeDb();
    expect(await ensureCategories(["  "], { db: fake.db })).toEqual([]);
    expect(fake.calls()).toBe(0);
  });
});
