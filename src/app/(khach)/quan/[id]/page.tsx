import { cache } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getKhachCustomSetLimits,
  getKhachShopMenu,
  isRetailDish,
  type KhachDish,
} from "@/lib/khach/menu";
import { APP_NAME } from "@/lib/app-info";
import { openGraphFor } from "@/lib/open-graph";
import { formatPriceVnd } from "@/lib/quan/format";
import { listShopPriceTiers } from "@/lib/quan/price-tiers";
import { ShopImage } from "../../shop-image";
import { AddToCart } from "./add-to-cart";
import { CartPanel } from "./cart-panel";
import { CustomSetBuilder } from "./custom-set-builder";
import { StickyCartBar } from "./sticky-cart-bar";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const loadShopMenu = cache((id: string) => getKhachShopMenu(id));

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const menu = await loadShopMenu(id);
  if (!menu) return { title: "Không tìm thấy quán" };
  const { shop } = menu;
  const description =
    shop.description?.trim() || `Xem thực đơn và đặt cơm ${shop.name} trên ${APP_NAME}.`;
  return {
    title: shop.name,
    description,
    openGraph: openGraphFor({
      title: shop.name,
      description,
      image: shop.imageUrl,
      imageAlt: shop.name,
    }),
  };
}

const dimmed = "opacity-50 grayscale";

function unavailableLabel(dish: { isHidden: boolean }) {
  return dish.isHidden ? "Ngừng bán" : "Hết món";
}

/**
 * Danh sách món bán lẻ (món có đơn giá): ảnh, tên, đơn giá, −/+, ghi chú, thêm
 * vào giỏ. Món hết/ngừng bán vẫn hiện nhưng mờ và không thêm được.
 */
function RetailDishList({
  shopId,
  mode,
  dishes,
  label,
}: {
  shopId: string;
  mode: "ITEM" | "COMBO";
  dishes: Array<KhachDish & { unitPriceVnd: number }>;
  label: string;
}) {
  return (
    <ul aria-label={label} className="space-y-2">
      {dishes.map((dish) => (
        <li
          key={dish.id}
          data-retail-dish-id={dish.id}
          data-orderable={dish.isOrderable ? "true" : "false"}
          aria-disabled={dish.isOrderable ? undefined : true}
          className={`grid min-w-0 grid-cols-[4rem_minmax(0,1fr)] gap-x-3 rounded-2xl border border-stone-200 bg-white p-3 ${
            dish.isOrderable ? "" : dimmed
          }`}
        >
          <ShopImage
            src={dish.imageUrl}
            name={dish.name}
            size={64}
            className="row-span-2 h-16 w-16 shrink-0 rounded-lg"
          />
          <div className="min-w-0">
            <div className="flex min-w-0 items-start justify-between gap-2">
              <h3 className="min-w-0 break-words text-base font-bold text-stone-900">
                {dish.name}
              </h3>
              <p
                data-testid="dish-unit-price"
                className="shrink-0 text-base font-semibold text-amber-800"
              >
                {formatPriceVnd(dish.unitPriceVnd)}
              </p>
            </div>
            {dish.description ? (
              <p className="mt-0.5 break-words text-sm text-stone-600">{dish.description}</p>
            ) : null}
            {dish.isOrderable ? null : (
              <p className="mt-1 text-xs font-semibold text-stone-600">
                {unavailableLabel(dish)}
              </p>
            )}
          </div>
          {dish.isOrderable ? (
            <AddToCart
              shopId={shopId}
              mode={mode}
              unit="món"
              label={dish.name}
              compact
              withNote
              notePlaceholder="Vd: ít cay, không hành"
              item={{
                kind: "item",
                dishId: dish.id,
                name: dish.name,
                unitPriceVnd: dish.unitPriceVnd,
              }}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export default async function KhachShopPage({ params }: Params) {
  const { id } = await params;
  const menu = await loadShopMenu(id);
  if (!menu) notFound();
  const { shop, dishes, setMeals, isAcceptingOrders } = menu;
  const mode = shop.saleMode;
  const tel = shop.phone?.replace(/[^\d+]/g, "") ?? "";
  // Món có đơn giá bán lẻ; món chưa có đơn giá chỉ dùng trong suất (quán COMBO).
  const retailDishes = dishes.filter(isRetailDish);
  const setDishes = dishes.filter((d) => !isRetailDish(d));
  // Quán món lẻ không có suất tự chọn nên không cần mức giá.
  const priceTiers = mode === "COMBO" ? await listShopPriceTiers(shop.id) : [];
  // Nhóm món + giới hạn theo mức giá cho suất tự chọn (mức chưa cấu hình = không giới hạn).
  const limits =
    priceTiers.length > 0
      ? await getKhachCustomSetLimits(
          shop.id,
          priceTiers.map((t) => t.priceTierId),
        )
      : { groups: [], rules: {} };

  return (
    <article className="space-y-5" data-shop-id={shop.id}>
      <Link
        href="/"
        className="inline-flex min-h-[44px] items-center text-sm font-semibold text-amber-800"
      >
        ← Tất cả quán
      </Link>
      <header className="flex min-w-0 gap-3">
        <ShopImage
          src={shop.imageUrl}
          name={shop.name}
          size={80}
          eager
          className="h-20 w-20 shrink-0 rounded-xl"
        />
        <div className="min-w-0 flex-1">
          <h1 className="break-words text-xl font-bold text-stone-900">{shop.name}</h1>
          {tel ? (
            <a
              href={`tel:${tel}`}
              data-testid="shop-phone"
              className="mt-1 inline-flex min-h-[44px] min-w-[44px] max-w-full items-center gap-1 break-all rounded-xl border border-amber-300 bg-amber-50 px-3 text-sm font-semibold text-amber-900"
            >
              Gọi {shop.phone}
            </a>
          ) : null}
          {isAcceptingOrders ? (
            <p className="mt-1 text-sm font-semibold text-emerald-700">Đang nhận đơn</p>
          ) : (
            <p className="mt-1 text-sm font-semibold text-stone-500">Quán chưa nhận đơn</p>
          )}
        </div>
      </header>
      {shop.description ? (
        <p className="break-words text-sm text-stone-700">{shop.description}</p>
      ) : null}

      {mode === "ITEM" ? (
      <section aria-labelledby="khach-mon-le" className="space-y-2">
        <h2 id="khach-mon-le" className="text-lg font-bold text-stone-900">
          Thực đơn
        </h2>
        {retailDishes.length === 0 ? (
          <p className="text-sm text-stone-600">Quán chưa có món.</p>
        ) : (
          <RetailDishList
            shopId={shop.id}
            mode={mode}
            dishes={retailDishes}
            label="Thực đơn món lẻ"
          />
        )}
      </section>
      ) : (
        <>
        <section aria-labelledby="khach-suat" className="space-y-2">
          <h2 id="khach-suat" className="text-lg font-bold text-stone-900">
            Suất mẫu
          </h2>
          {setMeals.length === 0 ? (
            <p className="text-sm text-stone-600">Quán chưa có suất mẫu.</p>
          ) : (
            <ul aria-label="Suất mẫu" className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              {setMeals.map((sm) => (
                <li
                  key={sm.id}
                  data-set-meal-id={sm.id}
                  data-orderable={sm.isOrderable ? "true" : "false"}
                  aria-disabled={sm.isOrderable ? undefined : true}
                  className={`min-w-0 overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm ${
                    sm.isOrderable ? "" : dimmed
                  }`}
                >
                  <ShopImage
                    src={sm.imageUrl}
                    name={sm.name}
                    size={[400, 300]}
                    className="block aspect-[4/3] h-auto w-full"
                  />
                  <div className="min-w-0 p-3">
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <h3 className="min-w-0 break-words text-base font-bold text-stone-900">
                        {sm.name}
                      </h3>
                      <p
                        data-testid="set-meal-price"
                        className="shrink-0 text-base font-semibold text-amber-800"
                      >
                        {formatPriceVnd(sm.priceVnd)}
                      </p>
                    </div>
                    {sm.description ? (
                      <p className="mt-0.5 break-words text-sm text-stone-600">{sm.description}</p>
                    ) : null}
                    <ul aria-label={`Các món trong ${sm.name}`} className="mt-1 space-y-0.5 text-sm text-stone-700">
                      {sm.items.map((item) => (
                        <li key={item.id} className="break-words">
                          • {item.dish.name}
                          {item.dish.isAvailable && !item.dish.isHidden ? null : (
                            <span className="ml-1 text-xs font-semibold">
                              ({unavailableLabel(item.dish).toLowerCase()})
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                    {sm.isOrderable ? (
                      <AddToCart
                        shopId={shop.id}
                        mode={mode}
                        label={sm.name}
                        withNote
                        item={{
                          kind: "set",
                          setMealId: sm.id,
                          name: sm.name,
                          unitPriceVnd: sm.priceVnd,
                        }}
                      />
                    ) : (
                      <p className="mt-1 text-xs font-semibold text-stone-600">Tạm hết</p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="khach-tu-chon" className="space-y-2">
          <h2 id="khach-tu-chon" className="text-lg font-bold text-stone-900">
            Tự chọn suất
          </h2>
          {priceTiers.length === 0 ? (
            <p data-testid="custom-set-no-tier" className="text-sm text-stone-600">
              Quán chưa đặt mức giá cho suất tự chọn.
            </p>
          ) : (
            <CustomSetBuilder
              shopId={shop.id}
              dishes={setDishes
                .filter((d) => d.isOrderable)
                .map((d) => ({
                  id: d.id,
                  name: d.name,
                  imageUrl: d.imageUrl,
                  groupId: d.groupId ?? null,
                }))}
              groups={limits.groups}
              priceTiers={priceTiers.map((t) => ({
                id: t.id,
                priceVnd: t.priceVnd,
                limit: limits.rules[t.priceTierId] ?? null,
              }))}
            />
          )}
        </section>

        <section aria-labelledby="khach-mon-le" className="space-y-2">
          <h2 id="khach-mon-le" className="text-lg font-bold text-stone-900">
            Món lẻ / đồ uống
          </h2>
          {retailDishes.length === 0 ? (
            <p className="text-sm text-stone-600">Quán chưa có món lẻ / đồ uống.</p>
          ) : (
            <RetailDishList
              shopId={shop.id}
              mode={mode}
              dishes={retailDishes}
              label="Món lẻ / đồ uống"
            />
          )}
        </section>

        {/* Có khối tự chọn suất thì món trong suất đã hiện ở đó; chỉ quán chưa có mức giá giữ mục này. */}
        {priceTiers.length > 0 ? null : (
          <section aria-labelledby="khach-mon-suat" className="space-y-2">
            <h2 id="khach-mon-suat" className="text-lg font-bold text-stone-900">
              Món trong suất
            </h2>
            {setDishes.length === 0 ? (
              <p className="text-sm text-stone-600">Quán chưa có món.</p>
            ) : (
              <ul aria-label="Món trong suất" className="space-y-2">
                {setDishes.map((dish) => (
                  <li
                    key={dish.id}
                    data-dish-id={dish.id}
                    data-orderable={dish.isOrderable ? "true" : "false"}
                    aria-disabled={dish.isOrderable ? undefined : true}
                    className={`flex min-w-0 gap-3 rounded-2xl border border-stone-200 bg-white p-3 ${
                      dish.isOrderable ? "" : dimmed
                    }`}
                  >
                    <ShopImage
                      src={dish.imageUrl}
                      name={dish.name}
                      size={64}
                      className="h-16 w-16 shrink-0 rounded-lg"
                    />
                    <div className="min-w-0 flex-1">
                      <h3 className="min-w-0 break-words text-base font-bold text-stone-900">
                        {dish.name}
                      </h3>
                      {dish.description ? (
                        <p className="mt-0.5 break-words text-sm text-stone-600">{dish.description}</p>
                      ) : null}
                      {dish.isOrderable ? null : (
                        <p className="mt-1 text-xs font-semibold text-stone-600">
                          {unavailableLabel(dish)}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        </>
      )}

      <CartPanel shopId={shop.id} mode={mode} />
      <StickyCartBar shopId={shop.id} mode={mode} />
    </article>
  );
}
