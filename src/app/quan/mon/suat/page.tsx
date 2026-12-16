import type { Metadata } from "next";
import Link from "next/link";
import { requireRolePage } from "@/lib/auth/page-guard";
import { formatPriceVnd } from "@/lib/quan/format";
import { redirectUnlessComboShop } from "@/lib/quan/sale-mode";
import {
  listShopSetMeals,
  SET_MEAL_ERROR_MESSAGES,
  setMealBlockReason,
  type SetMealErrorCode,
} from "@/lib/quan/set-meals";
import { MenuSubnav } from "../menu-subnav";
import { hideSetMealAction, unhideSetMealAction } from "./actions";

export const metadata: Metadata = { title: "Suất cơm" };

export const dynamic = "force-dynamic";

const buttonBase =
  "flex min-h-[44px] w-full items-center justify-center rounded-lg border px-2 text-sm font-semibold";

export default async function SellerSetMealsPage({
  searchParams,
}: {
  searchParams?: Promise<{ loi?: string | string[] }>;
}) {
  const session = await requireRolePage("SELLER");
  const shopId = session.user.shopId;
  const params = searchParams ? await searchParams : {};
  const code = Array.isArray(params.loi) ? params.loi[0] : params.loi;
  const errorMessage =
    code && Object.hasOwn(SET_MEAL_ERROR_MESSAGES, code)
      ? SET_MEAL_ERROR_MESSAGES[code as SetMealErrorCode]
      : null;

  if (!shopId) {
    return (
      <section className="space-y-4">
        <MenuSubnav active="suat" saleMode={null} />
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <h2 className="text-base font-bold text-stone-900">Suất mẫu</h2>
          <p className="mt-2 text-sm text-stone-600">
            Tài khoản chưa được gắn với quán nào. Vui lòng liên hệ quản trị viên.
          </p>
        </div>
      </section>
    );
  }

  await redirectUnlessComboShop(shopId);
  const setMeals = await listShopSetMeals(shopId);

  return (
    <section className="space-y-4">
      <MenuSubnav active="suat" saleMode="COMBO" />
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-stone-900">Suất mẫu ({setMeals.length})</h2>
        <Link
          href="/quan/mon/suat/them"
          className="flex min-h-[44px] items-center justify-center rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900"
        >
          Tạo suất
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

      {setMeals.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center">
          <p className="text-base font-medium text-stone-800">Quán chưa có suất mẫu nào.</p>
          <p className="mt-1 text-sm text-stone-600">
            Nhấn &ldquo;Tạo suất&rdquo; để gộp vài món thành một suất có giá riêng.
          </p>
        </div>
      ) : (
        <ul aria-label="Danh sách suất mẫu" className="space-y-3">
          {setMeals.map((setMeal) => {
            const hidden = setMeal.isHidden;
            // Suất đã ẩn: nhãn riêng nói rõ, không lặp "Không đặt được: Suất đã ẩn".
            const reason = hidden ? null : setMealBlockReason(setMeal);
            return (
              <li
                key={setMeal.id}
                data-set-meal-id={setMeal.id}
                data-orderable={hidden || reason ? "false" : "true"}
                data-hidden={hidden ? "true" : "false"}
                className={`min-w-0 rounded-2xl border p-2 ${
                  hidden
                    ? "border-dashed border-stone-300 bg-stone-100"
                    : "border-stone-200 bg-white shadow-sm"
                }`}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-stone-100">
                    {setMeal.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={setMeal.imageUrl}
                        alt={setMeal.name}
                        width={64}
                        height={64}
                        loading="lazy"
                        decoding="async"
                        className={`h-full w-full object-cover ${hidden ? "opacity-50 grayscale" : ""}`}
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-2xl font-bold text-stone-400">
                        {setMeal.name.trim().charAt(0).toUpperCase() || "S"}
                      </div>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <h3 className="break-words text-base font-bold text-stone-900">
                      {setMeal.name}
                    </h3>
                    {hidden ? (
                      <span className="self-start rounded-full bg-stone-700 px-2 py-0.5 text-xs font-semibold text-white">
                        Đã ẩn – khách không thấy
                      </span>
                    ) : null}
                    <p className="text-sm font-semibold text-amber-800">
                      {formatPriceVnd(setMeal.priceVnd)}
                    </p>
                    <ul aria-label="Món trong suất" className="space-y-0.5 text-xs text-stone-700">
                      {setMeal.items.map((item) => (
                        <li key={item.id} className="break-words">
                          • {item.dish.name}
                          {item.dish.isHidden ? (
                            <span className="ml-1 font-semibold text-stone-500">(đã ẩn)</span>
                          ) : !item.dish.isAvailable ? (
                            <span className="ml-1 font-semibold text-red-700">(hết)</span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                    {reason ? (
                      <p className="self-start rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">
                        Không đặt được: {reason}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div data-testid="set-meal-actions" className="mt-2 grid grid-cols-2 gap-2">
                  <Link
                    href={`/quan/mon/suat/${setMeal.id}/sua`}
                    className={`${buttonBase} border-stone-300 bg-white text-stone-800 hover:bg-stone-100`}
                  >
                    Sửa
                  </Link>
                  {hidden ? (
                    <form action={unhideSetMealAction}>
                      <input type="hidden" name="setMealId" value={setMeal.id} />
                      <button
                        type="submit"
                        className={`${buttonBase} border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}
                      >
                        Hiện lại
                      </button>
                    </form>
                  ) : (
                    <form action={hideSetMealAction}>
                      <input type="hidden" name="setMealId" value={setMeal.id} />
                      <button
                        type="submit"
                        className={`${buttonBase} border-stone-300 bg-stone-100 text-stone-700 hover:bg-stone-200`}
                      >
                        Ẩn với khách
                      </button>
                    </form>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
