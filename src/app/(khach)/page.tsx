import type { Metadata } from "next";
import Link from "next/link";
import { APP_DESCRIPTION, APP_NAME } from "@/lib/app-info";
import { listKhachShops } from "@/lib/khach/shops";
import { openGraphFor } from "@/lib/open-graph";
import { ShopImage } from "./shop-image";

export const metadata: Metadata = {
  title: "Chọn quán",
  openGraph: openGraphFor({ title: APP_NAME, description: APP_DESCRIPTION }),
};

export const dynamic = "force-dynamic";

/** Số ảnh quán đầu danh sách (thấy ngay khi mở trang) tải ngay; ảnh sau tải lười. */
const EAGER_IMAGES = 2;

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
          {shops.map((shop, index) => {
            const tel = shop.phone?.replace(/[^\d+]/g, "") ?? "";
            return (
              <li
                key={shop.id}
                data-shop-id={shop.id}
                data-accepting={shop.isAcceptingOrders ? "true" : "false"}
              >
                <div className="rounded-2xl border border-stone-200 bg-white shadow-sm">
                  <Link
                    href={`/quan/${shop.id}`}
                    className="flex min-h-[44px] min-w-0 gap-3 rounded-2xl p-3 hover:bg-stone-50"
                  >
                    <ShopImage
                      src={shop.imageUrl}
                      name={shop.name}
                      size={80}
                      eager={index < EAGER_IMAGES}
                      className="h-20 w-20 shrink-0 rounded-xl"
                    />
                    <div className="min-w-0 flex-1">
                      <h2 className="break-words text-base font-bold text-stone-900">
                        {shop.name}
                      </h2>
                      {shop.address ? (
                        <p
                          data-testid="shop-address"
                          className="mt-1 break-words text-sm text-stone-700"
                        >
                          {shop.address}
                        </p>
                      ) : null}
                      {shop.categories.length > 0 ? (
                        <ul
                          aria-label="Loại món"
                          className="mt-1 flex flex-wrap gap-1.5"
                        >
                          {shop.categories.map((name) => (
                            <li
                              key={name}
                              data-testid="shop-category"
                              className="rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 text-xs font-semibold text-stone-700"
                            >
                              {name}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {shop.soldLast7Days > 0 ? (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span
                            data-testid="sold-7d"
                            className="text-sm text-stone-700"
                          >
                            Đã bán {shop.soldLast7Days.toLocaleString("vi-VN")}{" "}
                            {shop.saleMode === "ITEM" ? "món" : "suất"} / 7 ngày
                          </span>
                        </div>
                      ) : null}
                      {shop.isAcceptingOrders ? (
                        <p className="mt-1 text-sm font-semibold text-emerald-700">
                          Đang nhận đơn
                        </p>
                      ) : (
                        <p className="mt-1 text-sm font-semibold text-stone-500">
                          Quán chưa nhận đơn
                        </p>
                      )}
                    </div>
                  </Link>
                  {tel ? (
                    <a
                      href={`tel:${tel}`}
                      data-testid="shop-phone"
                      className="mx-3 mb-3 inline-flex min-h-[44px] min-w-[44px] items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 text-sm font-semibold text-amber-900"
                    >
                      Gọi {shop.phone}
                    </a>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
