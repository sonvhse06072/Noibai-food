import type { Metadata } from "next";
import Link from "next/link";
import { listShops } from "@/lib/admin/shops";
import { APP_NAME } from "@/lib/app-info";
import { requireRolePage } from "@/lib/auth/page-guard";
import { CreateAccountForm } from "../account-form";

export const metadata: Metadata = {
  title: `Tạo tài khoản quán - ${APP_NAME}`,
};

export const dynamic = "force-dynamic";

export default async function CreateAccountPage() {
  await requireRolePage("ADMIN");
  const shops = await listShops();
  const shopOptions = shops.map((shop) => ({
    id: shop.id,
    name: shop.name,
    slug: shop.slug,
    isLocked: shop.isLocked,
  }));

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-stone-900">Tạo tài khoản quán</h1>
        <Link
          href="/admin/tai-khoan"
          className="flex min-h-[44px] shrink-0 items-center rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-700 hover:bg-stone-100"
        >
          Quay lại
        </Link>
      </div>

      {shopOptions.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-sm">
          <p className="text-base font-medium text-stone-800">
            Chưa có quán nào để gắn tài khoản.
          </p>
          <p className="mt-1 text-sm text-stone-600">
            Vui lòng tạo ít nhất một quán trước khi tạo tài khoản quán.
          </p>
          <Link
            href="/admin/quan/them"
            className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-amber-700 px-4 text-sm font-semibold text-white hover:bg-amber-800 active:bg-amber-900"
          >
            Thêm quán mới
          </Link>
        </div>
      ) : (
        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-6">
          <CreateAccountForm shops={shopOptions} />
        </div>
      )}
    </section>
  );
}
