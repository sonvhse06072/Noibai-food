import Link from "next/link";

export default function AdminDeliveryPointNotFound() {
  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-sm">
      <h1 className="text-xl font-bold text-stone-900">
        Không tìm thấy điểm giao
      </h1>
      <p className="mt-2 text-sm text-stone-600">
        Điểm giao bạn tìm không tồn tại hoặc đã bị xóa.
      </p>
      <Link
        href="/admin/diem-giao"
        className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-amber-700 px-4 text-sm font-semibold text-white hover:bg-amber-800 active:bg-amber-900"
      >
        Về danh sách điểm giao
      </Link>
    </section>
  );
}
