import type { Metadata } from "next";
import { logoutAction } from "@/app/dang-nhap/actions";
import { APP_NAME } from "@/lib/app-info";
import { requireRolePage } from "@/lib/auth/page-guard";

export const metadata: Metadata = {
  title: `Quản trị - ${APP_NAME}`,
};

export const dynamic = "force-dynamic";

/** Placeholder: the admin screens are a separate WorkOrder. */
export default async function AdminHomePage() {
  const session = await requireRolePage("ADMIN");

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10">
      <section className="w-full rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
          Quản trị
        </p>
        <h1 className="mt-2 break-words text-2xl font-bold text-stone-900">
          Xin chào, {session.user.displayName}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-stone-600">
          Màn hình quản trị sẽ sớm có tại đây.
        </p>
        <form action={logoutAction} className="mt-6">
          <button
            type="submit"
            className="min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-4 text-base font-semibold text-stone-800 hover:bg-stone-100"
          >
            Đăng xuất
          </button>
        </form>
      </section>
    </main>
  );
}
