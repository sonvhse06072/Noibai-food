import Link from "next/link";
import { getShopTheme } from "@/lib/admin/shops";
import { listKhachShops } from "@/lib/khach/shops";
import { ShopImage } from "./shop-image";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const shops = await listKhachShops();

  return (
    <section className="space-y-3">
      <h1 className="text-xl font-bold text-stone-900">Chọn quán</h1>
      {shops.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center text-base text-stone-700">
          Chưa có quán nào.
        </div>
      ) : (
        <ul aria-label="Danh sách quán" className="space-y-3">
          {shops.map((shop) => {
            const theme = getShopTheme(shop.theme);
            return (
              <li
                key={shop.id}
                data-shop-id={shop.id}
                data-theme={theme.id}
                data-accepting={shop.isAcceptingOrders ? "true" : "false"}
              >
                <Link
                  href={`/quan/${shop.id}`}
                  className="flex min-h-[44px] min-w-0 gap-3 rounded-2xl border border-stone-200 bg-white p-3 shadow-sm hover:bg-stone-50"
                >
                  <ShopImage
                    src={shop.imageUrl}
                    name={shop.name}
                    className="h-20 w-20 shrink-0 rounded-xl"
                  />
                  <div className="min-w-0 flex-1">
                    <h2 className="break-words text-base font-bold text-stone-900">{shop.name}</h2>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${theme.badgeClass}`}
                      >
                        {theme.label}
                      </span>
                      <span data-testid="sold-7d" className="text-sm text-stone-700">
                        Đã bán {shop.soldLast7Days.toLocaleString("vi-VN")} suất / 7 ngày
                      </span>
                    </div>
                    {shop.isAcceptingOrders ? (
                      <p className="mt-1 text-sm font-semibold text-emerald-700">Đang nhận đơn</p>
                    ) : (
                      <p className="mt-1 text-sm font-semibold text-stone-500">Quán chưa nhận đơn</p>
                    )}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
