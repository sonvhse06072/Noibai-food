"use client";

import { useActionState, useState } from "react";
import {
  formatPriceVnd,
  PRICE_TIER_MAX_VND,
  PRICE_TIER_MIN_VND,
  PRICE_TIER_STEP_VND,
} from "@/lib/quan/format";
import {
  createPriceTierAction,
  hidePriceTierAction,
  updatePriceTierAction,
  type AdminPriceTierFormState,
  type HidePriceTierState,
} from "./actions";
import { editTierFieldsKey, editTierSortOrderValue } from "@/lib/admin/price-tier-edit-form";

const inputClass =
  "block min-h-[44px] w-full min-w-0 rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200";

const vnd = (n: number) => n.toLocaleString("vi-VN");

function Alerts({ state }: { state: AdminPriceTierFormState }) {
  return (
    <>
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
    </>
  );
}

function TierFields({
  idPrefix,
  state,
  labelSuffix,
  withPrice = true,
  sortOrderValue,
  fieldsKey,
}: {
  idPrefix: string;
  state: AdminPriceTierFormState;
  labelSuffix: string;
  /** false ở form sửa: giá của mức không đổi được, chỉ đổi thứ tự. */
  withPrice?: boolean;
  /** Giá trị ô thứ tự; mặc định lấy từ `state.values`. */
  sortOrderValue?: string;
  /** Key nạp lại các ô; mặc định là `state.version`. */
  fieldsKey?: string;
}) {
  const priceId = `${idPrefix}-price`;
  const sortId = `${idPrefix}-sort`;
  return (
    <div
      key={fieldsKey ?? state.version}
      className={withPrice ? "grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-2" : "grid gap-2"}
    >
      {withPrice ? (
        <div className="min-w-0">
          <label htmlFor={priceId} className="text-sm font-medium text-stone-700">
            Giá{labelSuffix}
          </label>
          <div className="relative mt-1">
            <input
              id={priceId}
              name="priceVnd"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={state.values.priceVnd}
              placeholder="Ví dụ: 35000"
              aria-invalid={state.fieldErrors.priceVnd ? true : undefined}
              aria-describedby={state.fieldErrors.priceVnd ? `${priceId}-error` : undefined}
              className={`${inputClass} pr-8`}
            />
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-stone-500">
              đ
            </span>
          </div>
          {state.fieldErrors.priceVnd ? (
            <p id={`${priceId}-error`} className="mt-1 text-sm text-red-700">
              {state.fieldErrors.priceVnd}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="min-w-0">
        <label htmlFor={sortId} className="text-sm font-medium text-stone-700">
          Thứ tự{labelSuffix}
        </label>
        <input
          id={sortId}
          name="sortOrder"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          defaultValue={sortOrderValue ?? state.values.sortOrder}
          placeholder="Tự động"
          aria-invalid={state.fieldErrors.sortOrder ? true : undefined}
          aria-describedby={state.fieldErrors.sortOrder ? `${sortId}-error` : undefined}
          className={`${inputClass} mt-1`}
        />
        {state.fieldErrors.sortOrder ? (
          <p id={`${sortId}-error`} className="mt-1 text-sm text-red-700">
            {state.fieldErrors.sortOrder}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function CreatePriceTierForm() {
  const initial: AdminPriceTierFormState = {
    version: 0,
    error: null,
    success: null,
    fieldErrors: {},
    values: { priceVnd: "", sortOrder: "" },
  };
  const [state, formAction, pending] = useActionState(createPriceTierAction, initial);
  return (
    <form action={formAction} className="space-y-3" noValidate aria-label="Thêm mức giá">
      <p className="text-sm text-stone-600">
        Mỗi mức từ {vnd(PRICE_TIER_MIN_VND)} đến {vnd(PRICE_TIER_MAX_VND)} đ, là bội số của{" "}
        {vnd(PRICE_TIER_STEP_VND)} đ. Để trống thứ tự để thêm vào cuối.
      </p>
      <Alerts state={state} />
      <TierFields idPrefix="new-tier" state={state} labelSuffix=" mức mới" />
      <button
        type="submit"
        disabled={pending}
        className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-60"
      >
        {pending ? "Đang lưu…" : "Thêm mức giá"}
      </button>
    </form>
  );
}

function HideTierButton({ tierId, label, shopCount }: { tierId: string; label: string; shopCount: number }) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useActionState<HidePriceTierState, FormData>(
    hidePriceTierAction,
    { error: null },
  );

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        aria-label={`Ẩn mức ${label}`}
        className="min-h-[44px] w-full rounded-lg border border-red-300 bg-red-50 px-3 text-sm font-semibold text-red-800 hover:bg-red-100"
      >
        Ẩn
      </button>
    );
  }

  return (
    <form action={formAction} className="col-span-2 space-y-2">
      <input type="hidden" name="tierId" value={tierId} />
      <p className="text-sm text-red-800">
        Ẩn mức {label}? {shopCount > 0 ? `${shopCount} quán đang dùng sẽ bị bỏ mức này. ` : ""}
        Quán và khách sẽ không dùng được mức này nữa.
      </p>
      {state.error ? (
        <p role="alert" className="text-sm text-red-700">
          {state.error}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setConfirming(false)}
          disabled={pending}
          className="min-h-[44px] rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-800 hover:bg-stone-100"
        >
          Không ẩn
        </button>
        <button
          type="submit"
          disabled={pending}
          aria-label={`Xác nhận ẩn mức ${label}`}
          className="min-h-[44px] rounded-lg bg-red-700 px-3 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60"
        >
          {pending ? "Đang ẩn…" : "Xác nhận ẩn"}
        </button>
      </div>
    </form>
  );
}

export function PriceTierRow({
  tier,
}: {
  tier: { id: string; priceVnd: number; sortOrder: number; shopCount: number };
}) {
  const label = formatPriceVnd(tier.priceVnd);
  const initial: AdminPriceTierFormState = {
    version: 0,
    error: null,
    success: null,
    fieldErrors: {},
    values: { priceVnd: String(tier.priceVnd), sortOrder: String(tier.sortOrder) },
  };
  const [state, formAction, pending] = useActionState(updatePriceTierAction, initial);
  const formId = `edit-tier-${tier.id}`;
  const sortOrderValue = editTierSortOrderValue(state, tier.sortOrder);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-stone-900">{label}</h2>
        <span className="text-sm text-stone-600">{tier.shopCount} quán đang dùng</span>
      </div>
      <form
        id={formId}
        action={formAction}
        className="space-y-3"
        noValidate
        aria-label={`Sửa mức ${label}`}
      >
        <input type="hidden" name="tierId" value={tier.id} />
        <Alerts state={state} />
        <p className="text-sm text-stone-600">
          Giá của mức không sửa được. Muốn đổi giá: thêm mức mới rồi ẩn mức này.
        </p>
        <TierFields
          idPrefix={`tier-${tier.id}`}
          state={state}
          labelSuffix={` mức ${label}`}
          withPrice={false}
          sortOrderValue={sortOrderValue}
          fieldsKey={editTierFieldsKey(state.version, sortOrderValue)}
        />
      </form>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="submit"
          form={formId}
          disabled={pending}
          aria-label={`Lưu mức ${label}`}
          className="min-h-[44px] w-full rounded-lg border border-amber-600 bg-white px-3 text-sm font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-60"
        >
          {pending ? "Đang lưu…" : "Lưu thứ tự"}
        </button>
        <HideTierButton tierId={tier.id} label={label} shopCount={tier.shopCount} />
      </div>
    </div>
  );
}
