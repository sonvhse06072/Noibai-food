"use client";

import { useActionState } from "react";
import type { MealType } from "@/lib/time";
import { toggleShopMealAction, type MealToggleState } from "./actions";

const LABELS: Record<MealType, string> = { lunch: "trưa", dinner: "tối" };

const initialState: MealToggleState = { error: null, code: null };

export function MealToggle({ meal, isOpen }: { meal: MealType; isOpen: boolean }) {
  const [state, formAction, pending] = useActionState(toggleShopMealAction, initialState);
  const label = `${isOpen ? "Đóng đơn" : "Nhận đơn"} ${LABELS[meal]}`;

  return (
    <form action={formAction} className="min-w-0">
      <input type="hidden" name="meal" value={meal} />
      <input type="hidden" name="intent" value={isOpen ? "close" : "open"} />
      <button
        type="submit"
        disabled={pending}
        className={`min-h-[44px] w-full rounded-lg px-4 text-base font-semibold disabled:opacity-60 ${
          isOpen
            ? "border border-red-300 bg-red-50 text-red-800 hover:bg-red-100"
            : "bg-amber-700 text-white hover:bg-amber-800 active:bg-amber-900"
        }`}
      >
        {label}
      </button>
      {state.error ? (
        <p role="alert" className="mt-1 break-words text-sm text-red-700">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
