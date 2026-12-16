import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireRolePage } from "@/lib/auth/page-guard";
import { getShopDish, listDishGroupOptions } from "@/lib/quan/dishes";
import { getShopSaleMode, shopUsesSetMeals } from "@/lib/quan/sale-mode";
import { DishForm } from "../../dish-form";

export const metadata: Metadata = { title: "Sửa món" };

export const dynamic = "force-dynamic";

export default async function EditDishPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireRolePage("SELLER");
  const { id } = await params;
  // Chỉ tìm trong quán của phiên: món của quán khác trả về 404.
  const dish = session.user.shopId ? await getShopDish(session.user.shopId, id) : null;
  if (!dish) notFound();
  const saleMode = await getShopSaleMode(dish.shopId);
  const groupOptions = shopUsesSetMeals(saleMode) ? await listDishGroupOptions(dish.shopId) : null;

  return (
    <section className="space-y-4">
      <h2 className="break-words text-lg font-bold text-stone-900">Sửa món</h2>
      <div className="rounded-2xl border border-stone-200 bg-white p-4">
        <DishForm
          mode="edit"
          dishId={dish.id}
          currentImageUrl={dish.imageUrl}
          unitPriceRequired={saleMode === "ITEM"}
          groupOptions={groupOptions}
          initialValues={{
            name: dish.name,
            description: dish.description ?? "",
            unitPrice: dish.unitPriceVnd === null ? "" : String(dish.unitPriceVnd),
            groupId: dish.groupId ?? "",
          }}
        />
      </div>
    </section>
  );
}
