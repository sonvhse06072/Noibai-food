"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  resetSellerPasswordAction,
  type ResetPasswordFormState,
} from "./actions";

const inputClass =
  "mt-1 block min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200";

export interface ResetPasswordFormProps {
  accountId: string;
}

export function ResetPasswordForm({ accountId }: ResetPasswordFormProps) {
  const initialState: ResetPasswordFormState = {
    error: null,
    fieldErrors: {},
  };

  const boundAction = resetSellerPasswordAction.bind(null, accountId);
  const [state, formAction, pending] = useActionState(
    boundAction,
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
          htmlFor="reset-password"
          className="text-sm font-medium text-stone-700"
        >
          Mật khẩu mới <span className="text-red-600">*</span>
        </label>
        <input
          id="reset-password"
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
          Tối thiểu 8 ký tự. Sau khi lưu, mật khẩu cũ sẽ không còn dùng được.
        </p>
        {state.fieldErrors.password ? (
          <p className="mt-1 text-sm text-red-700">
            {state.fieldErrors.password}
          </p>
        ) : null}
      </div>

      <div>
        <label
          htmlFor="reset-confirm-password"
          className="text-sm font-medium text-stone-700"
        >
          Nhập lại mật khẩu mới <span className="text-red-600">*</span>
        </label>
        <input
          id="reset-confirm-password"
          name="confirmPassword"
          type="password"
          required
          minLength={8}
          maxLength={72}
          autoComplete="new-password"
          placeholder="Nhập lại mật khẩu mới"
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
          className="min-h-[44px] w-full rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-60 sm:w-auto sm:min-w-[180px]"
        >
          {pending ? "Đang lưu..." : "Lưu mật khẩu mới"}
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
