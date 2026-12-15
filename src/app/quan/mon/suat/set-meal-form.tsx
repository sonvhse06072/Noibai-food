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
  isAvailable: boolean;
}

export interface SetMealFormProps {
  mode: "create" | "edit";
  setMealId?: string;
  /** Chỉ món đang hiện của chính quán (lọc ở server). */
  dishes: SetMealDishOption[];
  /** Các mức giá còn hiệu lực của quán (đồng), tăng dần. */
  priceTiers: number[];
  currentImageUrl?: string | null;
  initialValues?: Partial<SetMealFormValues>;
}

export function SetMealForm({
  mode,
  setMealId,
  dishes,
  priceTiers,
  currentImageUrl,
  initialValues,
}: SetMealFormProps) {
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
                  {!dish.isAvailable ? (
                    <span className="shrink-0 text-right text-xs font-semibold text-red-700">
                      Hết món
                    </span>
                  ) : null}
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
          Giá suất <span className="text-red-600">*</span>
        </label>
        {priceTiers.length === 0 ? (
          <p className="mt-1 text-sm text-stone-600">
            Quán chưa có mức giá nào.{" "}
            <Link href="/quan/mon/gia" className="font-semibold text-amber-800 underline">
              Thêm mức giá
            </Link>{" "}
            trước khi tạo suất.
          </p>
        ) : null}
        <select
          id="set-meal-price"
          name="price"
          required
          key={state.values.price}
          defaultValue={
            priceTiers.some((p) => String(p) === state.values.price) ? state.values.price : ""
          }
          className={inputClass}
        >
          <option value="">Chọn mức giá</option>
          {priceTiers.map((price) => (
            <option key={price} value={String(price)}>
              {formatPriceVnd(price)}
            </option>
          ))}
        </select>
        {state.fieldErrors.priceVnd ? (
          <p className="mt-1 text-sm text-red-700">{state.fieldErrors.priceVnd}</p>
        ) : null}
      </div>

      <div>
        <label htmlFor="set-meal-image" className="text-sm font-medium text-stone-700">
          Ảnh suất
        </label>
        {currentImageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={currentImageUrl}
            alt="Ảnh hiện tại"
            className="mt-1 h-24 w-24 rounded-xl border border-stone-200 object-cover"
          />
        ) : null}
        <input
          id="set-meal-image"
          name="image"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="mt-1 block min-h-[44px] w-full max-w-full text-sm text-stone-700 file:mr-3 file:min-h-[44px] file:rounded-lg file:border-0 file:bg-amber-100 file:px-3 file:font-semibold file:text-amber-900"
        />
        <p className="mt-1 text-xs text-stone-500">
          JPEG, PNG hoặc WebP, tối đa 5 MB.
          {mode === "edit" ? " Để trống để giữ ảnh hiện tại." : " Có thể để trống."}
        </p>
        {state.fieldErrors.image ? (
          <p className="mt-1 text-sm text-red-700">{state.fieldErrors.image}</p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2 pt-2">
        <button
          type="submit"
          disabled={pending}
          className="min-h-[44px] w-full rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-60"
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
