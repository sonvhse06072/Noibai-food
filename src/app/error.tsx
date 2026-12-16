"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-8">
      <title>Có lỗi xảy ra · Nội Bài Food</title>
      <section role="alert" className="rounded-2xl border border-stone-200 bg-white p-6 text-center">
        <h1 className="text-lg font-bold text-stone-900">Có lỗi xảy ra</h1>
        <p className="mt-2 text-sm text-stone-600">
          Hệ thống đang bận hoặc gặp sự cố. Vui lòng thử lại sau ít phút.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-amber-700 px-4 text-sm font-semibold text-white hover:bg-amber-800 active:bg-amber-900"
          >
            Thử lại
          </button>
          <Link
            href="/"
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-stone-300 bg-white px-4 text-sm font-semibold text-stone-900 hover:bg-stone-100"
          >
            Về trang chủ
          </Link>
        </div>
      </section>
    </main>
  );
}
