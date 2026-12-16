import type { Metadata } from "next";
import Link from "next/link";
import { getShopCategoryNames } from "@/lib/admin/categories";
import { getAdminFlashError } from "@/lib/admin/flash";
import { listShops } from "@/lib/admin/shops";
import { requireRolePage } from "@/lib/auth/page-guard";
import { toggleShopLockAction } from "./actions";

export const metadata: Metadata = {
  title: "Quản lý quán",
};

export const dynamic = "force-dynamic";

export default async function AdminShopsPage({
  searchParams,
}: {
  searchParams?: Promise<{ loi?: string | string[] }>;
}) {
  await requireRolePage("ADMIN");
  const resolvedParams = searchParams ? await searchParams : {};
  const errorMessage = getAdminFlashError("quan", resolvedParams.loi);
  const shops = await listShops();
  const categoriesByShop = await getShopCategoryNames(shops.map((shop) => shop.id));

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">Quản lý quán</h1>
          <p className="mt-1 text-sm text-stone-600">
            Tổng cộng {shops.length} quán trong hệ thống.
          </p>
          <p className="mt-1 text-sm text-stone-600">
            Khóa quán cũng chặn đăng nhập của tài khoản quán. Đơn đang mở (mới,
            đang nấu) của quán sẽ bị hủy với lý do &quot;Quán tạm khóa&quot;.
          </p>
        </div>
        <Link
          href="/admin/quan/them"
          className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900 sm:w-auto"
        >
          Thêm quán mới
        </Link>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="break-words rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {errorMessage}
        </div>
      ) : null}

      {shops.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-sm">
          <p className="text-base font-medium text-stone-800">
            Chưa có quán nào.
          </p>
          <p className="mt-1 text-sm text-stone-600">
            Nhấn &ldquo;Thêm quán mới&rdquo; để tạo quán đầu tiên.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {shops.map((shop) => {
            const categories = categoriesByShop.get(shop.id) ?? [];
            const initial = shop.name.trim().charAt(0).toUpperCase() || "Q";

            return (
              <li
                key={shop.id}
                data-shop-slug={shop.slug}
                className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"
              >
                <div className="flex items-start gap-3">
                  {shop.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={shop.imageUrl}
                      alt={shop.name}
                      width={56}
                      height={56}
                      loading="lazy"
                      decoding="async"
                      className="h-14 w-14 shrink-0 rounded-xl border border-stone-200 object-cover"
                    />
                  ) : (
                    <div
                      aria-hidden="true"
                      className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-amber-700 text-lg font-bold text-white"
                    >
                      {initial}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="break-words text-lg font-bold text-stone-900">
                        {shop.name}
                      </h2>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          shop.isLocked
                            ? "border-red-200 bg-red-50 text-red-700"
                            : "border-emerald-200 bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {shop.isLocked ? "Đang tạm khóa" : "Đang hoạt động"}
                      </span>
                    </div>

                    <p className="mt-0.5 break-all text-xs text-stone-500">
                      /{shop.slug}
                    </p>

                    {categories.length > 0 ? (
                      <ul
                        aria-label="Loại món"
                        className="mt-2 flex flex-wrap items-center gap-1.5"
                      >
                        {categories.map((name) => (
                          <li
                            key={name}
                            className="inline-flex max-w-full items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800"
                          >
                            <span className="break-all">{name}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-xs text-stone-500">Chưa chọn loại món.</p>
                    )}

                    {shop.description ? (
                      <p className="mt-2 break-words text-sm text-stone-600">
                        {shop.description}
                      </p>
                    ) : null}

                    {shop.phone || shop.address ? (
                      <div className="mt-2 space-y-0.5 text-xs text-stone-500">
                        {shop.phone ? <p>SĐT: {shop.phone}</p> : null}
                        {shop.address ? (
                          <p className="break-words">Địa chỉ: {shop.address}</p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:justify-end">
                  <Link
                    href={`/admin/quan/${shop.id}/sua`}
                    className="flex min-h-[44px] w-full items-center justify-center rounded-lg border border-stone-300 bg-white px-4 text-sm font-semibold text-stone-800 hover:bg-stone-100 sm:w-auto"
                  >
                    Sửa
                  </Link>
                  <form action={toggleShopLockAction} className="w-full sm:w-auto">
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
                      {shop.isLocked ? "Mở khóa" : "Tạm khóa"}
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
