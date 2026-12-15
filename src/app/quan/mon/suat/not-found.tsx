import Link from "next/link";

export default function SetMealNotFound() {
  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-6 text-center">
      <h2 className="text-lg font-bold text-stone-900">Không tìm thấy suất</h2>
      <p className="mt-2 text-sm text-stone-600">Suất không tồn tại hoặc đã bị ẩn.</p>
      <Link
        href="/quan/mon/suat"
        className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-amber-700 px-4 text-sm font-semibold text-white hover:bg-amber-800 active:bg-amber-900"
      >
        Về danh sách suất
      </Link>
    </section>
  );
}
