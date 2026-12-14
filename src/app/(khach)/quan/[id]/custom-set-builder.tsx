"use client";

import { useId, useMemo, useState } from "react";
import {
  CART_MAX_PORTIONS,
  NOTE_MAX,
  customSetPriceVnd,
  normalizeNote,
  remainingPortions,
  type CartItem,
} from "@/lib/khach/cart";
import { formatPriceVnd } from "@/lib/quan/format";
import { ShopImage } from "../../shop-image";
import { useCart } from "./use-cart";

export interface BuilderDish {
  id: string;
  name: string;
  imageUrl: string | null;
  /** Chỉ dùng tính giá khi quán chưa có mức giá; không hiển thị. */
  priceVnd: number;
}

export interface BuilderPriceTier {
  id: string;
  priceVnd: number;
}

/**
 * Tự chọn suất: lưới card món (ảnh, tên, ô tick; chạm cả card để tick), không
 * giới hạn số món. Thanh dính ở đáy màn hình: số món đã chọn, các mức giá của
 * quán, ghi chú và nút "Thêm suất vào giỏ" (thêm 1 suất) để khách không phải
 * cuộn lên. Quán có mức giá thì bắt buộc chọn một mức; giá suất = giá mức đó.
 * Quán chưa có mức giá thì giá suất = tổng giá các món (server tính lại).
 */
export function CustomSetBuilder({
  shopId,
  dishes,
  priceTiers,
}: {
  shopId: string;
  dishes: BuilderDish[];
  priceTiers: BuilderPriceTier[];
}) {
  const { cart, add } = useCart(shopId);
  const uid = useId();
  const noteId = `${uid}-note`;
  const [picked, setPicked] = useState<string[]>([]);
  const [tierId, setTierId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const selected = useMemo(() => dishes.filter((d) => picked.includes(d.id)), [dishes, picked]);
  const hasTiers = priceTiers.length > 0;
  const tier = priceTiers.find((t) => t.id === tierId) ?? null;
  const room = remainingPortions(cart);

  const item: CartItem | null =
    selected.length === 0 || (hasTiers && !tier)
      ? null
      : {
          kind: "custom",
          dishIds: selected.map((d) => d.id),
          dishNames: selected.map((d) => d.name),
          ...(tier ? { priceTierId: tier.id } : {}),
          unitPriceVnd: tier ? tier.priceVnd : customSetPriceVnd(selected),
        };

  function toggle(id: string, checked: boolean) {
    setPicked((cur) =>
      checked ? (cur.includes(id) ? cur : [...cur, id]) : cur.filter((x) => x !== id),
    );
    setMessage(null);
  }

  function handleAdd() {
    if (!item || room < 1) return;
    const normalized = normalizeNote(note);
    if (!normalized) {
      setMessage({ text: `Ghi chú tối đa ${NOTE_MAX} ký tự.`, error: true });
      return;
    }
    const result = add({ ...item, note: normalized.note }, 1);
    if (result.ok) {
      setMessage({ text: "Đã thêm 1 suất vào giỏ.", error: false });
      setPicked([]);
      setTierId(null);
      setNote("");
    } else if (result.reason === "LIMIT") {
      setMessage({ text: `Giỏ tối đa ${CART_MAX_PORTIONS} suất.`, error: true });
    } else {
      setMessage({ text: "Không thêm được suất này.", error: true });
    }
  }

  if (dishes.length === 0) {
    return <p className="text-sm text-stone-600">Quán chưa có món để tự chọn.</p>;
  }

  let hint: string | null = null;
  if (room === 0) hint = `Giỏ đã đủ ${CART_MAX_PORTIONS} suất.`;
  else if (selected.length === 0) hint = "Chạm vào món để chọn.";
  else if (hasTiers && !tier) hint = "Chọn mức giá cho suất.";

  return (
    <div className="min-w-0" data-testid="custom-set">
      <fieldset className="min-w-0">
        <legend className="text-sm text-stone-700">
          Chạm vào món muốn có trong một suất, chọn bao nhiêu món cũng được.
        </legend>
        <ul className="mt-2 grid min-w-0 grid-cols-2 gap-2">
          {dishes.map((dish) => {
            const checked = picked.includes(dish.id);
            const nameId = `${uid}-dish-${dish.id}`;
            return (
              <li key={dish.id} data-builder-dish-id={dish.id} className="min-w-0">
                <label
                  data-checked={checked ? "true" : "false"}
                  className={`relative block h-full min-h-[44px] cursor-pointer overflow-hidden rounded-xl border-2 bg-white ${
                    checked ? "border-amber-600 ring-2 ring-amber-300" : "border-stone-200"
                  }`}
                >
                  <div aria-hidden="true">
                    <ShopImage
                      src={dish.imageUrl}
                      name={dish.name}
                      className="block aspect-[4/3] w-full"
                    />
                  </div>
                  <input
                    type="checkbox"
                    aria-labelledby={nameId}
                    className="absolute right-2 top-2 h-6 w-6 accent-amber-600"
                    checked={checked}
                    onChange={(e) => toggle(dish.id, e.target.checked)}
                  />
                  <span
                    id={nameId}
                    className="block min-w-0 break-words px-2 py-2 text-sm font-semibold text-stone-900"
                  >
                    {dish.name}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>

      <div
        data-testid="custom-set-bar"
        className="sticky bottom-0 z-20 -mx-4 mt-3 min-w-0 space-y-2 border-t-2 border-amber-300 bg-white px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 shadow-[0_-4px_12px_rgba(0,0,0,0.08)]"
      >
        <div className="flex min-w-0 items-center justify-between gap-2">
          <p className="text-base font-bold text-stone-900" data-testid="custom-set-count">
            Đã chọn {selected.length} món
          </p>
          {!hasTiers && item ? (
            <p data-testid="custom-set-price" className="shrink-0 text-base font-bold text-amber-800">
              {formatPriceVnd(item.unitPriceVnd)}
            </p>
          ) : null}
        </div>
        {hasTiers ? (
          <div role="group" aria-label="Mức giá suất" className="flex min-w-0 flex-wrap gap-2">
            {priceTiers.map((t) => {
              const active = t.id === tierId;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setTierId(active ? null : t.id);
                    setMessage(null);
                  }}
                  className={`min-h-[44px] min-w-[44px] rounded-lg border-2 px-3 text-base font-semibold ${
                    active
                      ? "border-amber-600 bg-amber-600 text-white"
                      : "border-stone-300 bg-white text-stone-900 hover:bg-stone-100"
                  }`}
                >
                  {formatPriceVnd(t.priceVnd)}
                </button>
              );
            })}
          </div>
        ) : null}
        <div className="flex min-w-0 items-center gap-2">
          <label htmlFor={noteId} className="shrink-0 text-sm font-semibold text-stone-700">
            Ghi chú
          </label>
          <input
            id={noteId}
            type="text"
            maxLength={NOTE_MAX}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setMessage(null);
            }}
            placeholder="Vd: ít cơm, không hành"
            className="block min-h-[44px] w-full min-w-0 rounded-lg border border-stone-300 px-3 text-base text-stone-900"
          />
        </div>
        <button
          type="button"
          disabled={!item || room < 1}
          onClick={handleAdd}
          className="min-h-[44px] w-full rounded-xl bg-amber-600 px-3 text-base font-bold text-white hover:bg-amber-700 disabled:opacity-50"
        >
          Thêm suất vào giỏ
        </button>
        {message ? (
          <p
            role={message.error ? "alert" : "status"}
            className={`break-words text-sm ${message.error ? "text-red-700" : "text-emerald-700"}`}
          >
            {message.text}
          </p>
        ) : hint ? (
          <p className="text-xs text-stone-600">{hint}</p>
        ) : null}
      </div>
    </div>
  );
}
