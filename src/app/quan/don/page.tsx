import { requireRolePage } from "@/lib/auth/page-guard";

export const dynamic = "force-dynamic";

// Giữ chỗ: nội dung tab Đơn được làm ở plan 4.
export default async function SellerOrdersPage() {
  await requireRolePage("SELLER");
  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-4">
      <h2 className="text-base font-bold text-stone-900">Đơn</h2>
      <p className="mt-2 text-sm text-stone-600">Danh sách đơn hàng sẽ sớm có tại đây.</p>
    </section>
  );
}
