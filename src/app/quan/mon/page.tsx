import type { Metadata } from "next";
import Link from "next/link";
import { requireRolePage } from "@/lib/auth/page-guard";
import {
  DISH_ERROR_MESSAGES,
  listShopDishesForSeller,
  type DishErrorCode,
} from "@/lib/quan/dishes";
import { getShopSaleMode } from "@/lib/quan/sale-mode";
import { DishCard } from "./dish-card";
import { MenuSubnav } from "./menu-subnav";

export const metadata: Metadata = { title: "Thực đơn" };

export const dynamic = "force-dynamic";

export default async function SellerMenuPage({
  searchParams,
}: {
  searchParams?: Promise<{ loi?: string | string[] }>;
}) {
  const session = await requireRolePage("SELLER");
  const shopId = session.user.shopId;
  const params = searchParams ? await searchParams : {};
  const code = Array.isArray(params.loi) ? params.loi[0] : params.loi;
  const errorMessage =
    code && Object.hasOwn(DISH_ERROR_MESSAGES, code)
      ? DISH_ERROR_MESSAGES[code as DishErrorCode]
      : null;

  if (!shopId) {
    return (
      <section className="rounded-2xl border border-stone-200 bg-white p-4">
        <h2 className="text-base font-bold text-stone-900">Món</h2>
        <p className="mt-2 text-sm text-stone-600">
          Tài khoản chưa được gắn với quán nào. Vui lòng liên hệ quản trị viên.
        </p>
      </section>
    );
  }

  const [dishes, saleMode] = await Promise.all([listShopDishesForSeller(shopId), getShopSaleMode(shopId)]);

  return (
    <section className="space-y-4">
      <MenuSubnav active="mon" saleMode={saleMode} />
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-stone-900">Món ({dishes.length})</h2>
        <Link
          href="/quan/mon/them"
          className="flex min-h-[44px] items-center justify-center rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900"
        >
          Thêm món
        </Link>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {errorMessage}
        </div>
      ) : null}

      {dishes.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center">
          <p className="text-base font-medium text-stone-800">Quán chưa có món nào.</p>
          <p className="mt-1 text-sm text-stone-600">
            Nhấn &ldquo;Thêm món&rdquo; để tạo món đầu tiên.
          </p>
        </div>
      ) : (
        <ul aria-label="Danh sách món" className="space-y-2">
          {dishes.map((dish) => (
            <DishCard
              key={dish.id}
              dish={{
                id: dish.id,
                name: dish.name,
                description: dish.description,
                imageUrl: dish.imageUrl,
                isAvailable: dish.isAvailable,
                unitPriceVnd: dish.unitPriceVnd,
                isHidden: dish.isHidden,
                unitPriceRequired: saleMode === "ITEM",
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
