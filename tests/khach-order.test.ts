import { describe, expect, it } from "vitest";
import { addToCart, emptyCart } from "@/lib/khach/cart";
import { checkCartPrices, type CartPricesDb } from "@/lib/khach/cart-prices";
import {
  cartToOrderLines,
  SUGGEST_MIN_DIGITS,
  unavailableItemsMessage,
} from "@/lib/khach/order";
import { MIN_SUGGEST_DIGITS } from "@/lib/order/phone-suggest";

describe("màn đặt đơn: phần thuần", () => {
  it("giỏ thành dòng đơn chỉ gồm id và số lượng (không gửi giá)", () => {
    let cart = emptyCart();
    cart = addToCart(cart, { kind: "set", setMealId: "s1", name: "Suất 1", unitPriceVnd: 30000 }, 2).cart;
    cart = addToCart(
      cart,
      { kind: "custom", dishIds: ["d2", "d1"], dishNames: ["B", "A"], unitPriceVnd: 1 },
      3,
    ).cart;
    expect(cartToOrderLines(cart)).toEqual([
      { setMealId: "s1", quantity: 2 },
      { dishIds: ["d1", "d2"], quantity: 3 },
    ]);
    expect(cartToOrderLines(emptyCart())).toEqual([]);
  });

  it("gửi kèm mức giá của suất tự chọn và ghi chú (nếu có), không gửi giá", () => {
    let cart = emptyCart();
    cart = addToCart(
      cart,
      { kind: "set", setMealId: "s1", name: "Suất 1", unitPriceVnd: 30000, note: "Ít cơm" },
      1,
    ).cart;
    cart = addToCart(
      cart,
      { kind: "custom", dishIds: ["d1"], dishNames: ["A"], priceTierId: "t1", unitPriceVnd: 35000, note: "Cay" },
      2,
    ).cart;
    expect(cartToOrderLines(cart)).toEqual([
      { setMealId: "s1", quantity: 1, note: "Ít cơm" },
      { dishIds: ["d1"], priceTierId: "t1", quantity: 2, note: "Cay" },
    ]);
  });

  it("món lẻ gửi dishId, số lượng và ghi chú (không gửi giá, tên)", () => {
    let cart = emptyCart();
    cart = addToCart(cart, { kind: "item", dishId: "bunCha", name: "Bún chả", unitPriceVnd: 45000 }, 3).cart;
    cart = addToCart(
      cart,
      { kind: "item", dishId: "traDa", name: "Trà đá", unitPriceVnd: 5000, note: "Ít đá" },
      2,
    ).cart;
    cart = addToCart(cart, { kind: "set", setMealId: "s1", name: "Suất 1", unitPriceVnd: 40000 }, 1).cart;
    expect(cartToOrderLines(cart)).toEqual([
      { dishId: "bunCha", quantity: 3 },
      { dishId: "traDa", quantity: 2, note: "Ít đá" },
      { setMealId: "s1", quantity: 1 },
    ]);
  });

  it("thông báo món hết kèm tên món", () => {
    expect(unavailableItemsMessage(["Gà luộc", "Suất canh"])).toContain("Gà luộc, Suất canh");
    expect(unavailableItemsMessage([])).toMatch(/hết/);
  });

  it("ngưỡng gợi ý ở client khớp server", () => {
    expect(SUGGEST_MIN_DIGITS).toBe(MIN_SUGGEST_DIGITS);
  });
});

describe("checkCartPrices: đọc giá từ DB (chỉ đọc)", () => {
  function fakeDb(shop: { saleMode: "COMBO" | "ITEM" } | null) {
    const calls: Record<string, unknown[]> = { setMeal: [], dish: [], shopPriceTier: [] };
    const db = {
      shop: { findFirst: async () => shop },
      setMeal: {
        findMany: async (args: unknown) => {
          calls.setMeal.push(args);
          return [
            {
              id: "s1",
              name: "Suất 1",
              priceVnd: 40000,
              isAvailable: true,
              isHidden: false,
              items: [{ dish: { isAvailable: true, isHidden: false, shopId: "shop1" } }],
            },
          ];
        },
      },
      dish: {
        findMany: async (args: unknown) => {
          calls.dish.push(args);
          return [{ id: "d1", name: "Cơm", unitPriceVnd: null, isAvailable: false, isHidden: false }];
        },
      },
      shopPriceTier: {
        findMany: async (args: unknown) => {
          calls.shopPriceTier.push(args);
          return [{ id: "t1", priceVnd: 35000 }];
        },
      },
    };
    return { db: db as unknown as CartPricesDb, calls };
  }
  const raw = {
    lines: [
      { kind: "set", setMealId: "s1", name: "Suất 1", unitPriceVnd: 35000, quantity: 2 },
      { kind: "custom", dishIds: ["d1"], dishNames: ["Cơm"], priceTierId: "t1", unitPriceVnd: 35000, quantity: 1 },
    ],
  };

  it("lọc theo quán và mức giá chưa xóa; trả giá mới và dòng bị bỏ", async () => {
    const { db, calls } = fakeDb({ saleMode: "COMBO" });
    const r = await checkCartPrices("shop1", raw, db);
    expect(r?.lines).toEqual([
      { key: "set:s1", name: "Suất 1", status: "PRICE_CHANGED", oldUnitPriceVnd: 35000, unitPriceVnd: 40000 },
      { key: "custom:d1@t1", name: "Suất tự chọn: Cơm", status: "REMOVED", reason: "SOLD_OUT" },
    ]);
    expect(r?.cart.lines).toEqual([expect.objectContaining({ setMealId: "s1", unitPriceVnd: 40000, quantity: 2 })]);
    expect(calls.setMeal[0]).toMatchObject({ where: { shopId: "shop1" } });
    expect(calls.dish[0]).toMatchObject({ where: { shopId: "shop1" } });
    expect(calls.shopPriceTier[0]).toMatchObject({ where: { shopId: "shop1", deletedAt: null } });
  });

  it("quán không tồn tại/bị khóa hoặc id sai: null", async () => {
    expect(await checkCartPrices("shop1", raw, fakeDb(null).db)).toBeNull();
    expect(await checkCartPrices("bad id!", raw, fakeDb({ saleMode: "COMBO" }).db)).toBeNull();
  });
});
