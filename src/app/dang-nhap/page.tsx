import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { APP_NAME, NOINDEX_ROBOTS } from "@/lib/app-info";
import { getCurrentSession } from "@/lib/auth/page-guard";
import { homePathForRole } from "@/lib/auth/routes";
import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  title: "Đăng nhập",
  robots: NOINDEX_ROBOTS,
};

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const session = await getCurrentSession();
  if (session) redirect(homePathForRole(session.user.role));

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10">
      <section className="w-full rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
          {APP_NAME}
        </p>
        <h1 className="mt-2 break-words text-2xl font-bold text-stone-900">
          Đăng nhập
        </h1>
        <p className="mt-2 text-sm text-stone-600">
          Dành cho quán và quản trị viên. Tài khoản do quản trị viên cấp.
        </p>
        <LoginForm />
      </section>
    </main>
  );
}
