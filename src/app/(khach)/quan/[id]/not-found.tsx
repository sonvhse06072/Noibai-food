import Link from "next/link";

export default function KhachShopNotFound() {
  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-6 text-center">
      <h1 className="text-lg font-bold text-stone-900">Không tìm thấy quán</h1>
      <p className="mt-2 text-sm text-stone-600">Quán không tồn tại hoặc đang tạm ngừng.</p>
      <Link
        href="/"
        className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-amber-700 px-4 text-sm font-semibold text-white hover:bg-amber-800 active:bg-amber-900"
      >
        Về danh sách quán
      </Link>
    </section>
  );
}
