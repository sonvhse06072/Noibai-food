import { describe, expect, it } from "vitest";
import {
  CART_MAX_PORTIONS,
  addToCart,
  cartPortions,
  cartStorageKey,
  cartTotalVnd,
  customSetPriceVnd,
  emptyCart,
  lineKey,
  loadCart,
  parseCart,
  remainingPortions,
  removeLine,
  saveCart,
  setLineQuantity,
  type CartItem,
  type CartStorage,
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
