/**
 * Pure helpers for dish categories ("loại món"): no database access, so the
 * client-side shop form can import them for suggestions.
 */

export const CATEGORY_NAME_MAX = 40;
export const CATEGORY_MAX_PER_SHOP = 12;
export const CATEGORY_SUGGESTION_LIMIT = 8;

/** Trims and collapses inner whitespace; keeps the case and accents the admin typed. */
export function cleanCategoryName(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Lowercase, accent-stripped key used to compare and deduplicate categories ("Bún bò" == "BUN BO"). */
export function categoryKey(value: string): string {
  return cleanCategoryName(value)
    .replace(/[đĐ]/g, "d")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/**
 * Categories whose key contains the query key, names that start with the query
 * first (then words that start with it, then any match), excluding the keys in
 * `excludeKeys`. An empty query returns nothing.
 */
export function suggestCategories(
  query: string,
  names: readonly string[],
  excludeKeys: ReadonlySet<string> = new Set(),
  limit = CATEGORY_SUGGESTION_LIMIT,
): string[] {
  const q = categoryKey(query);
  if (!q) return [];
  const ranked: { name: string; rank: number }[] = [];
  for (const name of names) {
    const key = categoryKey(name);
    if (excludeKeys.has(key)) continue;
    const at = key.indexOf(q);
    if (at < 0) continue;
    const rank = at === 0 ? 0 : key.includes(` ${q}`) ? 1 : 2;
    ranked.push({ name, rank });
  }
  ranked.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, "vi"));
  return ranked.slice(0, limit).map((entry) => entry.name);
}

export type CategoryNamesResult =
  | { ok: true; names: string[] }
  | { ok: false; message: string };

/**
 * Cleans a list of typed category names: drops blanks, merges duplicates by key
 * (first spelling wins), checks length and count.
 */
export function parseCategoryNames(values: readonly string[]): CategoryNamesResult {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const raw of values) {
    const name = cleanCategoryName(raw);
    if (!name) continue;
    if (name.length > CATEGORY_NAME_MAX) {
      return {
        ok: false,
        message: `Tên loại món tối đa ${CATEGORY_NAME_MAX} ký tự.`,
      };
    }
    if (/[\u0000-\u001f\u007f]/.test(name)) {
      return { ok: false, message: "Tên loại món chứa ký tự không hợp lệ." };
    }
    const key = categoryKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  if (names.length > CATEGORY_MAX_PER_SHOP) {
    return {
      ok: false,
      message: `Mỗi quán chọn tối đa ${CATEGORY_MAX_PER_SHOP} loại món.`,
    };
  }
  return { ok: true, names };
}
