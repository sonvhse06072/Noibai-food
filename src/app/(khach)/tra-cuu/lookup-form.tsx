"use client";

import { useActionState, useState } from "react";
import type { LookupResult } from "@/lib/khach/lookup";
import { shopRejection } from "@/lib/khach/rejection";
import { formatPriceVnd, formatRetailLine, lineTotalVnd, sharedOrdererName } from "@/lib/quan/format";
import { lookupOrdersAction, type LookupFormState } from "./actions";
import { OrderActions } from "./order-actions";

const initialState: LookupFormState = { phone: "", result: null, deliveryPoints: [] };

export function LookupForm({ maxPortions, nameMax }: { maxPortions: number; nameMax: number }) {
  const [state, formAction, pending] = useActionState(lookupOrdersAction, initialState);
  // Sau khi sửa/hủy: kết quả đọc lại từ server, chỉ dùng cho lần tra cứu hiện tại.
  const [reloaded, setReloaded] = useState<{
    from: LookupFormState;
    result: LookupResult;
    notice: string;
  } | null>(null);
  const current = reloaded?.from === state ? reloaded : null;
  const result = current?.result ?? state.result;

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
          className="min-h-[44px] w-full rounded-xl bg-amber-700 px-4 text-base font-bold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-50"
        >
          {pending ? "Đang tra cứu..." : "Tra cứu"}
        </button>
      </form>

      {result && !result.ok && (
        <p role="alert" data-testid="lookup-error" className="break-words text-base text-red-700">
          {result.message}
        </p>
      )}

      {current?.notice ? (
        <p role="status" data-testid="order-change-notice" className="break-words text-base text-emerald-800">
          {current.notice}
        </p>
      ) : null}

      {result?.ok &&
        (result.orders.length === 0 ? (
          <p data-testid="lookup-empty" className="text-base text-stone-700">
            Hôm nay chưa có đơn nào của số này.
          </p>
        ) : (
          <ul aria-label="Đơn hôm nay" className="space-y-3">
            {result.orders.map((o) => {
              const oneName = sharedOrdererName(o.items);
              return (
              <li
                key={o.code}
                data-testid="lookup-order"
                data-code={o.code}
                className="min-w-0 space-y-1 rounded-2xl border border-stone-200 bg-white p-3"
              >
                <p className="break-words text-base font-bold text-stone-900">{o.shopName}</p>
                <p className="text-sm text-stone-600">
                  {o.mealLabel} · Mã {o.code}
                </p>
                <p data-testid="lookup-status" className="text-base font-semibold text-stone-900">
                  {o.statusLabel}
                </p>
                {shopRejection(o) ? (
                  <p data-testid="lookup-rejected" className="break-words text-sm text-red-700">
                    {shopRejection(o)?.label}
                    {shopRejection(o)?.reason ? (
                      <>
                        {" "}
                        — Lý do: <span data-testid="lookup-reject-reason">{shopRejection(o)?.reason}</span>
                      </>
                    ) : null}
                  </p>
                ) : null}
                {oneName ? (
                  <p data-testid="lookup-orderer" className="break-words text-sm text-stone-800">
                    Người đặt: <strong>{oneName}</strong>
                  </p>
                ) : null}
                <ul className="text-sm text-stone-800">
                  {o.items.map((i, idx) => (
                    <li key={idx} data-testid="lookup-item" className="break-words">
                      {i.retail ? (
                        <span className="flex items-start justify-between gap-2">
                          <span data-testid="lookup-item-retail" className="min-w-0">
                            {formatRetailLine(i.quantity, i.name, i.unitPriceVnd)}
                            {i.ordererName && !oneName ? (
                              <span data-testid="lookup-item-orderer" className="text-stone-600"> · {i.ordererName}</span>
                            ) : null}
                          </span>
                          <span data-testid="lookup-item-total" className="shrink-0 whitespace-nowrap font-semibold tabular-nums">
                            {formatPriceVnd(lineTotalVnd(i.quantity, i.unitPriceVnd))}
                          </span>
                        </span>
                      ) : (
                        <>
                          {i.quantity} × {i.name}
                          {i.ordererName && !oneName ? (
                            <span data-testid="lookup-item-orderer" className="text-stone-600"> — {i.ordererName}</span>
                          ) : null}
                        </>
                      )}
                      {i.note ? (
                        <span data-testid="lookup-item-note" className="block text-xs text-stone-600">
                          Ghi chú: {i.note}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                <p className="text-sm text-stone-700">Giao: {o.deliveryPointName}</p>
                <p data-testid="lookup-total" className="text-base text-stone-900">
                  Tổng:{" "}
                  <span data-testid="lookup-total-amount" className="whitespace-nowrap tabular-nums">
                    {formatPriceVnd(o.totalVnd)}
                  </span>
                </p>
                <OrderActions
                  key={`${o.code}:${o.status}:${o.totalVnd}:${o.deliveryPointId}:${o.items
                    .map((i) => `${i.id}=${i.quantity}/${i.ordererName}/${i.note ?? ""}`)
                    .join(",")}`}
                  order={o}
                  phone={result.phone}
                  deliveryPoints={state.deliveryPoints}
                  maxPortions={maxPortions}
                  nameMax={nameMax}
                  onChanged={(lookup, notice) => setReloaded({ from: state, result: lookup, notice })}
                />
              </li>
              );
            })}
          </ul>
        ))}
    </div>
  );
}
