"use client";

import Link from "next/link";
import { useActionState } from "react";
import { DEFAULT_SHOP_THEME, SHOP_THEMES } from "@/lib/admin/shops";
import {
  createShopAction,
  updateShopAction,
  type ShopFormState,
  type ShopFormValues,
} from "./actions";

const inputClass =
  "mt-1 block min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200";

const textareaClass =
  "mt-1 block min-h-[88px] w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200";

export interface ShopFormProps {
  mode: "create" | "edit";
  shopId?: string;
  initialValues?: Partial<ShopFormValues>;
}

export function ShopForm({ mode, shopId, initialValues }: ShopFormProps) {
  const initialState: ShopFormState = {
    error: null,
    fieldErrors: {},
    values: {
      name: initialValues?.name ?? "",
      slug: initialValues?.slug ?? "",
      description: initialValues?.description ?? "",
      imageUrl: initialValues?.imageUrl ?? "",
      theme: initialValues?.theme ?? DEFAULT_SHOP_THEME,
      phone: initialValues?.phone ?? "",
      address: initialValues?.address ?? "",
    },
  };

  const boundAction =
    mode === "edit" && shopId
      ? updateShopAction.bind(null, shopId)
      : createShopAction;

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
        <label htmlFor="shop-name" className="text-sm font-medium text-stone-700">
          Tên quán <span className="text-red-600">*</span>
        </label>
        <input
          id="shop-name"
          name="name"
          type="text"
          required
          maxLength={120}
          defaultValue={state.values.name}
          placeholder="Ví dụ: Cơm Nhà Nội Bài"
          className={inputClass}
        />
        {state.fieldErrors.name ? (
          <p className="mt-1 text-sm text-red-700">{state.fieldErrors.name}</p>
        ) : null}
      </div>

      <div>
        <label htmlFor="shop-slug" className="text-sm font-medium text-stone-700">
          Đường dẫn (slug)
        </label>
        <input
          id="shop-slug"
          name="slug"
          type="text"
          maxLength={80}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          defaultValue={state.values.slug}
          placeholder="com-nha-noi-bai"
          className={inputClass}
        />
        <p className="mt-1 text-xs text-stone-500">
          Để trống để tự tạo từ tên quán. Chỉ dùng chữ thường không dấu, số và dấu gạch ngang (-).
        </p>
        {state.fieldErrors.slug ? (
          <p className="mt-1 text-sm text-red-700">{state.fieldErrors.slug}</p>
        ) : null}
      </div>

      <div>
        <label
          htmlFor="shop-description"
          className="text-sm font-medium text-stone-700"
        >
          Mô tả ngắn
        </label>
        <textarea
          id="shop-description"
          name="description"
          rows={3}
          maxLength={500}
          defaultValue={state.values.description}
          placeholder="Giới thiệu nhanh về các món ăn của quán"
          className={textareaClass}
        />
        {state.fieldErrors.description ? (
          <p className="mt-1 text-sm text-red-700">
            {state.fieldErrors.description}
          </p>
        ) : null}
      </div>

      <div>
        <label
          htmlFor="shop-image-url"
          className="text-sm font-medium text-stone-700"
        >
          Ảnh quán (URL)
        </label>
        <input
          id="shop-image-url"
          name="imageUrl"
          type="url"
          maxLength={500}
          defaultValue={state.values.imageUrl}
          placeholder="Có thể để trống"
          className={inputClass}
        />
        <p className="mt-1 text-xs text-stone-500">
          Có thể để trống. Hỗ trợ liên kết http://, https:// hoặc đường dẫn bắt đầu bằng /.
        </p>
        {state.fieldErrors.imageUrl ? (
          <p className="mt-1 text-sm text-red-700">
            {state.fieldErrors.imageUrl}
          </p>
        ) : null}
      </div>

      <fieldset>
        <legend className="text-sm font-medium text-stone-700">
          Chủ đề giao diện
        </legend>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {SHOP_THEMES.map((theme) => (
            <label
              key={theme.id}
              className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 hover:bg-stone-100 has-[:checked]:border-amber-600 has-[:checked]:bg-amber-50"
            >
              <input
                type="radio"
                name="theme"
                value={theme.id}
                defaultChecked={state.values.theme === theme.id}
                className="h-4 w-4 shrink-0 accent-amber-600"
              />
              <span
                aria-hidden="true"
                data-theme-swatch={theme.id}
                className={`h-4 w-4 shrink-0 rounded-full ${theme.swatchClass}`}
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-stone-900">
                  {theme.label}
                </span>
                <span className="block text-xs text-stone-600">
                  {theme.description}
                </span>
              </span>
            </label>
          ))}
        </div>
        {state.fieldErrors.theme ? (
          <p className="mt-1 text-sm text-red-700">{state.fieldErrors.theme}</p>
        ) : null}
      </fieldset>

      <div>
        <label htmlFor="shop-phone" className="text-sm font-medium text-stone-700">
          Số điện thoại
        </label>
        <input
          id="shop-phone"
          name="phone"
          type="tel"
          maxLength={20}
          defaultValue={state.values.phone}
          placeholder="Ví dụ: 0912345678"
          className={inputClass}
        />
        {state.fieldErrors.phone ? (
          <p className="mt-1 text-sm text-red-700">{state.fieldErrors.phone}</p>
        ) : null}
      </div>

      <div>
        <label
          htmlFor="shop-address"
          className="text-sm font-medium text-stone-700"
        >
          Địa chỉ
        </label>
        <input
          id="shop-address"
          name="address"
          type="text"
          maxLength={250}
          defaultValue={state.values.address}
          placeholder="Ví dụ: Khu dịch vụ Nội Bài, Sóc Sơn"
          className={inputClass}
        />
        {state.fieldErrors.address ? (
          <p className="mt-1 text-sm text-red-700">
            {state.fieldErrors.address}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2 pt-2 sm:flex-row">
        <button
          type="submit"
          disabled={pending}
          className="min-h-[44px] w-full rounded-lg bg-amber-600 px-4 text-base font-semibold text-white hover:bg-amber-700 disabled:opacity-60 sm:w-auto sm:min-w-[160px]"
        >
          {pending
            ? "Đang lưu..."
            : mode === "create"
              ? "Tạo quán"
              : "Lưu thay đổi"}
        </button>
        <Link
          href="/admin/quan"
          className="flex min-h-[44px] w-full items-center justify-center rounded-lg border border-stone-300 bg-white px-4 text-base font-semibold text-stone-800 hover:bg-stone-100 sm:w-auto"
        >
          Hủy
        </Link>
      </div>
    </form>
  );
}
