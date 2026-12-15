"use client";

import { useActionState } from "react";
import { MEAL_LABELS } from "@/lib/admin/meal-windows-labels";
import type { MealWindows } from "@/lib/time";
import { saveMealWindowsAction, type MealWindowFormState } from "./actions";

const inputClass =
  "mt-1 block min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200";

export function MealWindowForm({ initial }: { initial: MealWindows }) {
  const initialState: MealWindowFormState = {
    error: null,
    success: false,
    fieldErrors: {},
    values: initial,
  };
  const [state, formAction, pending] = useActionState(
    saveMealWindowsAction,
    initialState,
  );

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {state.error ? (
        <div
          role="alert"
          className="break-words rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {state.error}
        </div>
      ) : null}
      {state.success ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
        >
          Đã lưu khung giờ.
        </div>
      ) : null}

      {(["lunch", "dinner"] as const).map((meal) => {
        const prefix = meal;
        return (
          <fieldset
            key={meal}
            className="rounded-xl border border-stone-200 bg-stone-50 p-3"
          >
            <legend className="px-1 text-base font-semibold text-stone-900">
              {MEAL_LABELS[meal]}
            </legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor={`${prefix}-start`}
                  className="text-sm font-medium text-stone-700"
                >
                  Giờ bắt đầu {MEAL_LABELS[meal].toLowerCase()}
                </label>
                <input
                  id={`${prefix}-start`}
                  name={`${prefix}Start`}
                  type="time"
                  defaultValue={state.values[meal].start}
                  className={inputClass}
                />
              </div>
              <div>
                <label
                  htmlFor={`${prefix}-end`}
                  className="text-sm font-medium text-stone-700"
                >
                  Giờ kết thúc {MEAL_LABELS[meal].toLowerCase()}
                </label>
                <input
                  id={`${prefix}-end`}
                  name={`${prefix}End`}
                  type="time"
                  defaultValue={state.values[meal].end}
                  className={inputClass}
                />
              </div>
            </div>
            {state.fieldErrors[meal] ? (
              <p className="mt-2 text-sm text-red-700">
                {state.fieldErrors[meal]}
              </p>
            ) : null}
          </fieldset>
        );
      })}

      <button
        type="submit"
        disabled={pending}
        className="min-h-[44px] w-full rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-60 sm:w-auto sm:min-w-[180px]"
      >
        {pending ? "Đang lưu..." : "Lưu khung giờ"}
      </button>
    </form>
  );
}
