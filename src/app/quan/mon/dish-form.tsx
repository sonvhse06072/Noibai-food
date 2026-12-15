"use client";

import Link from "next/link";
import { useActionState } from "react";
import { NO_GROUP_LABEL } from "@/lib/admin/dish-group-rules";
import { DISH_DESCRIPTION_MAX, DISH_NAME_MAX } from "@/lib/quan/format";
import {
  createDishAction,
  updateDishAction,
  type DishFormState,
  type DishFormValues,
} from "./actions";

const inputClass =
  "mt-1 block min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200";

export interface DishFormProps {
  mode: "create" | "edit";
  dishId?: string;
  currentImageUrl?: string | null;
  initialValues?: Partial<DishFormValues>;
  /** Quán bán món lẻ (ITEM) bắt buộc có đơn giá; quán bán suất được để trống. */
  unitPriceRequired: boolean;
  /**
   * Nhóm món của quán (chỉ quán bán suất; null = không hiện ô nhóm). Quán chỉ
   * chọn nhóm, không thấy giới hạn.
   */
  groupOptions?: readonly { id: string; name: string }[] | null;
}

export function DishForm({
  mode,
  dishId,
  currentImageUrl,
  initialValues,
  unitPriceRequired,
  groupOptions = null,
}: DishFormProps) {
  const initialState: DishFormState = {
    error: null,
    fieldErrors: {},
    values: {
      name: initialValues?.name ?? "",
      description: initialValues?.description ?? "",
      unitPrice: initialValues?.unitPrice ?? "",
      groupId: initialValues?.groupId ?? "",
    },
  };
  const action =
    mode === "edit" && dishId ? updateDishAction.bind(null, dishId) : createDishAction;
  const [state, formAction, pending] = useActionState(action, initialState);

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
        <label htmlFor="dish-name" className="text-sm font-medium text-stone-700">
          Tên món <span className="text-red-600">*</span>
        </label>
        <input
          id="dish-name"
          name="name"
          type="text"
          required
          maxLength={DISH_NAME_MAX}
          defaultValue={state.values.name}
          placeholder="Ví dụ: Cơm gà xối mỡ"
          className={inputClass}
        />
        {state.fieldErrors.name ? (
          <p className="mt-1 text-sm text-red-700">{state.fieldErrors.name}</p>
        ) : null}
      </div>

      <div>
        <label htmlFor="dish-description" className="text-sm font-medium text-stone-700">
          Chú thích
        </label>
        <textarea
          id="dish-description"
          name="description"
          rows={3}
          maxLength={DISH_DESCRIPTION_MAX}
          defaultValue={state.values.description}
          placeholder="Ví dụ: Kèm canh và rau luộc"
          className={`${inputClass} min-h-[88px]`}
        />
        {state.fieldErrors.description ? (
          <p className="mt-1 text-sm text-red-700">{state.fieldErrors.description}</p>
        ) : null}
      </div>

      <div>
        <label htmlFor="dish-unit-price" className="text-sm font-medium text-stone-700">
          Đơn giá (đ) {unitPriceRequired ? <span className="text-red-600">*</span> : null}
        </label>
        <input
          id="dish-unit-price"
          name="unitPrice"
          type="text"
          inputMode="numeric"
          required={unitPriceRequired}
          maxLength={12}
          defaultValue={state.values.unitPrice}
          placeholder="Ví dụ: 35000"
          aria-describedby="dish-unit-price-hint"
          className={inputClass}
        />
        <p id="dish-unit-price-hint" className="mt-1 text-xs text-stone-500">
          Từ 1.000 đ đến 1.000.000 đ, là bội số của 1.000 đ.
          {unitPriceRequired ? "" : " Có thể để trống."}
        </p>
        {state.fieldErrors.unitPrice ? (
          <p className="mt-1 text-sm text-red-700">{state.fieldErrors.unitPrice}</p>
        ) : null}
      </div>

      {groupOptions ? (
        <div>
          <label htmlFor="dish-group" className="text-sm font-medium text-stone-700">
            Nhóm món
          </label>
          <select
            id="dish-group"
            name="groupId"
            defaultValue={state.values.groupId ?? ""}
            aria-describedby="dish-group-hint"
            className={inputClass}
          >
            <option value="">{NO_GROUP_LABEL}</option>
            {groupOptions.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <p id="dish-group-hint" className="mt-1 text-xs text-stone-500">
            {groupOptions.length === 0
              ? `Quán chưa có nhóm món; món được tính là "${NO_GROUP_LABEL}".`
              : `Chọn "${NO_GROUP_LABEL}" nếu món không thuộc nhóm nào.`}
          </p>
          {state.fieldErrors.group ? (
            <p className="mt-1 text-sm text-red-700">{state.fieldErrors.group}</p>
          ) : null}
        </div>
      ) : null}

      <div>
        <label htmlFor="dish-image" className="text-sm font-medium text-stone-700">
          Ảnh món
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
          id="dish-image"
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
          {pending ? "Đang lưu..." : mode === "create" ? "Thêm món" : "Lưu thay đổi"}
        </button>
        <Link
          href="/quan/mon"
          className="flex min-h-[44px] w-full items-center justify-center rounded-lg border border-stone-300 bg-white px-4 text-base font-semibold text-stone-800 hover:bg-stone-100"
        >
          Hủy
        </Link>
      </div>
    </form>
  );
}
