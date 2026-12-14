"use client";

import { useActionState } from "react";
import { lookupOrdersAction, type LookupFormState } from "./actions";

const initialState: LookupFormState = { phone: "", result: null };

const vnd = (n: number) => `${n.toLocaleString("vi-VN")} đ`;

export function LookupForm() {
  const [state, formAction, pending] = useActionState(lookupOrdersAction, initialState);
  const { result } = state;

  return (
    <div className="space-y-4">
      <form action={formAction} noValidate className="space-y-2">
        <label htmlFor="sdt" className="block text-sm font-medium text-stone-800">
          Số điện thoại
        </label>
        <input
          id="sdt"
          name="sdt"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          defaultValue={state.phone}
          className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-base"
        />
        <button
          type="submit"
          disabled={pending}
          className="min-h-[44px] w-full rounded-xl bg-stone-900 px-4 text-base font-semibold text-white disabled:opacity-60"
        >
          {pending ? "Đang tra cứu..." : "Tra cứu"}
        </button>
      </form>

      {result && !result.ok && (
        <p role="alert" data-testid="lookup-error" className="break-words text-base text-red-700">
          {result.message}
        </p>
      )}

      {result?.ok &&
        (result.orders.length === 0 ? (
          <p data-testid="lookup-empty" className="text-base text-stone-700">
            Hôm nay chưa có đơn nào của số này.
          </p>
        ) : (
          <ul aria-label="Đơn hôm nay" className="space-y-3">
            {result.orders.map((o) => (
              <li
                key={o.code}
                data-testid="lookup-order"
                className="min-w-0 space-y-1 rounded-2xl border border-stone-200 bg-white p-3"
              >
                <p className="break-words text-base font-bold text-stone-900">{o.shopName}</p>
                <p className="text-sm text-stone-600">
                  {o.mealLabel} · Mã {o.code}
                </p>
                <p data-testid="lookup-status" className="text-base font-semibold text-stone-900">
                  {o.statusLabel}
                </p>
                <ul className="text-sm text-stone-800">
                  {o.items.map((i, idx) => (
                    <li key={idx} className="break-words">
                      {i.quantity} × {i.name}
                    </li>
                  ))}
                </ul>
                <p className="text-base text-stone-900">Tổng: {vnd(o.totalVnd)}</p>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
