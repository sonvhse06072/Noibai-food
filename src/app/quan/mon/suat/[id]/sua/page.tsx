import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireRolePage } from "@/lib/auth/page-guard";
import { listShopDishes } from "@/lib/quan/dishes";
import { formatPriceVnd } from "@/lib/quan/format";
import { listShopPriceTiers } from "@/lib/quan/price-tiers";
import { redirectUnlessComboShop } from "@/lib/quan/sale-mode";
import { getShopSetMeal } from "@/lib/quan/set-meals";
import { SetMealForm } from "../../set-meal-form";

export const metadata: Metadata = { title: "Sửa suất" };

export const dynamic = "force-dynamic";

export default async function EditSetMealPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireRolePage("SELLER");
  const shopId = session.user.shopId;
  const { id } = await params;
  if (shopId) await redirectUnlessComboShop(shopId);
  // Chỉ tìm trong quán của phiên: suất của quán khác trả về 404.
  const setMeal = shopId ? await getShopSetMeal(shopId, id) : null;
  if (!shopId || !setMeal) notFound();

  const [dishes, tiers] = await Promise.all([listShopDishes(shopId), listShopPriceTiers(shopId)]);
  const priceTiers = tiers.map((t) => t.priceVnd);
  const priceStillValid = priceTiers.includes(setMeal.priceVnd);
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
      {!priceStillValid ? (
        <p className="break-words rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Giá hiện tại {formatPriceVnd(setMeal.priceVnd)} không còn trong mức giá của quán, vui
          lòng chọn lại.
        </p>
      ) : null}
      <div className="rounded-2xl border border-stone-200 bg-white p-4">
        <SetMealForm
          mode="edit"
          setMealId={setMeal.id}
          dishes={dishes.map((d) => ({
            id: d.id,
            name: d.name,
            isAvailable: d.isAvailable,
          }))}
          priceTiers={priceTiers}
          currentImageUrl={setMeal.imageUrl}
          initialValues={{
            name: setMeal.name,
            price: priceStillValid ? String(setMeal.priceVnd) : "",
            dishIds: setMeal.items.map((item) => item.dishId).filter((d) => selectable.has(d)),
          }}
        />
      </div>
    </section>
  );
}
