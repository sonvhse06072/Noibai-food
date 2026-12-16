import type { Metadata } from "next";
import { requireRolePage } from "@/lib/auth/page-guard";
import { listShopDishes } from "@/lib/quan/dishes";
import { listShopPriceTiers } from "@/lib/quan/price-tiers";
import { redirectUnlessComboShop } from "@/lib/quan/sale-mode";
import { SetMealForm } from "../set-meal-form";

export const metadata: Metadata = { title: "Thêm suất" };

export const dynamic = "force-dynamic";

export default async function CreateSetMealPage() {
  const session = await requireRolePage("SELLER");
  const shopId = session.user.shopId;
  if (shopId) await redirectUnlessComboShop(shopId);
  // Chỉ món và mức giá của quán trong phiên mới được đưa ra để chọn.
  const [dishes, tiers] = shopId
    ? await Promise.all([listShopDishes(shopId), listShopPriceTiers(shopId)])
    : [[], []];
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-bold text-stone-900">Tạo suất mẫu</h2>
      <div className="rounded-2xl border border-stone-200 bg-white p-4">
        <SetMealForm
          mode="create"
          dishes={dishes.map((d) => ({
            id: d.id,
            name: d.name,
            isAvailable: d.isAvailable,
          }))}
          priceTiers={tiers.map((t) => t.priceVnd)}
        />
      </div>
    </section>
  );
}
