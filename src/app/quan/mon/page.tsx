import { requireRolePage } from "@/lib/auth/page-guard";

export const dynamic = "force-dynamic";

export default async function SellerMenuPage() {
  await requireRolePage("SELLER");
  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-4">
      <h2 className="text-base font-bold text-stone-900">Món</h2>
      <p className="mt-2 text-sm text-stone-600">Quản lý món sẽ sớm có tại đây.</p>
    </section>
  );
}
