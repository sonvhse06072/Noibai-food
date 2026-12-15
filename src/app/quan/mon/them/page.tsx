import { requireRolePage } from "@/lib/auth/page-guard";
import { getShopSaleMode } from "@/lib/quan/sale-mode";
import { DishForm } from "../dish-form";

export const dynamic = "force-dynamic";

export default async function CreateDishPage() {
  const session = await requireRolePage("SELLER");
  const saleMode = session.user.shopId ? await getShopSaleMode(session.user.shopId) : null;
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-bold text-stone-900">Thêm món</h2>
      <div className="rounded-2xl border border-stone-200 bg-white p-4">
        <DishForm mode="create" unitPriceRequired={saleMode === "ITEM"} />
      </div>
    </section>
  );
}
