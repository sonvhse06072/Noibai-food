"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { formatPriceVnd } from "@/lib/quan/format";
import { hideDishAction, setDishAvailabilityAction, unhideDishAction } from "./actions";

export interface DishCardData {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  isAvailable: boolean;
  unitPriceVnd: number | null;
  /** Đã ẩn với khách: quán vẫn thấy (cuối danh sách), có nút "Hiện lại". */
  isHidden?: boolean;
  /** Quán ITEM: món chưa có đơn giá được đánh dấu để người bán bổ sung. */
  unitPriceRequired?: boolean;
}

const buttonBase =
  "flex min-h-[44px] w-full min-w-0 items-center justify-center whitespace-nowrap rounded-lg border px-1 text-sm font-semibold disabled:opacity-60";

export function DishCard({ dish }: { dish: DishCardData }) {
  const hidden = dish.isHidden === true;
  const [available, setAvailable] = useState(dish.isAvailable);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggleAvailability() {
    const next = !available;
    setAvailable(next); // đổi ngay trên màn hình, server xác nhận sau
    setError(null);
    startTransition(async () => {
      try {
        const result = await setDishAvailabilityAction(dish.id, next);
        if (result.ok) {
          setAvailable(result.isAvailable);
        } else {
          setAvailable(!next);
          setError(result.message);
        }
      } catch {
        setAvailable(!next);
        setError("Không lưu được, vui lòng thử lại.");
      }
    });
  }

  return (
    <li
      data-dish-id={dish.id}
      data-available={available ? "true" : "false"}
      data-hidden={hidden ? "true" : "false"}
      className={`flex min-w-0 flex-col gap-2 rounded-2xl border p-2 ${
        hidden ? "border-dashed border-stone-300 bg-stone-100" : "border-stone-200 bg-white shadow-sm"
      }`}
    >
      <div className="flex min-w-0 items-start gap-3">
        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-stone-100">
          {dish.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={dish.imageUrl}
              alt={dish.name}
              width={64}
              height={64}
              loading="lazy"
              decoding="async"
              className={`h-full w-full object-cover ${available && !hidden ? "" : "opacity-50 grayscale"}`}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-2xl font-bold text-stone-400">
              {dish.name.trim().charAt(0).toUpperCase() || "M"}
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className="break-words text-base font-bold text-stone-900">{dish.name}</h3>
          {hidden ? (
            <span className="self-start rounded-full bg-stone-700 px-2 py-0.5 text-xs font-semibold text-white">
              Đã ẩn – khách không thấy
            </span>
          ) : null}
          {dish.unitPriceVnd !== null ? (
            <p data-testid="dish-unit-price" className="text-sm font-semibold text-amber-800">
              {formatPriceVnd(dish.unitPriceVnd)}
            </p>
          ) : dish.unitPriceRequired ? (
            <p className="text-xs font-semibold text-red-700">Chưa có đơn giá</p>
          ) : null}
          {!available ? (
            <span className="self-start rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">
              Hết món
            </span>
          ) : null}
          {dish.description ? (
            <p className="line-clamp-2 break-words text-xs text-stone-600">{dish.description}</p>
          ) : null}
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      ) : null}
      <div data-testid="dish-actions" className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={toggleAvailability}
          disabled={pending}
          aria-pressed={!available}
          className={`${buttonBase} ${
            available
              ? "border-red-300 bg-red-50 text-red-800 hover:bg-red-100"
              : "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
          }`}
        >
          {available ? "Báo hết" : "Làm đầy"}
        </button>
        <Link
          href={`/quan/mon/${dish.id}/sua`}
          className={`${buttonBase} border-stone-300 bg-white text-stone-800 hover:bg-stone-100`}
        >
          Sửa
        </Link>
        {hidden ? (
          <form action={unhideDishAction} className="min-w-0">
            <input type="hidden" name="dishId" value={dish.id} />
            <button
              type="submit"
              className={`${buttonBase} border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}
            >
              Hiện lại
            </button>
          </form>
        ) : (
          <form action={hideDishAction} className="min-w-0">
            <input type="hidden" name="dishId" value={dish.id} />
            <button
              type="submit"
              className={`${buttonBase} border-stone-300 bg-stone-100 text-stone-700 hover:bg-stone-200`}
            >
              Ẩn với khách
            </button>
          </form>
        )}
      </div>
    </li>
  );
}
