"use client";

import { useId, useState } from "react";
import {
  CART_MAX_PORTIONS,
  NOTE_MAX,
  normalizeNote,
  remainingPortions,
  type CartItem,
  type CartSaleMode,
} from "@/lib/khach/cart";
import { QuantityStepper } from "./quantity-stepper";
import { useCart } from "./use-cart";

/**
 * Chọn số suất/món (nút −/+) rồi bấm "Thêm vào giỏ". Bắt đầu từ 0: bấm + n lần
 * thì thêm đúng n suất giống nhau. `item` null thì chưa thêm được (vd suất tự
 * chọn chưa tick món). `withNote` thì có ô ghi chú (≤200 ký tự) cho suất.
 */
export function AddToCart({
  shopId,
  mode,
  unit = "suất",
  notePlaceholder = "Vd: ít cơm, không hành",
  item,
  label,
  onAdded,
  withNote = false,
}: {
  shopId: string;
  /** Kiểu bán của quán (giỏ lưu kèm kiểu bán). */
  mode: CartSaleMode;
  /** Đơn vị hiện trên nút và thông báo: "suất" hoặc "món". */
  unit?: string;
  notePlaceholder?: string;
  item: CartItem | null;
  /** Tên suất, dùng cho nhãn trình đọc màn hình. */
  label: string;
  onAdded?: () => void;
  /** Hiện ô ghi chú; ghi chú được gắn vào suất khi thêm vào giỏ. */
  withNote?: boolean;
}) {
  const { cart, add } = useCart(shopId, mode);
  const noteId = useId();
  const [quantity, setQuantity] = useState(0);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const room = remainingPortions(cart);
  const max = Math.max(0, Math.min(CART_MAX_PORTIONS, room));
  const shown = Math.min(quantity, max);

  function handleAdd() {
    if (!item || shown < 1) return;
    const normalized = withNote ? normalizeNote(note) : {};
    if (!normalized) {
      setMessage({ text: `Ghi chú tối đa ${NOTE_MAX} ký tự.`, error: true });
      return;
    }
    const result = add(withNote ? { ...item, note: normalized.note } : item, shown);
    if (result.ok) {
      setMessage({ text: `Đã thêm ${shown} ${unit} vào giỏ.`, error: false });
      setQuantity(0);
      setNote("");
      onAdded?.();
    } else if (result.reason === "LIMIT") {
      setMessage({ text: `Giỏ tối đa ${CART_MAX_PORTIONS} ${unit}.`, error: true });
    } else {
      setMessage({ text: `Không thêm được ${unit} này.`, error: true });
    }
  }

  return (
    <div className="mt-2 min-w-0">
      {withNote ? (
        <div className="mb-2 min-w-0">
          <label htmlFor={noteId} className="block text-sm font-semibold text-stone-700">
            Ghi chú
          </label>
          <textarea
            id={noteId}
            rows={2}
            maxLength={NOTE_MAX}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setMessage(null);
            }}
            placeholder={notePlaceholder}
            className="mt-1 block w-full min-w-0 resize-y rounded-lg border border-stone-300 px-3 py-2 text-base text-stone-900"
          />
          <p className="mt-0.5 text-right text-xs text-stone-500">
            {note.length}/{NOTE_MAX}
          </p>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <QuantityStepper
          value={shown}
          min={0}
          max={max}
          onChange={(v) => {
            setQuantity(v);
            setMessage(null);
          }}
          label={`Số ${unit} ${label}`}
          unit={unit}
        />
        <button
          type="button"
          disabled={!item || shown < 1}
          onClick={handleAdd}
          className="min-h-[44px] flex-1 rounded-lg bg-amber-700 px-3 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-50"
        >
          Thêm vào giỏ
        </button>
      </div>
      {room === 0 ? (
        <p className="mt-1 text-xs font-semibold text-stone-600">
          Giỏ đã đủ {CART_MAX_PORTIONS} {unit}.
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
