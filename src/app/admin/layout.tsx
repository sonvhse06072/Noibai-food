import type { Metadata } from "next";
import type { ReactNode } from "react";
import { logoutAction } from "@/app/dang-nhap/actions";
import { APP_NAME, NOINDEX_ROBOTS } from "@/lib/app-info";
import { requireRolePage } from "@/lib/auth/page-guard";
import { AdminNav } from "./admin-nav";

export const metadata: Metadata = { robots: NOINDEX_ROBOTS };

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session = await requireRolePage("ADMIN");

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto w-full max-w-4xl px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
                Quản trị · {APP_NAME}
              </p>
              <p className="truncate text-sm font-medium text-stone-700">
                {session.user.displayName}
              </p>
            </div>
            <form action={logoutAction}>
              <button
                type="submit"
                className="min-h-[44px] rounded-lg border border-stone-300 bg-white px-4 text-sm font-semibold text-stone-800 hover:bg-stone-100"
              >
                Đăng xuất
              </button>
            </form>
          </div>
          <AdminNav />
        </div>
      </header>
      <main className="mx-auto w-full max-w-4xl px-4 py-5">{children}</main>
    </div>
  );
}
