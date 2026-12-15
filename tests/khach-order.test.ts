import { describe, expect, it } from "vitest";
import { addToCart, emptyCart } from "@/lib/khach/cart";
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
