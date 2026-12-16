import type { Metadata } from "next";
import { requireRolePage } from "@/lib/auth/page-guard";
import { listShopPriceTierChoices } from "@/lib/quan/price-tiers";
import { redirectUnlessComboShop } from "@/lib/quan/sale-mode";
import { MenuSubnav } from "../menu-subnav";
import { PriceTierForm } from "./price-tier-form";

export const metadata: Metadata = { title: "Mức giá suất tự chọn" };

export const dynamic = "force-dynamic";

export default async function SellerPriceTiersPage() {
  const session = await requireRolePage("SELLER");
  const shopId = session.user.shopId;

  if (!shopId) {
    return (
      <section className="space-y-4">
        <MenuSubnav active="gia" saleMode={null} />
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <h2 className="text-base font-bold text-stone-900">Mức giá suất</h2>
          <p className="mt-2 text-sm text-stone-600">
            Tài khoản chưa được gắn với quán nào. Vui lòng liên hệ quản trị viên.
          </p>
        </div>
      </section>
    );
  }

  await redirectUnlessComboShop(shopId);
  const choices = await listShopPriceTierChoices(shopId);

  return (
    <section className="space-y-4">
      <MenuSubnav active="gia" saleMode="COMBO" />
      <h2 className="text-lg font-bold text-stone-900">Mức giá suất</h2>
      <div className="rounded-2xl border border-stone-200 bg-white p-4">
        <PriceTierForm
          options={choices.map((c) => ({ id: c.priceTierId, priceVnd: c.priceVnd }))}
          initialChecked={choices.filter((c) => c.checked).map((c) => c.priceTierId)}
        />
      </div>
    </section>
  );
}
