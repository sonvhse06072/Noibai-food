"use client";

import { useActionState, useState } from "react";
import { formatPriceVnd, PRICE_TIER_MAX_COUNT } from "@/lib/quan/format";
import { savePriceTiersAction, type PriceTierFormState } from "./actions";

export interface PriceTierOption {
  id: string;
  priceVnd: number;
}

function PriceTierChecks({
  options,
  initialChecked,
  pending,
}: {
  options: PriceTierOption[];
  initialChecked: string[];
  pending: boolean;
}) {
  const [checked, setChecked] = useState<Set<string>>(() => new Set(initialChecked));
  const full = checked.size >= PRICE_TIER_MAX_COUNT;

  function toggle(id: string, on: boolean) {
    const next = new Set(checked);
    if (on) next.add(id);
    else next.delete(id);
    setChecked(next);
  }

  return (
    <fieldset>
      <legend className="text-sm font-medium text-stone-700">
        Đã chọn {checked.size}/{PRICE_TIER_MAX_COUNT} mức
      </legend>
      <ul aria-label="Danh sách mức giá" className="mt-2 grid grid-cols-2 gap-2">
        {options.map((option) => {
          const id = `price-tier-${option.id}`;
          const isChecked = checked.has(option.id);
          return (
            <li key={option.id} data-price-tier-option>
              <label
                htmlFor={id}
                className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-base font-semibold ${
                  isChecked
                    ? "border-amber-600 bg-amber-50 text-amber-900"
                    : "border-stone-300 bg-white text-stone-800"
                }`}
              >
                <input
                  id={id}
                  type="checkbox"
                  name="priceTierId"
                  value={option.id}
                  checked={isChecked}
                  disabled={pending || (!isChecked && full)}
                  onChange={(e) => toggle(option.id, e.target.checked)}
                  className="h-5 w-5 shrink-0 accent-amber-600"
                />
                <span>{formatPriceVnd(option.priceVnd)}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

export function PriceTierForm({
  options,
  initialChecked,
}: {
  options: PriceTierOption[];
  initialChecked: string[];
}) {
  const initialState: PriceTierFormState = {
    version: 0,
    error: null,
    success: null,
    checkedIds: initialChecked,
  };
  const [state, formAction, pending] = useActionState(savePriceTiersAction, initialState);

  if (options.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-stone-300 p-3 text-sm text-stone-600">
        Quản trị viên chưa đặt mức giá chung nào. Vui lòng liên hệ quản trị viên.
      </p>
    );
  }

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <p className="text-sm text-stone-600">
        Tick các mức giá quán bán (tối đa {PRICE_TIER_MAX_COUNT} mức). Danh sách mức do quản trị
        viên đặt.
      </p>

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
          className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800"
        >
          {state.success}
        </div>
      ) : null}

      <PriceTierChecks
        key={state.version}
        options={options}
        initialChecked={state.checkedIds}
        pending={pending}
      />

      <button
        type="submit"
        disabled={pending}
        className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-60"
      >
        {pending ? "Đang lưu…" : "Lưu mức giá"}
      </button>
    </form>
  );
}
