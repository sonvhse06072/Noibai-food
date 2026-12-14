import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { categoryKey, cleanCategoryName } from "./category-match";

export {
  CATEGORY_MAX_PER_SHOP,
  CATEGORY_NAME_MAX,
  categoryKey,
  cleanCategoryName,
  parseCategoryNames,
  suggestCategories,
} from "./category-match";

export interface CategoryDb {
  dishCategory: Pick<PrismaClient["dishCategory"], "findMany" | "createMany">;
  shopDishCategory: Pick<PrismaClient["shopDishCategory"], "findMany">;
}

export interface CategoryServiceDeps {
  db?: CategoryDb;
}

/** Every saved category name, alphabetical (Vietnamese collation done in JS). */
export async function listCategoryNames(deps?: CategoryServiceDeps): Promise<string[]> {
  const db = deps?.db ?? prisma;
  const rows = await db.dishCategory.findMany({ select: { name: true } });
  return rows.map((row) => row.name).sort((a, b) => a.localeCompare(b, "vi"));
}

/**
 * Makes sure a category exists for every name (matched by accent-free,
 * case-insensitive key; existing spellings are kept) and returns their ids in
 * the order of `names`. Safe against concurrent creation: the unique nameKey
 * index plus skipDuplicates means a name is stored once.
 */
export async function ensureCategories(
  names: readonly string[],
  deps?: CategoryServiceDeps,
): Promise<string[]> {
  const entries = new Map<string, string>();
  for (const raw of names) {
    const name = cleanCategoryName(raw);
    const key = categoryKey(name);
    if (key && !entries.has(key)) entries.set(key, name);
  }
  if (entries.size === 0) return [];

  const db = deps?.db ?? prisma;
  const keys = [...entries.keys()];
  await db.dishCategory.createMany({
    data: keys.map((nameKey) => ({ nameKey, name: entries.get(nameKey)! })),
    skipDuplicates: true,
  });
  const rows = await db.dishCategory.findMany({
    where: { nameKey: { in: keys } },
    select: { id: true, nameKey: true },
  });
  const idByKey = new Map(rows.map((row) => [row.nameKey, row.id]));
  return keys.map((key) => idByKey.get(key)).filter((id): id is string => Boolean(id));
}

/** Category names per shop id (alphabetical), for the given shops. */
export async function getShopCategoryNames(
  shopIds: readonly string[],
  deps?: CategoryServiceDeps,
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (shopIds.length === 0) return result;
  const db = deps?.db ?? prisma;
  const rows = await db.shopDishCategory.findMany({
    where: { shopId: { in: [...shopIds] } },
    select: { shopId: true, category: { select: { name: true } } },
  });
  for (const row of rows) {
    const list = result.get(row.shopId) ?? [];
    list.push(row.category.name);
    result.set(row.shopId, list);
  }
  for (const list of result.values()) list.sort((a, b) => a.localeCompare(b, "vi"));
  return result;
}
