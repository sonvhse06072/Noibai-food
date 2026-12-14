import { requireRolePage } from "@/lib/auth/page-guard";
import { listShopDishes } from "@/lib/quan/dishes";
import { SetMealForm } from "../set-meal-form";

export const dynamic = "force-dynamic";

export default async function CreateSetMealPage() {
  const session = await requireRolePage("SELLER");
  // Chỉ món của quán trong phiên mới được đưa ra để chọn.
  const dishes = session.user.shopId ? await listShopDishes(session.user.shopId) : [];
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-bold text-stone-900">Tạo suất mẫu</h2>
      <div className="rounded-2xl border border-stone-200 bg-white p-4">
        <SetMealForm
          mode="create"
          dishes={dishes.map((d) => ({
            id: d.id,
            name: d.name,
            priceVnd: d.priceVnd ?? 0,
            isAvailable: d.isAvailable,
          }))}
        />
      </div>
    </section>
  );
}
