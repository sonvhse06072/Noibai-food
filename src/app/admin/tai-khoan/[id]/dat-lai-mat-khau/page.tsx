import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSellerAccountById } from "@/lib/admin/accounts";
import { APP_NAME } from "@/lib/app-info";
import { requireRolePage } from "@/lib/auth/page-guard";
import { ResetPasswordForm } from "../../reset-password-form";

export const metadata: Metadata = {
  title: `Đặt lại mật khẩu - ${APP_NAME}`,
};

export const dynamic = "force-dynamic";

export default async function ResetPasswordPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireRolePage("ADMIN");
  const { id } = await params;
  const account = await getSellerAccountById(id);

  if (!account) {
    notFound();
  }

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-stone-900">Đặt lại mật khẩu</h1>
        <Link
          href="/admin/tai-khoan"
          className="flex min-h-[44px] shrink-0 items-center rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-700 hover:bg-stone-100"
        >
          Quay lại
        </Link>
      </div>

      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="mb-4 rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm">
          <p className="break-words font-semibold text-stone-900">
            {account.displayName}
          </p>
          <p className="mt-0.5 break-all text-stone-600">
            Tên đăng nhập:{" "}
            <span className="font-mono font-medium text-stone-800">
              {account.username}
            </span>
          </p>
          {account.shopName ? (
            <p className="mt-0.5 break-words text-stone-600">
              Quán: {account.shopName}
            </p>
          ) : null}
        </div>

        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Đặt lại mật khẩu sẽ tự động hủy toàn bộ phiên đang đăng nhập của tài
          khoản này.
        </p>

        <ResetPasswordForm accountId={account.id} />
      </div>
    </section>
  );
}
