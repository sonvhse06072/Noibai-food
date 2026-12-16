import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Không tìm thấy trang" };

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-8">
      <section className="rounded-2xl border border-stone-200 bg-white p-6 text-center">
        <p className="text-sm font-semibold text-amber-800">Lỗi 404</p>
        <h1 className="mt-1 text-lg font-bold text-stone-900">Không tìm thấy trang</h1>
        <p className="mt-2 text-sm text-stone-600">
          Đường dẫn không tồn tại hoặc trang đã được chuyển đi.
        </p>
        <Link
          href="/"
          className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-amber-700 px-4 text-sm font-semibold text-white hover:bg-amber-800 active:bg-amber-900"
        >
          Về trang chủ
        </Link>
      </section>
    </main>
  );
}
