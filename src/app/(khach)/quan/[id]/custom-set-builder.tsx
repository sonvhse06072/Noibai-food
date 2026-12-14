"use client";

import { useMemo, useState } from "react";
import { CUSTOM_SET_MAX_DISHES, customSetPriceVnd, type CartItem } from "@/lib/khach/cart";
import { formatPriceVnd } from "@/lib/quan/format";
import { AddToCart } from "./add-to-cart";

export interface BuilderDish {
  id: string;
  name: string;
  priceVnd: number;
}

/** Tự chọn suất: tick các món còn bán; giá suất = tổng giá các món đã tick. */
export function CustomSetBuilder({ shopId, dishes }: { shopId: string; dishes: BuilderDish[] }) {
  const [picked, setPicked] = useState<string[]>([]);
  const selected = useMemo(() => dishes.filter((d) => picked.includes(d.id)), [dishes, picked]);
  const price = customSetPriceVnd(selected);
  const full = picked.length >= CUSTOM_SET_MAX_DISHES;

  const item: CartItem | null =
    selected.length > 0
      ? {
          kind: "custom",
          dishIds: selected.map((d) => d.id),
          dishNames: selected.map((d) => d.name),
          unitPriceVnd: price,
        }
      : null;

  function toggle(id: string, checked: boolean) {
    setPicked((cur) =>
      checked ? (cur.includes(id) ? cur : [...cur, id]) : cur.filter((x) => x !== id),
    );
  }

  if (dishes.length === 0) {
    return <p className="text-sm text-stone-600">Quán chưa có món để tự chọn.</p>;
  }

  return (
    <div className="min-w-0 rounded-2xl border border-stone-200 bg-white p-3" data-testid="custom-set">
      <fieldset className="min-w-0">
        <legend className="text-sm text-stone-700">
          Tick các món muốn có trong một suất (tối đa {CUSTOM_SET_MAX_DISHES} món).
        </legend>
        <ul className="mt-1 space-y-1">
          {dishes.map((dish) => {
            const checked = picked.includes(dish.id);
            return (
              <li key={dish.id} data-builder-dish-id={dish.id}>
                <label className="flex min-h-[44px] min-w-0 cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0 accent-amber-600"
                    checked={checked}
                    disabled={!checked && full}
                    onChange={(e) => toggle(dish.id, e.target.checked)}
                  />
                  <span className="min-w-0 flex-1 break-words text-base text-stone-900">
                    {dish.name}
                  </span>
                  <span className="shrink-0 text-sm font-semibold text-amber-800">
                    {formatPriceVnd(dish.priceVnd)}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <p className="mt-2 flex items-center justify-between gap-2 border-t border-stone-200 pt-2 text-base font-bold text-stone-900">
        <span>Giá suất ({selected.length} món)</span>
        <span data-testid="custom-set-price" className="shrink-0 text-amber-800">
          {formatPriceVnd(price)}
        </span>
      </p>
      <AddToCart
        shopId={shopId}
        item={item}
        label="tự chọn"
        onAdded={() => setPicked([])}
      />
    </div>
  );
}
