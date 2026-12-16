import { describe, expect, it } from "vitest";
import {
  CART_MAX_PORTIONS,
  CART_STORAGE_VERSION,
  addToCart,
  cartPortions,
  cartLineName,
  cartStorageKey,
  cartTotalVnd,
  cartUnit,
  cartCountText,
  customSetPriceVnd,
  emptyCart,
  isLineAllowed,
  itemPortionsInCart,
  lineKey,
  loadCart,
  loadCartForMode,
  NOTE_MAX,
  parseCart,
  remainingPortions,
  removeLine,
  saveCart,
  setLineQuantity,
  removedLineMessage,
  repriceCart,
  type CartItem,
  type CartStorage,
  type PriceCatalogDish,
  type PriceCatalogSetMeal,
} from "@/lib/khach/cart";
import { ORDER_MAX_PORTIONS } from "@/lib/order/place";

const setA: CartItem = { kind: "set", setMealId: "setA", name: "Suất A", unitPriceVnd: 45000 };
const setB: CartItem = { kind: "set", setMealId: "setB", name: "Suất B", unitPriceVnd: 35000 };
const custom: CartItem = {
  kind: "custom",
  dishIds: ["d2", "d1"],
  dishNames: ["Rau", "Cơm"],
  unitPriceVnd: 25000,
};

function memoryStorage(init: Record<string, string> = {}): CartStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, String(v)),
    removeItem: (k) => void data.delete(k),
  };
}

function add(cart = emptyCart(), item: CartItem, qty: number) {
  const r = addToCart(cart, item, qty);
  expect(r.ok).toBe(true);
  return r.cart;
}

describe("tính tiền", () => {
  it("giá suất tự chọn = tổng giá món", () => {
    expect(customSetPriceVnd([{ priceVnd: 30000 }, { priceVnd: 15000 }, { priceVnd: 5000 }])).toBe(50000);
    expect(customSetPriceVnd([])).toBe(0);
  });

  it("tổng tiền và số suất của giỏ nhiều dòng (số nguyên VND)", () => {
    let cart = add(emptyCart(), setA, 5);
    cart = add(cart, setB, 2);
    cart = add(cart, custom, 3);
    expect(cart.lines).toHaveLength(3);
    expect(cartPortions(cart)).toBe(10);
    expect(cartTotalVnd(cart)).toBe(5 * 45000 + 2 * 35000 + 3 * 25000);
    expect(Number.isInteger(cartTotalVnd(cart))).toBe(true);
  });

  it("suất giống hệt gộp một dòng; suất tự chọn không phụ thuộc thứ tự tick", () => {
    let cart = add(emptyCart(), setA, 1);
    cart = add(cart, setA, 4);
    expect(cart.lines).toHaveLength(1);
    expect(cart.lines[0].quantity).toBe(5);
    cart = add(cart, custom, 1);
    cart = add(cart, { ...custom, dishIds: ["d1", "d2"], dishNames: ["Cơm", "Rau"] }, 1);
    expect(cart.lines).toHaveLength(2);
    expect(lineKey(cart.lines[1])).toBe("custom:d1,d2");
    expect(cart.lines[1].quantity).toBe(2);
  });

  it("đổi số lượng và xóa dòng", () => {
    let cart = add(emptyCart(), setA, 2);
    cart = add(cart, setB, 1);
    cart = setLineQuantity(cart, "set:setA", 7);
    expect(cartPortions(cart)).toBe(8);
    cart = setLineQuantity(cart, "set:setA", 0);
    expect(cart.lines.map(lineKey)).toEqual(["set:setB"]);
    cart = removeLine(cart, "set:setB");
    expect(cart.lines).toEqual([]);
  });
});

describe("mức giá và ghi chú", () => {
  const tiered: CartItem = {
    kind: "custom",
    dishIds: ["d2", "d1"],
    dishNames: ["Rau", "Cơm"],
    priceTierId: "tier35",
    unitPriceVnd: 35000,
  };

  it("suất tự chọn giữ mức giá; giá suất là giá mức giá", () => {
    const cart = add(emptyCart(), tiered, 2);
    expect(cart.lines[0]).toMatchObject({ priceTierId: "tier35", dishIds: ["d1", "d2"], unitPriceVnd: 35000 });
    expect(cartTotalVnd(cart)).toBe(70000);
    expect(lineKey(cart.lines[0])).toBe("custom:d1,d2@tier35");
  });

  it("cùng món nhưng khác mức giá hoặc khác ghi chú là dòng riêng; giống hệt thì gộp", () => {
    let cart = add(emptyCart(), tiered, 1);
    cart = add(cart, { ...tiered, priceTierId: "tier45", unitPriceVnd: 45000 }, 1);
    cart = add(cart, { ...tiered, note: "Ít cơm" }, 1);
    cart = add(cart, { ...tiered, note: "  Ít cơm " }, 1);
    cart = add(cart, { ...setA, note: "Không hành" }, 1);
    cart = add(cart, setA, 1);
    expect(cart.lines.map(lineKey)).toEqual([
      "custom:d1,d2@tier35",
      "custom:d1,d2@tier45",
      "custom:d1,d2@tier35#Ít cơm",
      "set:setA#Không hành",
      "set:setA",
    ]);
    expect(cart.lines.map((l) => l.quantity)).toEqual([1, 1, 2, 1, 1]);
    expect(cartTotalVnd(cart)).toBe(35000 + 45000 + 2 * 35000 + 2 * 45000);
  });

  it("ghi chú: xuống dòng thành dấu cách, bỏ ký tự điều khiển trước khi kiểm độ dài", () => {
    let cart = add(emptyCart(), { ...setA, note: "Ít cơm\nnhiều rau\r\nkhông hành" }, 1);
    cart = add(cart, { ...setB, note: "a\u0000b\u0007c\td\u001Fe\u007Ff" }, 1);
    cart = add(cart, { ...custom, note: "x".repeat(NOTE_MAX) + "\u0000".repeat(20) }, 1);
    cart = add(cart, { ...setA, note: "\u0001\u007F\n" }, 1);
    expect(cart.lines.map((l) => l.note)).toEqual([
      "Ít cơm nhiều rau không hành",
      "abcdef",
      "x".repeat(NOTE_MAX),
      undefined,
    ]);
    expect(cart.lines[3]).not.toHaveProperty("note");
    expect(addToCart(cart, { ...setA, note: "\n" + "y".repeat(NOTE_MAX) + "z" }, 1).ok).toBe(false);
  });

  it(`ghi chú được trim; rỗng thì bỏ; quá ${NOTE_MAX} ký tự bị từ chối`, () => {
    let cart = add(emptyCart(), { ...setA, note: "   " }, 1);
    expect(cart.lines[0]).not.toHaveProperty("note");
    cart = add(cart, { ...setB, note: "x".repeat(NOTE_MAX) }, 1);
    expect(cart.lines[1].note).toHaveLength(NOTE_MAX);
    expect(addToCart(cart, { ...setA, note: "x".repeat(NOTE_MAX + 1) }, 1)).toMatchObject({
      ok: false,
      reason: "INVALID",
    });
    expect(addToCart(cart, { ...setA, note: 5 as unknown as string }, 1).ok).toBe(false);
  });

  it("đọc lại từ localStorage giữ mức giá và ghi chú; dữ liệu sai bị bỏ", () => {
    const storage = memoryStorage();
    const cart = add(add(emptyCart(), { ...tiered, note: "Cay" }, 2), { ...setA, note: "Ít cơm" }, 1);
    saveCart("shop1", cart, storage);
    expect(loadCart("shop1", storage)).toEqual(cart);

    const mixed = JSON.stringify({
      v: CART_STORAGE_VERSION,
      lines: [
        { ...tiered, priceTierId: "../x", quantity: 1 },
        { ...tiered, priceTierId: 35000, quantity: 1 },
        { ...setA, note: "x".repeat(NOTE_MAX + 1), quantity: 1 },
        { ...tiered, quantity: 1 },
      ],
    });
    expect(loadCart("shop1", memoryStorage({ "cart:shop1": mixed })).lines.map(lineKey)).toEqual([
      "custom:d1,d2@tier35",
    ]);
  });
});

describe("giới hạn 1–50 suất", () => {
  it("khớp giới hạn của server", () => {
    expect(CART_MAX_PORTIONS).toBe(ORDER_MAX_PORTIONS);
    expect(CART_MAX_PORTIONS).toBe(50);
  });

  it("thêm đến đúng 50 được, vượt 50 bị từ chối và giỏ không đổi", () => {
    let cart = add(emptyCart(), setA, 30);
    cart = add(cart, setB, 20);
    expect(cartPortions(cart)).toBe(50);
    expect(remainingPortions(cart)).toBe(0);
    const r = addToCart(cart, custom, 1);
    expect(r).toMatchObject({ ok: false, reason: "LIMIT" });
    expect(r.cart).toBe(cart);
    expect(addToCart(emptyCart(), setA, 51)).toMatchObject({ ok: false, reason: "INVALID" });
  });

  it("số lượng 0, âm, lẻ bị từ chối; setLineQuantity không vượt 50", () => {
    for (const q of [0, -1, 1.5, NaN]) {
      expect(addToCart(emptyCart(), setA, q).ok).toBe(false);
    }
    let cart = add(emptyCart(), setA, 10);
    cart = add(cart, setB, 10);
    expect(setLineQuantity(cart, "set:setA", 41)).toBe(cart);
    expect(cartPortions(setLineQuantity(cart, "set:setA", 40))).toBe(50);
    expect(setLineQuantity(cart, "set:setA", -1)).toBe(cart);
  });

  it("dữ liệu lưu quá 50 suất bị cắt còn 50", () => {
    const cart = parseCart({
      lines: [
        { ...setA, quantity: 40 },
        { ...setB, quantity: 30 },
      ],
    });
    expect(cartPortions(cart)).toBe(50);
    expect(cart.lines.map((l) => l.quantity)).toEqual([40, 10]);
  });
});

describe("localStorage", () => {
  it("giỏ lưu trước khi có mức giá (phiên bản cũ hoặc không có phiên bản) bị bỏ khi đọc", () => {
    expect(CART_STORAGE_VERSION).toBe(2);
    const oldLines = [
      { ...setA, quantity: 1 },
      { ...custom, quantity: 2 },
    ];
    for (const v of [1, undefined, "2", 3]) {
      const storage = memoryStorage({ "cart:shop1": JSON.stringify({ v, lines: oldLines }) });
      expect(loadCart("shop1", storage)).toEqual(emptyCart());
      // Xóa luôn khỏi storage để không đọc lại lần sau.
      expect(storage.data.has("cart:shop1")).toBe(false);
    }
    const storage = memoryStorage();
    saveCart("shop1", add(emptyCart(), setA, 1), storage);
    expect(JSON.parse(storage.data.get("cart:shop1")!).v).toBe(CART_STORAGE_VERSION);
    expect(loadCart("shop1", storage).lines).toHaveLength(1);
  });

  it("mỗi quán một khóa riêng và đọc lại được", () => {
    const storage = memoryStorage();
    const cartA = add(emptyCart(), setA, 3);
    const cartB = add(emptyCart(), custom, 1);
    expect(saveCart("shop1", cartA, storage)).toBe(true);
    expect(saveCart("shop2", cartB, storage)).toBe(true);
    expect([...storage.data.keys()].sort()).toEqual([cartStorageKey("shop1"), "cart:shop2"]);
    expect(loadCart("shop1", storage)).toEqual(cartA);
    expect(loadCart("shop2", storage)).toEqual(cartB);
    expect(loadCart("shop3", storage)).toEqual(emptyCart());
    saveCart("shop1", emptyCart(), storage);
    expect(storage.data.has("cart:shop1")).toBe(false);
  });

  it("dữ liệu hỏng không làm lỗi: trả giỏ rỗng hoặc bỏ dòng sai", () => {
    const bad = [
      "{not json",
      "null",
      "42",
      '"chuoi"',
      "[]",
      '{"lines": "x"}',
      '{"lines": [null, 1, "a", {"kind": "set"}]}',
    ];
    for (const text of bad) {
      expect(loadCart("shop1", memoryStorage({ "cart:shop1": text }))).toEqual(emptyCart());
    }
    const mixed = JSON.stringify({
      v: CART_STORAGE_VERSION,
      lines: [
        { ...setA, quantity: 2 },
        { ...setB, quantity: "3" },
        { ...setB, quantity: 0 },
        { ...setB, unitPriceVnd: 1.5, quantity: 1 },
        { ...setB, unitPriceVnd: -1, quantity: 1 },
        { ...setB, setMealId: "../x", quantity: 1 },
        { ...custom, dishIds: [], dishNames: [], quantity: 1 },
        { ...custom, dishIds: ["d1", "d1"], dishNames: ["a", "b"], quantity: 1 },
        { ...custom, dishNames: ["chỉ một"], quantity: 1 },
        { kind: "other", quantity: 1 },
        { ...custom, quantity: 1 },
      ],
    });
    const cart = loadCart("shop1", memoryStorage({ "cart:shop1": mixed }));
    expect(cart.lines.map(lineKey)).toEqual(["set:setA", "custom:d1,d2"]);
    expect(cartTotalVnd(cart)).toBe(2 * 45000 + 25000);
  });

  it("storage ném lỗi hoặc không có thì không làm lỗi", () => {
    const throwing: CartStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(loadCart("shop1", throwing)).toEqual(emptyCart());
    expect(saveCart("shop1", add(emptyCart(), setA, 1), throwing)).toBe(false);
    expect(loadCart("shop1", null)).toEqual(emptyCart());
    expect(saveCart("shop1", emptyCart(), null)).toBe(false);
    // Không có window (chạy trên server): dùng storage mặc định = null.
    expect(loadCart("shop1")).toEqual(emptyCart());
  });

  it("shopId sai định dạng không đọc/ghi", () => {
    const storage = memoryStorage();
    expect(saveCart("../evil", add(emptyCart(), setA, 1), storage)).toBe(false);
    expect(storage.data.size).toBe(0);
  });
});

describe("món lẻ và kiểu bán", () => {
  const bunCha: CartItem = { kind: "item", dishId: "bunCha", name: "Bún chả", unitPriceVnd: 45000 };
  const traDa: CartItem = { kind: "item", dishId: "traDa", name: "Trà đá", unitPriceVnd: 5000 };
  const quay: CartItem = { kind: "item", dishId: "quay", name: "Quẩy", unitPriceVnd: 5000 };

  it("3 bún chả 45k + 2 trà đá 5k + 1 quẩy 5k = 150.000 đ; món giống hệt gộp dòng", () => {
    let cart = add(emptyCart(), bunCha, 2);
    cart = add(cart, traDa, 2);
    cart = add(cart, quay, 1);
    cart = add(cart, bunCha, 1);
    expect(cart.lines.map(lineKey)).toEqual(["item:bunCha", "item:traDa", "item:quay"]);
    expect(cart.lines.map((l) => l.quantity)).toEqual([3, 2, 1]);
    expect(cartPortions(cart)).toBe(6);
    expect(cartTotalVnd(cart)).toBe(150000);
    expect(cartLineName(cart.lines[0])).toBe("Bún chả");
  });

  it("ghi chú từng món: khác ghi chú là dòng riêng", () => {
    let cart = add(emptyCart(), { ...bunCha, note: " Ít bún " }, 1);
    cart = add(cart, bunCha, 1);
    expect(cart.lines.map(lineKey)).toEqual(["item:bunCha#Ít bún", "item:bunCha"]);
  });

  it('"Trong giỏ: N" đếm mọi dòng cùng món/suất, bất kể ghi chú', () => {
    expect(itemPortionsInCart(emptyCart(), bunCha)).toBe(0);
    let cart = add(emptyCart(), bunCha, 1);
    expect(itemPortionsInCart(cart, bunCha)).toBe(1);
    cart = add(cart, { ...bunCha, note: "Ít bún" }, 2);
    cart = add(cart, traDa, 4);
    cart = add(cart, setA, 3);
    expect(itemPortionsInCart(cart, bunCha)).toBe(3);
    expect(itemPortionsInCart(cart, { ...bunCha, note: "khác" })).toBe(3);
    expect(itemPortionsInCart(cart, traDa)).toBe(1 * 4);
    expect(itemPortionsInCart(cart, quay)).toBe(0);
    expect(itemPortionsInCart(cart, setA)).toBe(3);
    expect(itemPortionsInCart(cart, setB)).toBe(0);
  });

  it("COMBO: 1 suất 40k + 2 trà đá = 50.000 đ; tên dòng tự chọn có tiền tố", () => {
    let cart = add(emptyCart(), { ...setA, unitPriceVnd: 40000 }, 1);
    cart = add(cart, traDa, 2);
    expect(cartTotalVnd(cart)).toBe(50000);
    expect(cartLineName(add(emptyCart(), custom, 1).lines[0])).toBe("Suất tự chọn: Cơm, Rau");
  });

  it("món lẻ sai dữ liệu bị bỏ khi đọc", () => {
    const cart = parseCart({
      lines: [
        { ...bunCha, dishId: "../x", quantity: 1 },
        { ...bunCha, name: "", quantity: 1 },
        { ...bunCha, unitPriceVnd: -5, quantity: 1 },
        { ...traDa, quantity: 2 },
      ],
    });
    expect(cart.lines.map(lineKey)).toEqual(["item:traDa"]);
  });

  it("quán ITEM chỉ nhận dòng món lẻ; COMBO nhận mọi dòng; đơn vị đếm", () => {
    expect(isLineAllowed({ kind: "item" }, "ITEM")).toBe(true);
    expect(isLineAllowed({ kind: "set" }, "ITEM")).toBe(false);
    expect(isLineAllowed({ kind: "custom" }, "ITEM")).toBe(false);
    for (const kind of ["item", "set", "custom"] as const) {
      expect(isLineAllowed({ kind }, "COMBO")).toBe(true);
    }
    expect(cartUnit("ITEM")).toBe("món");
    expect(cartUnit("COMBO")).toBe("suất");
  });

  it("cartCountText: suất / món / cả hai", () => {
    const set = { kind: "set", setMealId: "s", name: "S", unitPriceVnd: 1000, quantity: 2 } as const;
    const item = { kind: "item", dishId: "d", name: "Trà đá", unitPriceVnd: 5000, quantity: 1 } as const;
    expect(cartCountText({ ...emptyCart(), lines: [set, item] } as never)).toBe("2 suất, 1 món");
    expect(cartCountText({ ...emptyCart(), lines: [set] } as never)).toBe("2 suất");
    expect(cartCountText({ ...emptyCart(), lines: [item] } as never)).toBe("1 món");
  });

  it("giỏ lưu kèm kiểu bán; đọc đúng kiểu bán thì giữ nguyên", () => {
    const storage = memoryStorage();
    const cart = add(emptyCart(), bunCha, 3);
    saveCart("shop1", cart, storage, "ITEM");
    expect(JSON.parse(storage.data.get("cart:shop1")!)).toMatchObject({ v: CART_STORAGE_VERSION, mode: "ITEM" });
    expect(loadCartForMode("shop1", "ITEM", storage)).toEqual({ cart, cleared: false });
    // Mặc định lưu là COMBO.
    saveCart("shop2", cart, storage);
    expect(JSON.parse(storage.data.get("cart:shop2")!).mode).toBe("COMBO");
  });

  it("đổi kiểu bán: giỏ cũ bị xóa khỏi storage và báo cleared", () => {
    const storage = memoryStorage();
    saveCart("shop1", add(emptyCart(), bunCha, 1), storage, "ITEM");
    expect(loadCartForMode("shop1", "COMBO", storage)).toEqual({ cart: emptyCart(), cleared: true });
    expect(storage.data.has("cart:shop1")).toBe(false);
    // Đọc lại lần sau: không còn gì, không báo nữa.
    expect(loadCartForMode("shop1", "COMBO", storage)).toEqual({ cart: emptyCart(), cleared: false });

    saveCart("shop2", add(emptyCart(), setA, 2), storage, "COMBO");
    expect(loadCartForMode("shop2", "ITEM", storage)).toEqual({ cart: emptyCart(), cleared: true });
    expect(storage.data.has("cart:shop2")).toBe(false);
  });

  it("giỏ lưu trước khi có kiểu bán (không có mode) coi là COMBO", () => {
    const old = JSON.stringify({ v: CART_STORAGE_VERSION, lines: [{ ...setA, quantity: 2 }] });
    const combo = loadCartForMode("shop1", "COMBO", memoryStorage({ "cart:shop1": old }));
    expect(combo.cleared).toBe(false);
    expect(combo.cart.lines.map(lineKey)).toEqual(["set:setA"]);

    const storage = memoryStorage({ "cart:shop1": old });
    expect(loadCartForMode("shop1", "ITEM", storage)).toEqual({ cart: emptyCart(), cleared: true });
    expect(storage.data.has("cart:shop1")).toBe(false);
  });

  it("giỏ ITEM bị sửa tay có dòng suất: xóa và báo", () => {
    const storage = memoryStorage({
      "cart:shop1": JSON.stringify({
        v: CART_STORAGE_VERSION,
        mode: "ITEM",
        lines: [
          { ...bunCha, quantity: 1 },
          { ...setA, quantity: 1 },
        ],
      }),
    });
    expect(loadCartForMode("shop1", "ITEM", storage)).toEqual({ cart: emptyCart(), cleared: true });
  });

  it("giỏ rỗng, hỏng hoặc không có storage: không báo", () => {
    expect(loadCartForMode("shop1", "ITEM", memoryStorage())).toEqual({ cart: emptyCart(), cleared: false });
    expect(loadCartForMode("shop1", "ITEM", memoryStorage({ "cart:shop1": "{hỏng" }))).toEqual({
      cart: emptyCart(),
      cleared: false,
    });
    expect(loadCartForMode("shop1", "ITEM", null)).toEqual({ cart: emptyCart(), cleared: false });
    expect(loadCartForMode("../x", "ITEM", memoryStorage())).toEqual({ cart: emptyCart(), cleared: false });
  });
});

describe("repriceCart: tính lại giá giỏ theo DB", () => {
  type Catalog = Parameters<typeof repriceCart>[1];
  const okDish = { isAvailable: true, isHidden: false, inShop: true };
  function catalog(over: Partial<Catalog> = {}): Catalog {
    return {
      saleMode: "COMBO",
      setMeals: new Map([
        ["setA", { name: "Suất A", priceVnd: 45000, isAvailable: true, isHidden: false, dishes: [okDish] }],
        ["setB", { name: "Suất B", priceVnd: 35000, isAvailable: true, isHidden: false, dishes: [okDish] }],
      ]),
      dishes: new Map([
        ["d1", { name: "Cơm", unitPriceVnd: null, isAvailable: true, isHidden: false }],
        ["d2", { name: "Rau", unitPriceVnd: null, isAvailable: true, isHidden: false }],
        ["tea", { name: "Trà đá", unitPriceVnd: 5000, isAvailable: true, isHidden: false }],
      ]),
      priceTiers: new Map([["t35", 35000]]),
      ...over,
    };
  }
  const tierCustom: CartItem = { ...custom, priceTierId: "t35", unitPriceVnd: 35000 } as CartItem;
  const tea: CartItem = { kind: "item", dishId: "tea", name: "Trà đá", unitPriceVnd: 5000 };
  function build(...items: Array<[CartItem, number]>) {
    let cart = emptyCart();
    for (const [item, q] of items) cart = addToCart(cart, item, q).cart;
    return cart;
  }

  it("giá không đổi: giỏ giữ nguyên, changed = false", () => {
    const cart = build([setA, 1], [tierCustom, 2], [tea, 3]);
    const r = repriceCart(cart, catalog());
    expect(r.changed).toBe(false);
    expect(r.cart).toEqual(cart);
    expect(r.lines.map((l) => l.status)).toEqual(["OK", "OK", "OK"]);
  });

  it("đổi giá: trả giá mới và giá cũ, giỏ mới dùng giá DB; không sửa giỏ cũ", () => {
    const cart = build([setB, 2], [tierCustom, 1], [tea, 1]);
    const snapshot = JSON.stringify(cart);
    const c = catalog();
    (c.setMeals as Map<string, PriceCatalogSetMeal>).set("setB", {
      ...c.setMeals.get("setB")!,
      priceVnd: 40000,
    });
    (c.priceTiers as Map<string, number>).set("t35", 38000);
    (c.dishes as Map<string, PriceCatalogDish>).set("tea", { ...c.dishes.get("tea")!, unitPriceVnd: 7000 });
    const r = repriceCart(cart, c);
    expect(r.changed).toBe(true);
    expect(r.lines).toEqual([
      { key: "set:setB", name: "Suất B", status: "PRICE_CHANGED", oldUnitPriceVnd: 35000, unitPriceVnd: 40000 },
      expect.objectContaining({ status: "PRICE_CHANGED", oldUnitPriceVnd: 35000, unitPriceVnd: 38000 }),
      expect.objectContaining({ key: "item:tea", status: "PRICE_CHANGED", oldUnitPriceVnd: 5000, unitPriceVnd: 7000 }),
    ]);
    expect(r.cart.lines.map((l) => [l.unitPriceVnd, l.quantity])).toEqual([
      [40000, 2],
      [38000, 1],
      [7000, 1],
    ]);
    expect(cartTotalVnd(r.cart)).toBe(80000 + 38000 + 7000);
    expect(JSON.stringify(cart)).toBe(snapshot);
  });

  it("món/suất hết bị bỏ khỏi giỏ với lý do SOLD_OUT (cả suất có món hết)", () => {
    const cart = build([setA, 1], [setB, 1], [tierCustom, 1], [tea, 1]);
    const c = catalog();
    (c.setMeals as Map<string, PriceCatalogSetMeal>).set("setA", { ...c.setMeals.get("setA")!, isAvailable: false });
    (c.setMeals as Map<string, PriceCatalogSetMeal>).set("setB", {
      ...c.setMeals.get("setB")!,
      dishes: [okDish, { ...okDish, isAvailable: false }],
    });
    (c.dishes as Map<string, PriceCatalogDish>).set("d2", { ...c.dishes.get("d2")!, isAvailable: false });
    const r = repriceCart(cart, c);
    expect(r.cart.lines.map((l) => l.kind)).toEqual(["item"]);
    expect(r.lines.slice(0, 3)).toEqual([
      { key: "set:setA", name: "Suất A", status: "REMOVED", reason: "SOLD_OUT" },
      { key: "set:setB", name: "Suất B", status: "REMOVED", reason: "SOLD_OUT" },
      expect.objectContaining({ name: "Suất tự chọn: Cơm, Rau", status: "REMOVED", reason: "SOLD_OUT" }),
    ]);
    expect(removedLineMessage("SOLD_OUT")).toBe("đã hết");
  });

  it("món/suất bị ẩn hoặc không còn trong quán bị bỏ với lý do HIDDEN", () => {
    const cart = build([setA, 1], [setB, 1], [tea, 1], [tierCustom, 1]);
    const c = catalog();
    (c.setMeals as Map<string, PriceCatalogSetMeal>).set("setA", { ...c.setMeals.get("setA")!, isHidden: true });
    (c.setMeals as Map<string, PriceCatalogSetMeal>).delete("setB");
    (c.dishes as Map<string, PriceCatalogDish>).set("tea", { ...c.dishes.get("tea")!, isHidden: true });
    (c.dishes as Map<string, PriceCatalogDish>).set("d1", { ...c.dishes.get("d1")!, isHidden: true });
    const r = repriceCart(cart, c);
    expect(r.cart.lines).toEqual([]);
    expect(r.changed).toBe(true);
    expect(r.lines.map((l) => (l.status === "REMOVED" ? l.reason : l.status))).toEqual([
      "HIDDEN",
      "HIDDEN",
      "HIDDEN",
      "HIDDEN",
    ]);
  });

  it("mất giá: món lẻ hết đơn giá, mức giá bị xóa, suất tự chọn không có mức giá → NO_PRICE", () => {
    const oldCustom: CartItem = { ...custom, dishIds: ["d1"], dishNames: ["Cơm"] } as CartItem;
    const cart = build([tea, 1], [tierCustom, 1], [oldCustom, 1]);
    const c = catalog({ priceTiers: new Map() });
    (c.dishes as Map<string, PriceCatalogDish>).set("tea", { ...c.dishes.get("tea")!, unitPriceVnd: null });
    const r = repriceCart(cart, c);
    expect(r.cart.lines).toEqual([]);
    expect(r.lines.every((l) => l.status === "REMOVED" && l.reason === "NO_PRICE")).toBe(true);
  });

  it("đổi tên được cập nhật vào giỏ; dòng sai kiểu bán của quán bị bỏ", () => {
    const cart = build([setA, 1], [tea, 2]);
    const c = catalog();
    (c.setMeals as Map<string, PriceCatalogSetMeal>).set("setA", { ...c.setMeals.get("setA")!, name: "Suất A mới" });
    const r = repriceCart(cart, c);
    expect(r.changed).toBe(true);
    expect(r.cart.lines[0]).toMatchObject({ name: "Suất A mới", unitPriceVnd: 45000 });
    const itemShop = repriceCart(cart, catalog({ saleMode: "ITEM" }));
    expect(itemShop.cart.lines.map((l) => l.kind)).toEqual(["item"]);
    expect(itemShop.lines[0]).toMatchObject({ status: "REMOVED", reason: "HIDDEN" });
  });
});
