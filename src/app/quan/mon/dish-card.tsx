"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { formatPriceVnd } from "@/lib/quan/format";
import { hideDishAction, setDishAvailabilityAction } from "./actions";

export interface DishCardData {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  isAvailable: boolean;
  unitPriceVnd: number | null;
  /** Quán ITEM: món chưa có đơn giá được đánh dấu để người bán bổ sung. */
  unitPriceRequired?: boolean;
}

const buttonBase =
  "flex min-h-[44px] w-full items-center justify-center rounded-lg border px-2 text-sm font-semibold disabled:opacity-60";

export function DishCard({ dish }: { dish: DishCardData }) {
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
      className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm"
    >
      <div className="relative aspect-square w-full bg-stone-100">
        {dish.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={dish.imageUrl}
            alt={dish.name}
            className={`h-full w-full object-cover ${available ? "" : "opacity-50 grayscale"}`}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-3xl font-bold text-stone-400">
            {dish.name.trim().charAt(0).toUpperCase() || "M"}
          </div>
        )}
        {!available ? (
          <span className="absolute left-2 top-2 rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">
            Hết món
          </span>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-2">
        <h3 className="break-words text-sm font-bold text-stone-900">{dish.name}</h3>
        {dish.unitPriceVnd !== null ? (
          <p data-testid="dish-unit-price" className="text-sm font-semibold text-amber-800">
            {formatPriceVnd(dish.unitPriceVnd)}
          </p>
        ) : dish.unitPriceRequired ? (
          <p className="text-xs font-semibold text-red-700">Chưa có đơn giá</p>
        ) : null}
        {dish.description ? (
          <p className="line-clamp-2 break-words text-xs text-stone-600">{dish.description}</p>
        ) : null}
        {error ? (
          <p role="alert" className="text-xs text-red-700">
            {error}
          </p>
        ) : null}
        <div className="mt-auto flex flex-col gap-2 pt-1">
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
          <form action={hideDishAction}>
            <input type="hidden" name="dishId" value={dish.id} />
            <button
              type="submit"
              className={`${buttonBase} border-stone-300 bg-stone-100 text-stone-700 hover:bg-stone-200`}
            >
              Ẩn món
            </button>
          </form>
        </div>
      </div>
    </li>
  );
}
