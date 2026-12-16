import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getShopCategoryNames, listCategoryNames } from "@/lib/admin/categories";
import { listDishGroupsWithCount, listShopTierLimits } from "@/lib/admin/dish-groups";
import { getShopById } from "@/lib/admin/shops";
import { requireRolePage } from "@/lib/auth/page-guard";
import { countDishesWithoutUnitPrice } from "@/lib/quan/dishes";
import { toggleShopLockAction } from "../../actions";
import { ShopForm } from "../../shop-form";
import { DishGroupsSection } from "./dish-groups-section";

export const metadata: Metadata = {
  title: "Sửa quán",
};

export const dynamic = "force-dynamic";

export default async function EditShopPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireRolePage("ADMIN");
  const { id } = await params;
  const shop = await getShopById(id);

  if (!shop) {
    notFound();
  }
  const [categoryOptions, shopCategories, dishesWithoutUnitPrice] = await Promise.all([
    listCategoryNames(),
    getShopCategoryNames([shop.id]),
    countDishesWithoutUnitPrice(shop.id),
  ]);
  // Nhóm món và giới hạn theo mức giá chỉ dùng cho quán bán suất.
  const isCombo = shop.saleMode === "COMBO";
  const [dishGroups, tierLimits] = isCombo
    ? await Promise.all([listDishGroupsWithCount(shop.id), listShopTierLimits(shop.id)])
    : [[], []];

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="break-words text-2xl font-bold text-stone-900">
          Sửa quán
        </h1>
        <Link
          href="/admin/quan"
          className="flex min-h-[44px] shrink-0 items-center rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-700 hover:bg-stone-100"
        >
          Quay lại
        </Link>
      </div>

      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-6">
        <ShopForm
          mode="edit"
          shopId={shop.id}
          categoryOptions={categoryOptions}
          dishesWithoutUnitPrice={dishesWithoutUnitPrice}
          initialValues={{
            name: shop.name,
            slug: shop.slug,
            description: shop.description ?? "",
            imageUrl: shop.imageUrl ?? "",
            categories: shopCategories.get(shop.id) ?? [],
            saleMode: shop.saleMode,
            phone: shop.phone ?? "",
            address: shop.address ?? "",
          }}
        />
      </div>

      {isCombo ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-6">
          <DishGroupsSection shopId={shop.id} groups={dishGroups} tiers={tierLimits} />
        </div>
      ) : null}

      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold text-stone-900">
              Trạng thái hoạt động
            </h2>
            <p className="mt-1 text-sm text-stone-600">
              Hiện tại:{" "}
              <span
                className={
                  shop.isLocked
                    ? "font-semibold text-red-700"
                    : "font-semibold text-emerald-700"
                }
              >
                {shop.isLocked ? "Đang tạm khóa" : "Đang hoạt động"}
              </span>
            </p>
            <p className="mt-2 text-sm text-stone-600">
              Khóa quán cũng chặn đăng nhập của tài khoản quán. Các đơn đang mở
              (mới, đang nấu) của quán sẽ bị hủy với lý do &quot;Quán tạm khóa&quot;;
              mở khóa không khôi phục đơn.
            </p>
          </div>
          <form action={toggleShopLockAction}>
            <input type="hidden" name="shopId" value={shop.id} />
            <input
              type="hidden"
              name="nextLocked"
              value={shop.isLocked ? "false" : "true"}
            />
            <button
              type="submit"
              className={`min-h-[44px] w-full rounded-lg border px-4 text-sm font-semibold sm:w-auto ${
                shop.isLocked
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                  : "border-red-300 bg-red-50 text-red-800 hover:bg-red-100"
              }`}
            >
              {shop.isLocked ? "Mở khóa quán" : "Tạm khóa quán"}
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
