"use client";

import { useEffect, useState } from "react";
import {
  cartPortions,
  cartTotalVnd,
  cartUnit,
  type CartSaleMode,
} from "@/lib/khach/cart";
import { formatPriceVnd } from "@/lib/quan/format";
import { useCart } from "./use-cart";

/** id của khối giỏ (CartPanel), để thanh dính cuộn tới. */
export const CART_SECTION_ID = "gio-hang";
/** Khối tự chọn suất (CustomSetBuilder) có thanh dính riêng. */
const CUSTOM_SET_SELECTOR = '[data-testid="custom-set"]';

/**
 * Thanh giỏ dính đáy màn hình: "6 món · 150.000 đ" + nút "Xem giỏ" cuộn tới
 * khối giỏ. Ẩn khi giỏ trống, khi khối giỏ đã nằm trong màn hình và khi khối
 * tự chọn suất đang hiện (khối đó có thanh dính riêng). Nút "Đặt đơn" vẫn ở
 * trong khối giỏ. Khi giỏ có món, thêm đệm cuối trang để thanh không che nội
 * dung.
 */
export function StickyCartBar({ shopId, mode }: { shopId: string; mode: CartSaleMode }) {
  const { cart } = useCart(shopId, mode);
  const portions = cartPortions(cart);
  const hasLines = cart.lines.length > 0;
  const [cartInView, setCartInView] = useState(false);
  const [customSetInView, setCustomSetInView] = useState(false);

  // Khối giỏ chỉ có trong trang khi giỏ có món: gắn lại observer khi giỏ đổi trống/có món.
  useEffect(() => {
    if (!hasLines) return;
    const targets: Array<[Element | null, (v: boolean) => void]> = [
      [document.getElementById(CART_SECTION_ID), setCartInView],
      [document.querySelector(CUSTOM_SET_SELECTOR), setCustomSetInView],
    ];
    const observers = targets.flatMap(([el, set]) => {
      if (!el) return [];
      const io = new IntersectionObserver((entries) => {
        const last = entries[entries.length - 1];
        if (last) set(last.isIntersecting);
      });
      io.observe(el);
      return [io];
    });
    return () => observers.forEach((io) => io.disconnect());
  }, [hasLines]);

  if (!hasLines) return null;
  const hidden = cartInView || customSetInView;

  function showCart() {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    document
      .getElementById(CART_SECTION_ID)
      ?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
  }

  return (
    <>
      {/* Đệm cuối trang bằng chiều cao thanh, để thanh không che nội dung cuối. */}
      <div aria-hidden="true" data-testid="sticky-cart-spacer" className="h-16" />
      {hidden ? null : (
        <div
          data-testid="sticky-cart-bar"
          className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-amber-300 bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_12px_rgba(0,0,0,0.08)]"
        >
          <div className="mx-auto flex w-full max-w-md min-w-0 items-center justify-between gap-3 px-4 py-2">
            <p
              data-testid="sticky-cart-summary"
              className="min-w-0 break-words text-base font-bold text-stone-900"
            >
              {portions} {cartUnit(mode)} · {formatPriceVnd(cartTotalVnd(cart))}
            </p>
            <button
              type="button"
              onClick={showCart}
              className="min-h-[44px] min-w-[44px] shrink-0 rounded-xl bg-amber-700 px-4 text-base font-bold text-white hover:bg-amber-800 active:bg-amber-900"
            >
              Xem giỏ
            </button>
          </div>
        </div>
      )}
    </>
  );
}
