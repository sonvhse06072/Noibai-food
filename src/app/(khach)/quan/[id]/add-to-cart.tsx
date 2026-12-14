"use client";

import { useState } from "react";
import { CART_MAX_PORTIONS, remainingPortions, type CartItem } from "@/lib/khach/cart";
import { QuantityStepper } from "./quantity-stepper";
import { useCart } from "./use-cart";

/**
 * Chọn số suất (nút −/+) rồi bấm "Thêm vào giỏ". Bắt đầu từ 0: bấm + n lần
 * thì thêm đúng n suất giống nhau. `item` null thì chưa thêm được (vd suất tự
 * chọn chưa tick món).
 */
export function AddToCart({
  shopId,
  item,
  label,
  onAdded,
}: {
  shopId: string;
  item: CartItem | null;
  /** Tên suất, dùng cho nhãn trình đọc màn hình. */
  label: string;
  onAdded?: () => void;
}) {
  const { cart, add } = useCart(shopId);
  const [quantity, setQuantity] = useState(0);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const room = remainingPortions(cart);
  const max = Math.max(0, Math.min(CART_MAX_PORTIONS, room));
  const shown = Math.min(quantity, max);

  function handleAdd() {
    if (!item || shown < 1) return;
    const result = add(item, shown);
    if (result.ok) {
      setMessage({ text: `Đã thêm ${shown} suất vào giỏ.`, error: false });
      setQuantity(0);
      onAdded?.();
    } else if (result.reason === "LIMIT") {
      setMessage({ text: `Giỏ tối đa ${CART_MAX_PORTIONS} suất.`, error: true });
    } else {
      setMessage({ text: "Không thêm được suất này.", error: true });
    }
  }

  return (
    <div className="mt-2 min-w-0">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <QuantityStepper
          value={shown}
          min={0}
          max={max}
          onChange={(v) => {
            setQuantity(v);
            setMessage(null);
          }}
          label={`Số suất ${label}`}
        />
        <button
          type="button"
          disabled={!item || shown < 1}
          onClick={handleAdd}
          className="min-h-[44px] flex-1 rounded-lg bg-amber-600 px-3 text-base font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
        >
          Thêm vào giỏ
        </button>
      </div>
      {room === 0 ? (
        <p className="mt-1 text-xs font-semibold text-stone-600">
          Giỏ đã đủ {CART_MAX_PORTIONS} suất.
        </p>
      ) : null}
      {message ? (
        <p
          role={message.error ? "alert" : "status"}
          className={`mt-1 break-words text-sm ${message.error ? "text-red-700" : "text-emerald-700"}`}
        >
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
