"use client";

import { useState } from "react";
import {
  CART_MAX_PORTIONS,
  NOTE_MAX,
  itemPortionsInCart,
  normalizeNote,
  remainingPortions,
  type CartItem,
  type CartSaleMode,
} from "@/lib/khach/cart";
import { CollapsibleNote } from "./collapsible-note";
import { QuantityStepper } from "./quantity-stepper";
import { useCart } from "./use-cart";

/**
 * Chọn số suất/món (nút −/+) rồi bấm "Thêm vào giỏ". Bắt đầu từ 1: bấm ngay
 * "Thêm vào giỏ" là thêm 1; thêm xong số lượng về 1 và card hiện "Trong giỏ: N".
 * `item` null thì chưa thêm được. `withNote` thì có nút "+ Ghi chú" (≤200 ký tự).
 * `compact`: dùng trong card dạng lưới 2 cột (ảnh | thông tin) — ghi chú nằm ở
 * cột thông tin dưới mô tả, hàng −/+ và "Thêm vào giỏ" trải hết chiều ngang.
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
  compact = false,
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
  /** Card lưới 2 cột: các phần con xếp thẳng vào lưới của card (xem mô tả). */
  compact?: boolean;
}) {
  const { cart, add } = useCart(shopId, mode);
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState("");
  // Đổi key sau mỗi lần thêm để ô ghi chú thu gọn lại.
  const [noteKey, setNoteKey] = useState(0);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const room = remainingPortions(cart);
  const max = Math.max(0, Math.min(CART_MAX_PORTIONS, room));
  const shown = Math.min(quantity, max);
  const inCart = item ? itemPortionsInCart(cart, item) : 0;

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
      setQuantity(1);
      setNote("");
      setNoteKey((k) => k + 1);
      onAdded?.();
    } else if (result.reason === "LIMIT") {
      setMessage({ text: `Giỏ tối đa ${CART_MAX_PORTIONS} ${unit}.`, error: true });
    } else {
      setMessage({ text: `Không thêm được ${unit} này.`, error: true });
    }
  }

  const full = compact ? "col-span-2" : "";
  return (
    <div className={compact ? "contents" : "mt-2 min-w-0"}>
      {withNote ? (
        <div className={compact ? "col-start-2 min-w-0" : "mb-1 min-w-0"}>
          <CollapsibleNote
            key={noteKey}
            value={note}
            placeholder={notePlaceholder}
            onChange={(v) => {
              setNote(v);
              setMessage(null);
            }}
          />
        </div>
      ) : null}
      <div className={`flex min-w-0 flex-wrap items-center gap-2 ${compact ? "col-span-2 mt-2" : ""}`}>
        <QuantityStepper
          value={shown}
          min={max > 0 ? 1 : 0}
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
      {inCart > 0 ? (
        <p data-testid="in-cart" className={`mt-1 text-sm font-semibold text-emerald-800 ${full}`}>
          Trong giỏ: {inCart}
        </p>
      ) : null}
      {room === 0 ? (
        <p className={`mt-1 text-xs font-semibold text-stone-600 ${full}`}>
          Giỏ đã đủ {CART_MAX_PORTIONS} {unit}.
        </p>
      ) : null}
      {message ? (
        <p
          role={message.error ? "alert" : "status"}
          className={`mt-1 break-words text-sm ${full} ${message.error ? "text-red-700" : "text-emerald-700"}`}
        >
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
