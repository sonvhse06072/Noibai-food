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
import { hideSetMealAction } from "./actions";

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
            const reason = setMealBlockReason(setMeal);
            return (
              <li
                key={setMeal.id}
                data-set-meal-id={setMeal.id}
                data-orderable={reason ? "false" : "true"}
                className="min-w-0 rounded-2xl border border-stone-200 bg-white p-3 shadow-sm"
              >
                <div className="flex min-w-0 items-start gap-3">
                  {setMeal.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={setMeal.imageUrl}
                      alt={setMeal.name}
                      className="h-16 w-16 shrink-0 rounded-xl border border-stone-200 object-cover"
                    />
                  ) : null}
                  <h3 className="min-w-0 flex-1 break-words text-base font-bold text-stone-900">
                    {setMeal.name}
                  </h3>
                  <p className="shrink-0 text-base font-semibold text-amber-800">
                    {formatPriceVnd(setMeal.priceVnd)}
                  </p>
                </div>
                <ul aria-label="Món trong suất" className="mt-1 space-y-0.5 text-sm text-stone-700">
                  {setMeal.items.map((item) => (
                    <li key={item.id} className="break-words">
                      • {item.dish.name}
                      {item.dish.isHidden ? (
                        <span className="ml-1 text-xs font-semibold text-stone-500">(đã ẩn)</span>
                      ) : !item.dish.isAvailable ? (
                        <span className="ml-1 text-xs font-semibold text-red-700">(hết)</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {reason ? (
                  <p className="mt-2 inline-block rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">
                    Không đặt được: {reason}
                  </p>
                ) : null}
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <Link
                    href={`/quan/mon/suat/${setMeal.id}/sua`}
                    className={`${buttonBase} border-stone-300 bg-white text-stone-800 hover:bg-stone-100`}
                  >
                    Sửa
                  </Link>
                  <form action={hideSetMealAction}>
                    <input type="hidden" name="setMealId" value={setMeal.id} />
                    <button
                      type="submit"
                      className={`${buttonBase} border-stone-300 bg-stone-100 text-stone-700 hover:bg-stone-200`}
                    >
                      Ẩn suất
                    </button>
                  </form>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
