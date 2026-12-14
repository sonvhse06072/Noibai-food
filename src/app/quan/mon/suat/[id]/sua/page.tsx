import { notFound } from "next/navigation";
import { requireRolePage } from "@/lib/auth/page-guard";
import { listShopDishes } from "@/lib/quan/dishes";
import { getShopSetMeal } from "@/lib/quan/set-meals";
import { SetMealForm } from "../../set-meal-form";

export const dynamic = "force-dynamic";

export default async function EditSetMealPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireRolePage("SELLER");
  const shopId = session.user.shopId;
  const { id } = await params;
  // Chỉ tìm trong quán của phiên: suất của quán khác trả về 404.
  const setMeal = shopId ? await getShopSetMeal(shopId, id) : null;
  if (!shopId || !setMeal) notFound();

  const dishes = await listShopDishes(shopId);
  const selectable = new Set(dishes.map((d) => d.id));
  const hiddenNames = setMeal.items
    .filter((item) => !selectable.has(item.dishId))
    .map((item) => item.dish.name);

  return (
    <section className="space-y-4">
      <h2 className="break-words text-lg font-bold text-stone-900">Sửa suất</h2>
      {hiddenNames.length > 0 ? (
        <p className="break-words rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Món đã ẩn sẽ bị bỏ khỏi suất khi lưu: {hiddenNames.join(", ")}.
        </p>
      ) : null}
      <div className="rounded-2xl border border-stone-200 bg-white p-4">
        <SetMealForm
          mode="edit"
          setMealId={setMeal.id}
          dishes={dishes.map((d) => ({
            id: d.id,
            name: d.name,
            priceVnd: d.priceVnd ?? 0,
            isAvailable: d.isAvailable,
          }))}
          initialValues={{
            name: setMeal.name,
            price: String(setMeal.priceVnd),
            dishIds: setMeal.items.map((item) => item.dishId).filter((d) => selectable.has(d)),
          }}
        />
      </div>
    </section>
  );
}
