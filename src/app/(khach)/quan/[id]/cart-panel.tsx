"use client";

import Link from "next/link";
import {
  CART_MAX_PORTIONS,
  cartLineName,
  cartCountText,
  cartPortions,
  cartTotalVnd,
  cartUnit,
  lineKey,
  lineTotalVnd,
  removeLine,
  setLineQuantity,
  type CartLine,
  type CartSaleMode,
} from "@/lib/khach/cart";
import { formatPriceVnd, formatRetailLine } from "@/lib/quan/format";
import { QuantityStepper } from "./quantity-stepper";
import { CART_SECTION_ID } from "./sticky-cart-bar";
import { useCart } from "./use-cart";

/** Thông báo giỏ cũ bị xóa vì quán đổi kiểu bán (dùng cả ở màn đặt đơn). */
export function CartClearedNotice() {
  return (
    <p
      role="status"
      data-testid="cart-cleared"
      className="rounded-xl border border-amber-400 bg-amber-100 p-3 text-sm font-semibold text-stone-900"
    >
      Quán vừa đổi cách bán nên giỏ cũ đã được xóa. Vui lòng chọn lại món.
    </p>
  );
}

function lineUnit(line: CartLine): string {
  return line.kind === "item" ? "món" : "suất";
}

/**
 * Giỏ của quán đang xem, kèm tổng tiền. Giá chỉ để xem; server tính lại khi đặt.
 * Giỏ trống thì không hiện khối (trang ngắn hơn); thanh giỏ dính đáy hiện khi
 * đã có món. Giỏ cũ vừa bị xóa thì vẫn hiện khối để báo cho khách.
 */
export function CartPanel({ shopId, mode }: { shopId: string; mode: CartSaleMode }) {
  const { cart, cleared, update } = useCart(shopId, mode);
  const unit = cartUnit(mode);
  const portions = cartPortions(cart);
  const total = cartTotalVnd(cart);

  if (cart.lines.length === 0 && !cleared) return null;

  return (
    <section
      id={CART_SECTION_ID}
      aria-labelledby="khach-gio"
      data-testid="cart"
      data-portions={portions}
      className="min-w-0 scroll-mt-4 space-y-2 rounded-2xl border-2 border-amber-300 bg-amber-50 p-3"
    >
      <h2 id="khach-gio" className="text-lg font-bold text-stone-900">
        Giỏ hàng
      </h2>
      {cleared ? <CartClearedNotice /> : null}
      {cart.lines.length === 0 ? (
        <p className="text-sm text-stone-600">Giỏ đang trống.</p>
      ) : (
        <ul aria-label="Giỏ hàng" className="space-y-2">
          {cart.lines.map((line) => {
            const key = lineKey(line);
            const name = cartLineName(line);
            const u = lineUnit(line);
            const othersMax = CART_MAX_PORTIONS - (portions - line.quantity);
            return (
              <li
                key={key}
                data-cart-line={key}
                data-quantity={line.quantity}
                className="min-w-0 rounded-xl border border-stone-200 bg-white p-2"
              >
                {line.kind === "item" ? (
                  <p data-testid="cart-line-retail" className="min-w-0 break-words text-sm font-semibold text-stone-900">
                    {formatRetailLine(line.quantity, name, line.unitPriceVnd)}
                  </p>
                ) : (
                  <div className="flex min-w-0 items-start justify-between gap-2">
                    <p className="min-w-0 break-words text-sm font-semibold text-stone-900">{name}</p>
                    <p className="shrink-0 whitespace-nowrap text-sm text-stone-700 tabular-nums">
                      {formatPriceVnd(line.unitPriceVnd)}/{u}
                    </p>
                  </div>
                )}
                {line.note ? (
                  <p data-testid="cart-line-note" className="mt-0.5 break-words text-sm text-stone-700">
                    Ghi chú: {line.note}
                  </p>
                ) : null}
                <div className="mt-1 flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <QuantityStepper
                    value={line.quantity}
                    min={1}
                    max={othersMax}
                    onChange={(v) => update((c) => setLineQuantity(c, key, v))}
                    label={`Số ${u} ${name}`}
                    unit={u}
                  />
                  <p data-testid="cart-line-total" className="shrink-0 whitespace-nowrap text-base font-semibold text-amber-800 tabular-nums">
                    {formatPriceVnd(lineTotalVnd(line))}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Xóa ${name}`}
                  onClick={() => update((c) => removeLine(c, key))}
                  className="mt-1 min-h-[44px] min-w-[44px] text-sm font-semibold text-red-700 underline"
                >
                  Xóa
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="flex items-center justify-between gap-2 border-t border-amber-200 pt-2 text-base font-bold text-stone-900">
        <span data-testid="cart-portions">
          {cartCountText(cart)}
        </span>
        <span>
          Tổng: <span data-testid="cart-total" className="whitespace-nowrap tabular-nums">{formatPriceVnd(total)}</span>
        </span>
      </p>
      {cart.lines.length > 0 ? (
        <Link
          href={`/quan/${shopId}/dat-don`}
          className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-amber-700 px-4 text-base font-bold text-white hover:bg-amber-800 active:bg-amber-900"
        >
          Đặt đơn
        </Link>
      ) : null}
      <p className="text-xs text-stone-600">
        Tối đa {CART_MAX_PORTIONS} {unit} mỗi lần đặt. Giá sẽ được tính lại khi gửi đơn.
      </p>
    </section>
  );
}
