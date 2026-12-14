"use client";

import Link from "next/link";
import { useActionState } from "react";
import { formatPriceVnd, SET_MEAL_NAME_MAX } from "@/lib/quan/format";
import {
  createSetMealAction,
  updateSetMealAction,
  type SetMealFormState,
  type SetMealFormValues,
} from "./actions";

const inputClass =
  "mt-1 block min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200";

export interface SetMealDishOption {
  id: string;
  name: string;
  priceVnd: number;
  isAvailable: boolean;
}

export interface SetMealFormProps {
  mode: "create" | "edit";
  setMealId?: string;
  /** Chỉ món đang hiện của chính quán (lọc ở server). */
  dishes: SetMealDishOption[];
  initialValues?: Partial<SetMealFormValues>;
}

export function SetMealForm({ mode, setMealId, dishes, initialValues }: SetMealFormProps) {
  const initialState: SetMealFormState = {
    error: null,
    fieldErrors: {},
    values: {
      name: initialValues?.name ?? "",
      price: initialValues?.price ?? "",
      dishIds: initialValues?.dishIds ?? [],
    },
  };
  const action =
    mode === "edit" && setMealId
      ? updateSetMealAction.bind(null, setMealId)
      : createSetMealAction;
  const [state, formAction, pending] = useActionState(action, initialState);
  const selected = new Set(state.values.dishIds);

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

      <div>
        <label htmlFor="set-meal-name" className="text-sm font-medium text-stone-700">
          Tên suất <span className="text-red-600">*</span>
        </label>
        <input
          id="set-meal-name"
          name="name"
          type="text"
          required
          maxLength={SET_MEAL_NAME_MAX}
          defaultValue={state.values.name}
          placeholder="Ví dụ: Suất cơm gà + canh"
          className={inputClass}
        />
        {state.fieldErrors.name ? (
          <p className="mt-1 text-sm text-red-700">{state.fieldErrors.name}</p>
        ) : null}
      </div>

      <fieldset>
        <legend className="text-sm font-medium text-stone-700">
          Món trong suất <span className="text-red-600">*</span>
        </legend>
        {dishes.length === 0 ? (
          <p className="mt-1 text-sm text-stone-600">
            Quán chưa có món nào. Hãy thêm món trước khi tạo suất.
          </p>
        ) : (
          <ul className="mt-1 space-y-2">
            {dishes.map((dish) => (
              <li key={dish.id}>
                <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg border border-stone-300 bg-white px-3 py-2">
                  <input
                    type="checkbox"
                    name="dishIds"
                    value={dish.id}
                    defaultChecked={selected.has(dish.id)}
                    className="h-5 w-5 shrink-0 accent-amber-600"
                  />
                  <span className="min-w-0 flex-1 break-words text-base text-stone-900">
                    {dish.name}
                  </span>
                  <span className="shrink-0 text-right text-xs text-stone-600">
                    {formatPriceVnd(dish.priceVnd)}
                    {!dish.isAvailable ? (
                      <span className="block font-semibold text-red-700">Hết món</span>
                    ) : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {state.fieldErrors.dishIds ? (
          <p className="mt-1 text-sm text-red-700">{state.fieldErrors.dishIds}</p>
        ) : null}
      </fieldset>

      <div>
        <label htmlFor="set-meal-price" className="text-sm font-medium text-stone-700">
          Giá suất (đồng) <span className="text-red-600">*</span>
        </label>
        <input
          id="set-meal-price"
          name="price"
          type="text"
          inputMode="numeric"
          required
          defaultValue={state.values.price}
          placeholder="Ví dụ: 55000"
          className={inputClass}
        />
        {state.fieldErrors.priceVnd ? (
          <p className="mt-1 text-sm text-red-700">{state.fieldErrors.priceVnd}</p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2 pt-2">
        <button
          type="submit"
          disabled={pending}
          className="min-h-[44px] w-full rounded-lg bg-amber-600 px-4 text-base font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
        >
          {pending ? "Đang lưu..." : mode === "create" ? "Tạo suất" : "Lưu thay đổi"}
        </button>
        <Link
          href="/quan/mon/suat"
          className="flex min-h-[44px] w-full items-center justify-center rounded-lg border border-stone-300 bg-white px-4 text-base font-semibold text-stone-800 hover:bg-stone-100"
        >
          Hủy
        </Link>
      </div>
    </form>
  );
}
