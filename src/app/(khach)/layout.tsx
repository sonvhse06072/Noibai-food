import Link from "next/link";
import type { ReactNode } from "react";
import { APP_NAME, APP_TAGLINE } from "@/lib/app-info";

export default function KhachLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col bg-stone-50">
      <header className="border-b border-stone-200 bg-white px-4 py-2">
        <Link
          href="/"
          className="inline-flex min-h-[44px] min-w-[44px] items-center text-lg font-bold text-stone-900"
        >
          {APP_NAME}
        </Link>
        <p className="break-words text-xs text-stone-600">{APP_TAGLINE}</p>
        <Link
          href="/tra-cuu"
          className="inline-flex min-h-[44px] min-w-[44px] items-center text-sm font-medium text-stone-800 underline"
        >
          Tra cứu đơn
        </Link>
      </header>
      <main className="min-w-0 flex-1 px-4 py-4">{children}</main>
    </div>
  );
}
