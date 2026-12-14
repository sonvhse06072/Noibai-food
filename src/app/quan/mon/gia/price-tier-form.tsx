"use client";

import { useActionState, useRef, useState } from "react";
import {
  PRICE_TIER_MAX_COUNT,
  PRICE_TIER_MAX_VND,
  PRICE_TIER_MIN_VND,
  PRICE_TIER_STEP_VND,
} from "@/lib/quan/format";
import { savePriceTiersAction, type PriceTierFormState } from "./actions";

const inputClass =
  "block min-h-[44px] w-full min-w-0 rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200";

const vnd = (n: number) => n.toLocaleString("vi-VN");

interface Row {
  key: number;
  value: string;
}

function PriceTierRows({
  initial,
  rowErrors,
  pending,
}: {
  initial: string[];
  rowErrors: PriceTierFormState["rowErrors"];
  pending: boolean;
}) {
  const nextKey = useRef(initial.length);
  const [rows, setRows] = useState<Row[]>(() =>
    (initial.length > 0 ? initial : [""]).map((value, key) => ({ key, value })),
  );
  // Lỗi theo dòng chỉ đúng với danh sách vừa gửi; thêm/xóa dòng thì bỏ.
  const [showRowErrors, setShowRowErrors] = useState(true);

  function addRow() {
    if (rows.length >= PRICE_TIER_MAX_COUNT) return;
    setRows([...rows, { key: nextKey.current++, value: "" }]);
    setShowRowErrors(false);
  }

  function removeRow(key: number) {
    setRows(rows.filter((r) => r.key !== key));
    setShowRowErrors(false);
  }

  function updateRow(key: number, value: string) {
    setRows(rows.map((r) => (r.key === key ? { ...r, value } : r)));
  }

  return (
    <>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-stone-300 p-3 text-sm text-stone-600">
          Chưa có mức giá nào. Nhấn &ldquo;Thêm mức&rdquo;.
        </p>
      ) : (
        <ol aria-label="Danh sách mức giá" className="space-y-3">
          {rows.map((row, index) => {
            const id = `price-tier-${row.key}`;
            const error = showRowErrors ? rowErrors[index] : undefined;
            return (
              <li key={row.key} data-price-tier-row>
                <label htmlFor={id} className="text-sm font-medium text-stone-700">
                  Mức {index + 1}
                </label>
                <div className="mt-1 flex items-center gap-2">
                  <div className="relative min-w-0 flex-1">
                    <input
                      id={id}
                      name="price"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      value={row.value}
                      onChange={(e) => updateRow(row.key, e.target.value)}
                      placeholder="Ví dụ: 35000"
                      aria-invalid={error ? true : undefined}
                      aria-describedby={error ? `${id}-error` : undefined}
                      className={`${inputClass} pr-8`}
                    />
                    <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-stone-500">
                      đ
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeRow(row.key)}
                    disabled={pending}
                    aria-label={`Xóa mức ${index + 1}`}
                    className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-red-200 bg-white px-3 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
                  >
                    Xóa
                  </button>
                </div>
                {error ? (
                  <p id={`${id}-error`} className="mt-1 text-sm text-red-700">
                    {error}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}

      <button
        type="button"
        onClick={addRow}
        disabled={pending || rows.length >= PRICE_TIER_MAX_COUNT}
        className="flex min-h-[44px] w-full items-center justify-center rounded-lg border border-amber-600 bg-white px-4 text-base font-semibold text-amber-800 hover:bg-amber-50 disabled:border-stone-300 disabled:text-stone-400"
      >
        {rows.length >= PRICE_TIER_MAX_COUNT
          ? `Đã đủ ${PRICE_TIER_MAX_COUNT} mức`
          : "Thêm mức"}
      </button>
    </>
  );
}

export function PriceTierForm({ initialValues }: { initialValues: string[] }) {
  const initialState: PriceTierFormState = {
    version: 0,
    error: null,
    success: null,
    rowErrors: {},
    values: initialValues,
  };
  const [state, formAction, pending] = useActionState(savePriceTiersAction, initialState);

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <p className="text-sm text-stone-600">
        Tối đa {PRICE_TIER_MAX_COUNT} mức, mỗi mức từ {vnd(PRICE_TIER_MIN_VND)} đến{" "}
        {vnd(PRICE_TIER_MAX_VND)} đ, là bội số của {vnd(PRICE_TIER_STEP_VND)} đ.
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

      <PriceTierRows
        key={state.version}
        initial={state.values}
        rowErrors={state.rowErrors}
        pending={pending}
      />

      <button
        type="submit"
        disabled={pending}
        className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-amber-600 px-4 text-base font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
      >
        {pending ? "Đang lưu…" : "Lưu mức giá"}
      </button>
    </form>
  );
}
