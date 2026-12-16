import type { Metadata } from "next";
import { requireRolePage } from "@/lib/auth/page-guard";
import { listDishGroupOptions } from "@/lib/quan/dishes";
import { getShopSaleMode, shopUsesSetMeals } from "@/lib/quan/sale-mode";
import { DishForm } from "../dish-form";

export const metadata: Metadata = { title: "Thêm món" };

export const dynamic = "force-dynamic";

export default async function CreateDishPage() {
  const session = await requireRolePage("SELLER");
  const shopId = session.user.shopId;
  const saleMode = shopId ? await getShopSaleMode(shopId) : null;
  const groupOptions =
    shopId && shopUsesSetMeals(saleMode) ? await listDishGroupOptions(shopId) : null;
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-bold text-stone-900">Thêm món</h2>
      <div className="rounded-2xl border border-stone-200 bg-white p-4">
        <DishForm
          mode="create"
          unitPriceRequired={saleMode === "ITEM"}
          groupOptions={groupOptions}
        />
      </div>
    </section>
  );
}
