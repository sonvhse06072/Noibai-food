import type { Metadata } from "next";
import Link from "next/link";
import { listSellerAccounts } from "@/lib/admin/accounts";
import { APP_NAME } from "@/lib/app-info";
import { requireRolePage } from "@/lib/auth/page-guard";
import { toggleAccountLockAction } from "./actions";

export const metadata: Metadata = {
  title: `Tài khoản quán - ${APP_NAME}`,
};

export const dynamic = "force-dynamic";

const NOTICE_MESSAGES: Record<string, string> = {
  created: "Đã tạo tài khoản quán thành công.",
  reset: "Đã đặt lại mật khẩu và đăng xuất các phiên đăng nhập cũ.",
  locked: "Đã khóa tài khoản và hủy toàn bộ phiên đăng nhập.",
  unlocked: "Đã mở khóa tài khoản.",
};

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function AdminAccountsPage({
  searchParams,
}: {
  searchParams?: Promise<{
    tb?: string | string[];
    loi?: string | string[];
  }>;
}) {
  await requireRolePage("ADMIN");
  const resolvedParams = searchParams ? await searchParams : {};
  const noticeKey = firstParam(resolvedParams.tb)?.trim() ?? "";
  const noticeMessage = NOTICE_MESSAGES[noticeKey] ?? null;

  const rawError = firstParam(resolvedParams.loi);
  const errorMessage = rawError?.trim() ? rawError.trim().slice(0, 200) : null;

  const accounts = await listSellerAccounts();

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">Tài khoản quán</h1>
          <p className="mt-1 text-sm text-stone-600">
            Tổng cộng {accounts.length} tài khoản quán trong hệ thống.
          </p>
        </div>
        <Link
          href="/admin/tai-khoan/them"
          className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900 sm:w-auto"
        >
          Tạo tài khoản mới
        </Link>
      </div>

      {noticeMessage ? (
        <div
          role="status"
          className="break-words rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
        >
          {noticeMessage}
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="break-words rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {errorMessage}
        </div>
      ) : null}

      {accounts.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-sm">
          <p className="text-base font-medium text-stone-800">
            Chưa có tài khoản quán nào.
          </p>
          <p className="mt-1 text-sm text-stone-600">
            Nhấn &ldquo;Tạo tài khoản mới&rdquo; để cấp tài khoản đăng nhập cho
            quán.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {accounts.map((account) => (
            <li
              key={account.id}
              data-account-username={account.username}
              className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="break-words text-lg font-bold text-stone-900">
                    {account.displayName}
                  </h2>
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                      account.isLocked
                        ? "border-red-200 bg-red-50 text-red-700"
                        : "border-emerald-200 bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    {account.isLocked ? "Đang bị khóa" : "Đang hoạt động"}
                  </span>
                </div>

                <p className="mt-1 break-all text-sm text-stone-600">
                  Tên đăng nhập:{" "}
                  <span className="font-mono font-medium text-stone-800">
                    {account.username}
                  </span>
                </p>

                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  {account.shopName ? (
                    <span className="inline-flex items-center rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 font-medium text-stone-700">
                      Quán: {account.shopName}
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-medium text-amber-800">
                      Chưa gắn quán
                    </span>
                  )}
                  {account.shopIsLocked ? (
                    <span className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 font-medium text-red-700">
                      Quán đang tạm khóa
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-2 min-[340px]:grid-cols-2 sm:flex sm:justify-end">
                <Link
                  href={`/admin/tai-khoan/${account.id}/dat-lai-mat-khau`}
                  className="flex min-h-[44px] w-full items-center justify-center rounded-lg border border-stone-300 bg-white px-3 text-center text-sm font-semibold text-stone-800 hover:bg-stone-100 sm:w-auto sm:px-4"
                >
                  Đặt lại mật khẩu
                </Link>
                <form
                  action={toggleAccountLockAction}
                  className="w-full sm:w-auto"
                >
                  <input type="hidden" name="accountId" value={account.id} />
                  <input
                    type="hidden"
                    name="nextLocked"
                    value={account.isLocked ? "false" : "true"}
                  />
                  <button
                    type="submit"
                    className={`min-h-[44px] w-full rounded-lg border px-3 text-sm font-semibold sm:w-auto sm:px-4 ${
                      account.isLocked
                        ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                        : "border-red-300 bg-red-50 text-red-800 hover:bg-red-100"
                    }`}
                  >
                    {account.isLocked ? "Mở khóa" : "Khóa tài khoản"}
                  </button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
