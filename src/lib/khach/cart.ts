// Giỏ hàng của khách, lưu trong localStorage theo từng quán (khóa `cart:<shopId>`).
// Hàm thuần, dùng được ở client component (không import prisma).
// Giá trong giỏ chỉ để hiển thị: khi gửi đơn, server tính lại giá từ DB.

import { formatPortionsAndItems } from "@/lib/order/custom-item";

/** Tổng số suất tối đa một giỏ (khớp ORDER_MAX_PORTIONS của server). */
export const CART_MAX_PORTIONS = 50;
export const CART_MIN_PORTIONS = 1;
/** Số món tối đa trong một suất tự chọn (khớp giới hạn của server). */
export const CUSTOM_SET_MAX_DISHES = 20;
/** Chặn giá hỏng/giả mạo trong localStorage: giá một suất không quá mức này. */
const UNIT_PRICE_MAX = 100_000_000;
const NAME_MAX = 200;
/** Ghi chú tối đa cho mỗi suất (khớp ORDER_NOTE_MAX của server). */
export const NOTE_MAX = 200;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * Phiên bản định dạng lưu. 2: có mức giá (priceTierId) và ghi chú; trường `mode`
 * (kiểu bán của quán lúc lưu) thêm sau, giỏ thiếu `mode` là giỏ COMBO (trước khi
 * có món lẻ). Giỏ lưu với phiên bản khác bị bỏ khi đọc (giỏ cũ có suất tự chọn
 * không mức giá sẽ bị từ chối lúc đặt đơn).
 */
export const CART_STORAGE_VERSION = 2;

export interface CartSetLine {
  kind: "set";
  setMealId: string;
  name: string;
  unitPriceVnd: number;
  quantity: number;
  /** Ghi chú của suất (đã trim, không rỗng). */
  note?: string;
}

export interface CartCustomLine {
  kind: "custom";
  /** Id món, đã sắp xếp và không trùng. */
  dishIds: string[];
  dishNames: string[];
  /** Mức giá suất đã chọn; giá suất = giá mức này (server tính lại). */
  priceTierId?: string;
  /** Giá hiển thị (giá mức giá đã chọn). */
  unitPriceVnd: number;
  quantity: number;
  /** Ghi chú của suất (đã trim, không rỗng). */
  note?: string;
}

/** Món lẻ (món có đơn giá); giá = đơn giá món (server tính lại). */
export interface CartItemLine {
  kind: "item";
  dishId: string;
  name: string;
  unitPriceVnd: number;
  quantity: number;
  /** Ghi chú của món (đã trim, không rỗng). */
  note?: string;
}

export type CartLine = CartSetLine | CartCustomLine | CartItemLine;

/**
 * Kiểu bán của quán (khớp enum SaleMode): ITEM chỉ bán món lẻ; COMBO bán suất
 * mẫu, suất tự chọn và món lẻ có đơn giá.
 */
export type CartSaleMode = "ITEM" | "COMBO";

/** Kiểu dòng giỏ được phép theo kiểu bán. */
export function isLineAllowed(line: Pick<CartLine, "kind">, mode: CartSaleMode): boolean {
  return mode === "COMBO" || line.kind === "item";
}

export interface Cart {
  lines: CartLine[];
}

/** Dòng chưa có số lượng, dùng khi thêm vào giỏ. */
export type CartItem =
  | Omit<CartSetLine, "quantity">
  | Omit<CartCustomLine, "quantity">
  | Omit<CartItemLine, "quantity">;

export type AddResult = { ok: true; cart: Cart } | { ok: false; cart: Cart; reason: "LIMIT" | "INVALID" };

export function emptyCart(): Cart {
  return { lines: [] };
}

export function isValidShopId(shopId: string): boolean {
  return typeof shopId === "string" && ID_PATTERN.test(shopId);
}

export function cartStorageKey(shopId: string): string {
  return `cart:${shopId}`;
}

/**
 * Khóa nhận diện dòng: hai suất giống hệt nhau (cùng món, cùng mức giá, cùng ghi
 * chú) gộp thành một dòng.
 */
export function lineKey(line: CartItem): string {
  let key =
    line.kind === "set"
      ? `set:${line.setMealId}`
      : line.kind === "item"
        ? `item:${line.dishId}`
        : `custom:${line.dishIds.join(",")}${line.priceTierId ? `@${line.priceTierId}` : ""}`;
  if (line.note) key += `#${line.note}`;
  return key;
}

/** Tên dòng để hiện trong giỏ và màn đặt đơn. */
export function cartLineName(line: CartLine): string {
  if (line.kind === "custom") return `Suất tự chọn: ${line.dishNames.join(", ")}`;
  return line.name;
}

/** Đơn vị đếm của giỏ: quán món lẻ đếm "món", quán suất đếm "suất". */
export function cartUnit(mode: CartSaleMode): string {
  return mode === "ITEM" ? "món" : "suất";
}

/** Chữ số lượng của giỏ, cùng quy tắc với màn đặt đơn: "N suất", "N món", "A suất, B món". */
export function cartCountText(cart: Cart): string {
  return formatPortionsAndItems(
    cart.lines.map((l) => ({ kind: l.kind === "item" ? ("RETAIL" as const) : null, quantity: l.quantity })),
  );
}

export function cartPortions(cart: Cart): number {
  return cart.lines.reduce((sum, l) => sum + l.quantity, 0);
}

export function lineTotalVnd(line: CartLine): number {
  return line.unitPriceVnd * line.quantity;
}

export function cartTotalVnd(cart: Cart): number {
  return cart.lines.reduce((sum, l) => sum + lineTotalVnd(l), 0);
}

/**
 * Chuẩn hóa ghi chú (giống server): xuống dòng thành dấu cách, bỏ ký tự điều khiển
 * (U+0000–U+001F, U+007F), trim; rỗng = không có; quá dài = null (không hợp lệ).
 */
export function normalizeNote(value: unknown): { note?: string } | null {
  if (value === undefined || value === null) return {};
  if (typeof value !== "string") return null;
  const note = value
    .replace(/\r\n|\n/g, " ")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim();
  if (note.length > NOTE_MAX) return null;
  return note ? { note } : {};
}

/**
 * Số suất/món của `item` đang có trong giỏ, cộng mọi dòng cùng món/suất bất kể
 * ghi chú (để card hiện "Trong giỏ: N").
 */
export function itemPortionsInCart(cart: Cart, item: CartItem): number {
  const key = lineKey({ ...item, note: undefined });
  return cart.lines.reduce(
    (sum, l) => (lineKey({ ...l, note: undefined }) === key ? sum + l.quantity : sum),
    0,
  );
}

/** Giá suất tự chọn kiểu cũ = tổng giá các món đã chọn (chỉ để hiển thị). */
export function customSetPriceVnd(dishes: ReadonlyArray<{ priceVnd: number }>): number {
  return dishes.reduce((sum, d) => sum + d.priceVnd, 0);
}

/** Số suất còn thêm được trước khi chạm giới hạn. */
export function remainingPortions(cart: Cart): number {
  return Math.max(0, CART_MAX_PORTIONS - cartPortions(cart));
}

function isInt(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function isName(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= NAME_MAX;
}

function isId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}

/** Kiểm tra và chuẩn hóa một dòng (không có số lượng); null nếu không hợp lệ. */
export function normalizeItem(raw: unknown): CartItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!isInt(r.unitPriceVnd, 0, UNIT_PRICE_MAX)) return null;
  const note = normalizeNote(r.note);
  if (!note) return null;
  if (r.kind === "set") {
    if (!isId(r.setMealId) || !isName(r.name)) return null;
    return {
      kind: "set",
      setMealId: r.setMealId,
      name: r.name,
      unitPriceVnd: r.unitPriceVnd,
      ...note,
    };
  }
  if (r.kind === "item") {
    if (!isId(r.dishId) || !isName(r.name)) return null;
    return { kind: "item", dishId: r.dishId, name: r.name, unitPriceVnd: r.unitPriceVnd, ...note };
  }
  if (r.kind === "custom") {
    const ids = r.dishIds;
    const names = r.dishNames;
    if (!Array.isArray(ids) || !Array.isArray(names) || ids.length !== names.length) return null;
    if (ids.length === 0 || ids.length > CUSTOM_SET_MAX_DISHES) return null;
    if (!ids.every(isId) || !names.every(isName)) return null;
    const pairs = ids.map((id, i) => [id as string, names[i] as string] as const);
    pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    if (pairs.some((p, i) => i > 0 && p[0] === pairs[i - 1][0])) return null;
    if (r.priceTierId !== undefined && !isId(r.priceTierId)) return null;
    return {
      kind: "custom",
      dishIds: pairs.map((p) => p[0]),
      dishNames: pairs.map((p) => p[1]),
      ...(r.priceTierId !== undefined ? { priceTierId: r.priceTierId as string } : {}),
      unitPriceVnd: r.unitPriceVnd,
      ...note,
    };
  }
  return null;
}

/**
 * Đọc giỏ từ dữ liệu bất kỳ (đã JSON.parse). Dữ liệu hỏng không bao giờ ném
 * lỗi: dòng sai bị bỏ, dòng trùng được gộp, phần vượt quá 50 suất bị cắt.
 */
export function parseCart(raw: unknown): Cart {
  if (!raw || typeof raw !== "object") return emptyCart();
  const lines = (raw as Record<string, unknown>).lines;
  if (!Array.isArray(lines)) return emptyCart();
  let cart = emptyCart();
  for (const rawLine of lines) {
    const item = normalizeItem(rawLine);
    const quantity = (rawLine as Record<string, unknown> | null)?.quantity;
    if (!item || !isInt(quantity, 1, CART_MAX_PORTIONS)) continue;
    const room = remainingPortions(cart);
    if (room === 0) break;
    cart = addToCart(cart, item, Math.min(quantity, room)).cart;
  }
  return cart;
}

/** Thêm `quantity` suất; gộp vào dòng giống hệt nếu có. Không vượt quá 50 suất. */
export function addToCart(cart: Cart, item: CartItem, quantity: number): AddResult {
  const normalized = normalizeItem(item);
  if (!normalized || !isInt(quantity, 1, CART_MAX_PORTIONS)) {
    return { ok: false, cart, reason: "INVALID" };
  }
  if (quantity > remainingPortions(cart)) return { ok: false, cart, reason: "LIMIT" };
  const key = lineKey(normalized);
  const index = cart.lines.findIndex((l) => lineKey(l) === key);
  if (index === -1) {
    return { ok: true, cart: { lines: [...cart.lines, { ...normalized, quantity } as CartLine] } };
  }
  const lines = cart.lines.map((l, i) =>
    i === index ? ({ ...normalized, quantity: l.quantity + quantity } as CartLine) : l,
  );
  return { ok: true, cart: { lines } };
}

/** Đặt số lượng một dòng (0 = xóa dòng). Trả về giỏ cũ nếu vượt giới hạn. */
export function setLineQuantity(cart: Cart, key: string, quantity: number): Cart {
  if (!Number.isInteger(quantity) || quantity < 0) return cart;
  const index = cart.lines.findIndex((l) => lineKey(l) === key);
  if (index === -1) return cart;
  if (quantity === 0) return removeLine(cart, key);
  const others = cartPortions(cart) - cart.lines[index].quantity;
  if (others + quantity > CART_MAX_PORTIONS) return cart;
  return { lines: cart.lines.map((l, i) => (i === index ? { ...l, quantity } : l)) };
}

export function removeLine(cart: Cart, key: string): Cart {
  return { lines: cart.lines.filter((l) => lineKey(l) !== key) };
}

/* ---------- localStorage ---------- */

export type CartStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): CartStorage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    // Trình duyệt chặn localStorage (chế độ riêng tư, cookie bị tắt...).
    return null;
  }
}

function readStored(
  shopId: string,
  storage: CartStorage,
): { cart: Cart; mode: CartSaleMode } | null {
  const key = cartStorageKey(shopId);
  const text = storage.getItem(key);
  if (!text) return null;
  const data: unknown = JSON.parse(text);
  if (!data || typeof data !== "object" || (data as { v?: unknown }).v !== CART_STORAGE_VERSION) {
    storage.removeItem(key);
    return null;
  }
  const rawMode = (data as { mode?: unknown }).mode;
  const mode: CartSaleMode = rawMode === "ITEM" ? "ITEM" : "COMBO";
  return { cart: parseCart(data), mode };
}

/**
 * Đọc giỏ của quán; dữ liệu hỏng hoặc không đọc được thì trả giỏ rỗng. Giỏ lưu
 * bằng phiên bản cũ (khác CART_STORAGE_VERSION) bị bỏ và xóa khỏi storage.
 */
export function loadCart(shopId: string, storage: CartStorage | null = defaultStorage()): Cart {
  if (!storage || !isValidShopId(shopId)) return emptyCart();
  try {
    return readStored(shopId, storage)?.cart ?? emptyCart();
  } catch {
    return emptyCart();
  }
}

export interface ModeCartResult {
  cart: Cart;
  /** true khi giỏ cũ có món bị xóa vì quán đã đổi kiểu bán. */
  cleared: boolean;
}

/**
 * Đọc giỏ của quán đang bán theo `mode`. Giỏ lưu với kiểu bán khác (quán vừa đổi
 * kiểu bán) bị xóa khỏi storage và báo `cleared` để trang hiện thông báo. Dòng
 * không hợp kiểu bán (vd suất trong giỏ quán ITEM) cũng bị bỏ.
 */
export function loadCartForMode(
  shopId: string,
  mode: CartSaleMode,
  storage: CartStorage | null = defaultStorage(),
): ModeCartResult {
  if (!storage || !isValidShopId(shopId)) return { cart: emptyCart(), cleared: false };
  try {
    const stored = readStored(shopId, storage);
    if (!stored) return { cart: emptyCart(), cleared: false };
    const lines = stored.cart.lines.filter((l) => isLineAllowed(l, mode));
    if (stored.mode !== mode || lines.length !== stored.cart.lines.length) {
      storage.removeItem(cartStorageKey(shopId));
      return { cart: emptyCart(), cleared: stored.cart.lines.length > 0 };
    }
    return { cart: stored.cart, cleared: false };
  } catch {
    return { cart: emptyCart(), cleared: false };
  }
}

/**
 * Ghi giỏ kèm kiểu bán của quán (mặc định COMBO); giỏ rỗng thì xóa khóa. Trả về
 * false nếu không ghi được.
 */
export function saveCart(
  shopId: string,
  cart: Cart,
  storage: CartStorage | null = defaultStorage(),
  mode: CartSaleMode = "COMBO",
): boolean {
  if (!storage || !isValidShopId(shopId)) return false;
  try {
    const key = cartStorageKey(shopId);
    if (cart.lines.length === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify({ v: CART_STORAGE_VERSION, mode, lines: cart.lines }));
    return true;
  } catch {
    return false;
  }
}

/* ---------- Tính lại giá theo DB (màn xác nhận) ---------- */

/** Món trong danh mục giá: đơn giá món lẻ (`null` = chưa có giá bán lẻ). */
export interface PriceCatalogDish {
  name: string;
  unitPriceVnd: number | null;
  isAvailable: boolean;
  isHidden: boolean;
}

export interface PriceCatalogSetMeal {
  name: string;
  priceVnd: number;
  isAvailable: boolean;
  isHidden: boolean;
  /** Món trong suất; `inShop` = món thuộc chính quán này. */
  dishes: ReadonlyArray<{ isAvailable: boolean; isHidden: boolean; inShop: boolean }>;
}

/**
 * Ảnh chụp giá hiện tại của quán (đọc từ DB), chỉ gồm suất/món/mức giá mà giỏ
 * nhắc tới. Suất/món không thuộc quán thì không có trong map; `priceTiers` chỉ
 * gồm mức giá còn hiệu lực (chưa xóa) của quán, theo id → giá.
 */
export interface PriceCatalog {
  saleMode: CartSaleMode;
  setMeals: ReadonlyMap<string, PriceCatalogSetMeal>;
  dishes: ReadonlyMap<string, PriceCatalogDish>;
  priceTiers: ReadonlyMap<string, number>;
}

/** Lý do một dòng bị bỏ khỏi giỏ: hết món, bị ẩn/không còn bán, hoặc mất giá. */
export type CartRemoveReason = "SOLD_OUT" | "HIDDEN" | "NO_PRICE";

export type CartLineCheck =
  | { key: string; name: string; status: "OK"; unitPriceVnd: number }
  | {
      key: string;
      name: string;
      status: "PRICE_CHANGED";
      oldUnitPriceVnd: number;
      unitPriceVnd: number;
    }
  | { key: string; name: string; status: "REMOVED"; reason: CartRemoveReason };

export interface RepriceResult {
  /** Giỏ mới: giá và tên theo DB, đã bỏ dòng hết/ẩn/mất giá. */
  cart: Cart;
  /** Kết quả từng dòng của giỏ cũ, cùng thứ tự. */
  lines: CartLineCheck[];
  /** true khi giỏ mới khác giỏ cũ (đổi giá, đổi tên hoặc bỏ dòng). */
  changed: boolean;
}

/** Câu báo cho một dòng bị bỏ khỏi giỏ. */
export function removedLineMessage(reason: CartRemoveReason): string {
  if (reason === "SOLD_OUT") return "đã hết";
  if (reason === "NO_PRICE") return "chưa có giá";
  return "không còn bán";
}

type LinePrice =
  | { ok: true; unitPriceVnd: number; line: CartLine }
  | { ok: false; reason: CartRemoveReason; name: string };

function priceLine(line: CartLine, catalog: PriceCatalog): LinePrice {
  if (!isLineAllowed(line, catalog.saleMode)) {
    return { ok: false, reason: "HIDDEN", name: cartLineName(line) };
  }
  if (line.kind === "set") {
    const set = catalog.setMeals.get(line.setMealId);
    if (!set) return { ok: false, reason: "HIDDEN", name: line.name };
    if (set.isHidden || set.dishes.length === 0 || set.dishes.some((d) => d.isHidden || !d.inShop)) {
      return { ok: false, reason: "HIDDEN", name: set.name };
    }
    if (!set.isAvailable || set.dishes.some((d) => !d.isAvailable)) {
      return { ok: false, reason: "SOLD_OUT", name: set.name };
    }
    return { ok: true, unitPriceVnd: set.priceVnd, line: { ...line, name: set.name } };
  }
  if (line.kind === "item") {
    const dish = catalog.dishes.get(line.dishId);
    if (!dish || dish.isHidden) return { ok: false, reason: "HIDDEN", name: dish?.name ?? line.name };
    if (dish.unitPriceVnd === null) return { ok: false, reason: "NO_PRICE", name: dish.name };
    if (!dish.isAvailable) return { ok: false, reason: "SOLD_OUT", name: dish.name };
    return { ok: true, unitPriceVnd: dish.unitPriceVnd, line: { ...line, name: dish.name } };
  }
  const dishes = line.dishIds.map((id) => catalog.dishes.get(id));
  const dishNames = dishes.map((d, i) => d?.name ?? line.dishNames[i]);
  const name = cartLineName({ ...line, dishNames });
  // Món đã có đơn giá thì không còn chọn vào suất tự chọn được (server từ chối).
  if (dishes.some((d) => !d || d.isHidden || d.unitPriceVnd !== null)) {
    return { ok: false, reason: "HIDDEN", name };
  }
  const tierPrice = line.priceTierId ? catalog.priceTiers.get(line.priceTierId) : undefined;
  if (tierPrice === undefined) return { ok: false, reason: "NO_PRICE", name };
  if (dishes.some((d) => !d!.isAvailable)) return { ok: false, reason: "SOLD_OUT", name };
  return { ok: true, unitPriceVnd: tierPrice, line: { ...line, dishNames } };
}

/**
 * Tính lại giá giỏ theo danh mục giá đọc từ DB. Hàm thuần, không ghi gì: trả về
 * giỏ mới (giá và tên theo DB, bỏ dòng hết/ẩn/mất giá) cùng kết quả từng dòng.
 * Không thay việc server tính lại giá khi đặt đơn.
 */
export function repriceCart(cart: Cart, catalog: PriceCatalog): RepriceResult {
  const lines: CartLineCheck[] = [];
  const kept: CartLine[] = [];
  let changed = false;
  for (const line of cart.lines) {
    const key = lineKey(line);
    const priced = priceLine(line, catalog);
    if (!priced.ok) {
      changed = true;
      lines.push({ key, name: priced.name, status: "REMOVED", reason: priced.reason });
      continue;
    }
    const next = { ...priced.line, unitPriceVnd: priced.unitPriceVnd } as CartLine;
    if (cartLineName(next) !== cartLineName(line)) changed = true;
    kept.push(next);
    if (priced.unitPriceVnd !== line.unitPriceVnd) {
      changed = true;
      lines.push({
        key,
        name: cartLineName(next),
        status: "PRICE_CHANGED",
        oldUnitPriceVnd: line.unitPriceVnd,
        unitPriceVnd: priced.unitPriceVnd,
      });
    } else {
      lines.push({ key, name: cartLineName(next), status: "OK", unitPriceVnd: priced.unitPriceVnd });
    }
  }
  return { cart: { lines: kept }, lines, changed };
}
