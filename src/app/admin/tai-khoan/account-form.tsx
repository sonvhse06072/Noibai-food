"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  createSellerAccountAction,
  type CreateAccountFormState,
} from "./actions";

const inputClass =
  "mt-1 block min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200";

export interface ShopOption {
  id: string;
  name: string;
  slug: string;
  isLocked: boolean;
}

export interface CreateAccountFormProps {
  shops: ShopOption[];
  defaultShopId?: string;
}

export function CreateAccountForm({
  shops,
  defaultShopId,
}: CreateAccountFormProps) {
  const initialState: CreateAccountFormState = {
    error: null,
    fieldErrors: {},
    values: {
      shopId: defaultShopId ?? (shops.length === 1 ? shops[0].id : ""),
      displayName: "",
      username: "",
    },
  };

  const [state, formAction, pending] = useActionState(
    createSellerAccountAction,
    initialState,
  );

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
          htmlFor="account-shop-id"
          className="text-sm font-medium text-stone-700"
        >
          Quán <span className="text-red-600">*</span>
        </label>
        <select
          id="account-shop-id"
          name="shopId"
          required
          defaultValue={state.values.shopId}
          className={inputClass}
        >
          <option value="">-- Chọn quán --</option>
          {shops.map((shop) => (
            <option key={shop.id} value={shop.id}>
              {shop.name} (/{shop.slug})
              {shop.isLocked ? " - Đang tạm khóa" : ""}
            </option>
          ))}
        </select>
        {state.fieldErrors.shopId ? (
          <p className="mt-1 text-sm text-red-700">
            {state.fieldErrors.shopId}
          </p>
        ) : null}
      </div>

      <div>
        <label
          htmlFor="account-display-name"
          className="text-sm font-medium text-stone-700"
        >
          Tên hiển thị <span className="text-red-600">*</span>
        </label>
        <input
          id="account-display-name"
          name="displayName"
          type="text"
          required
          maxLength={120}
          defaultValue={state.values.displayName}
          placeholder="Ví dụ: Chủ quán Cơm Nhà"
          className={inputClass}
        />
        {state.fieldErrors.displayName ? (
          <p className="mt-1 text-sm text-red-700">
            {state.fieldErrors.displayName}
          </p>
        ) : null}
      </div>

      <div>
        <label
          htmlFor="account-username"
          className="text-sm font-medium text-stone-700"
        >
          Tên đăng nhập <span className="text-red-600">*</span>
        </label>
        <input
          id="account-username"
          name="username"
          type="text"
          required
          maxLength={50}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="username"
          spellCheck={false}
          defaultValue={state.values.username}
          placeholder="Ví dụ: quan-com-nha"
          className={inputClass}
        />
        <p className="mt-1 text-xs text-stone-500">
          3 đến 50 ký tự; bắt đầu bằng chữ thường không dấu hoặc số, chỉ dùng
          chữ thường, số, dấu chấm (.), gạch dưới (_) hoặc gạch ngang (-).
        </p>
        {state.fieldErrors.username ? (
          <p className="mt-1 text-sm text-red-700">
            {state.fieldErrors.username}
          </p>
        ) : null}
      </div>

      <div>
        <label
          htmlFor="account-password"
          className="text-sm font-medium text-stone-700"
        >
          Mật khẩu <span className="text-red-600">*</span>
        </label>
        <input
          id="account-password"
          name="password"
          type="password"
          required
          minLength={8}
          maxLength={72}
          autoComplete="new-password"
          placeholder="Ít nhất 8 ký tự"
          className={inputClass}
        />
        <p className="mt-1 text-xs text-stone-500">
          Tối thiểu 8 ký tự. Mật khẩu được mã hóa an toàn và không hiển thị lại
          sau khi lưu.
        </p>
        {state.fieldErrors.password ? (
          <p className="mt-1 text-sm text-red-700">
            {state.fieldErrors.password}
          </p>
        ) : null}
      </div>

      <div>
        <label
          htmlFor="account-confirm-password"
          className="text-sm font-medium text-stone-700"
        >
          Nhập lại mật khẩu <span className="text-red-600">*</span>
        </label>
        <input
          id="account-confirm-password"
          name="confirmPassword"
          type="password"
          required
          minLength={8}
          maxLength={72}
          autoComplete="new-password"
          placeholder="Nhập lại mật khẩu"
          className={inputClass}
        />
        {state.fieldErrors.confirmPassword ? (
          <p className="mt-1 text-sm text-red-700">
            {state.fieldErrors.confirmPassword}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2 pt-2 sm:flex-row">
        <button
          type="submit"
          disabled={pending}
          className="min-h-[44px] w-full rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-60 sm:w-auto sm:min-w-[160px]"
        >
          {pending ? "Đang tạo..." : "Tạo tài khoản"}
        </button>
        <Link
          href="/admin/tai-khoan"
          className="flex min-h-[44px] w-full items-center justify-center rounded-lg border border-stone-300 bg-white px-4 text-base font-semibold text-stone-800 hover:bg-stone-100 sm:w-auto"
        >
          Hủy
        </Link>
      </div>
    </form>
  );
}
