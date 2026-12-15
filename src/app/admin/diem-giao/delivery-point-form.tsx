"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  createDeliveryPointAction,
  updateDeliveryPointAction,
  type DeliveryPointFormState,
  type DeliveryPointFormValues,
} from "./actions";

const inputClass =
  "mt-1 block min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200";

const textareaClass =
  "mt-1 block min-h-[88px] w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200";

export interface DeliveryPointFormProps {
  mode: "create" | "edit";
  pointId?: string;
  initialValues?: Partial<DeliveryPointFormValues>;
}

export function DeliveryPointForm({
  mode,
  pointId,
  initialValues,
}: DeliveryPointFormProps) {
  const initialState: DeliveryPointFormState = {
    error: null,
    fieldErrors: {},
    values: {
      name: initialValues?.name ?? "",
      description: initialValues?.description ?? "",
      sortOrder: initialValues?.sortOrder ?? "",
    },
  };

  const boundAction =
    mode === "edit" && pointId
      ? updateDeliveryPointAction.bind(null, pointId)
      : createDeliveryPointAction;

  const [state, formAction, pending] = useActionState(boundAction, initialState);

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
        <label
          htmlFor="delivery-point-name"
          className="text-sm font-medium text-stone-700"
        >
          Tên điểm giao <span className="text-red-600">*</span>
        </label>
        <input
          id="delivery-point-name"
          name="name"
          type="text"
          required
          maxLength={120}
          defaultValue={state.values.name}
          key={`name:${state.values.name}`}
          placeholder="Ví dụ: Nhà ga T1 - Cổng nhân viên"
          aria-invalid={Boolean(state.fieldErrors.name) || undefined}
          className={inputClass}
        />
        {state.fieldErrors.name ? (
          <p className="mt-1 text-xs text-red-700">{state.fieldErrors.name}</p>
        ) : null}
      </div>

      <div>
        <label
          htmlFor="delivery-point-description"
          className="text-sm font-medium text-stone-700"
        >
          Mô tả / Ghi chú vị trí
        </label>
        <textarea
          id="delivery-point-description"
          name="description"
          maxLength={500}
          defaultValue={state.values.description}
          key={`desc:${state.values.description}`}
          placeholder="Hướng dẫn nhận cơm tại điểm giao (tùy chọn)"
          aria-invalid={Boolean(state.fieldErrors.description) || undefined}
          className={textareaClass}
        />
        {state.fieldErrors.description ? (
          <p className="mt-1 text-xs text-red-700">
            {state.fieldErrors.description}
          </p>
        ) : null}
      </div>

      <div>
        <label
          htmlFor="delivery-point-sort-order"
          className="text-sm font-medium text-stone-700"
        >
          Thứ tự hiển thị
        </label>
        <input
          id="delivery-point-sort-order"
          name="sortOrder"
          type="number"
          inputMode="numeric"
          min={0}
          max={9999}
          step={1}
          defaultValue={state.values.sortOrder}
          key={`order:${state.values.sortOrder}`}
          placeholder={mode === "create" ? "Để trống để tự động xếp cuối" : "1"}
          aria-invalid={Boolean(state.fieldErrors.sortOrder) || undefined}
          className={inputClass}
        />
        <p className="mt-1 text-xs text-stone-500">
          Số nhỏ hơn sẽ hiển thị trước. Có thể dùng nút Lên / Xuống ở danh sách.
        </p>
        {state.fieldErrors.sortOrder ? (
          <p className="mt-1 text-xs text-red-700">
            {state.fieldErrors.sortOrder}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2 pt-2 sm:flex-row">
        <button
          type="submit"
          disabled={pending}
          className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-60 sm:w-auto"
        >
          {pending
            ? "Đang lưu..."
            : mode === "create"
              ? "Tạo điểm giao"
              : "Lưu thay đổi"}
        </button>
        <Link
          href="/admin/diem-giao"
          className="flex min-h-[44px] w-full items-center justify-center rounded-lg border border-stone-300 bg-white px-4 text-base font-semibold text-stone-700 hover:bg-stone-100 sm:w-auto"
        >
          Hủy
        </Link>
      </div>
    </form>
  );
}
