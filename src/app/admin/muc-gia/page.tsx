import type { Metadata } from "next";
import { listPriceTiersWithUsage } from "@/lib/admin/price-tiers";
import { APP_NAME } from "@/lib/app-info";
import { requireRolePage } from "@/lib/auth/page-guard";
import { CreatePriceTierForm, PriceTierRow } from "./price-tier-forms";

export const metadata: Metadata = {
  title: `Mức giá - ${APP_NAME}`,
};

export const dynamic = "force-dynamic";

export default async function AdminPriceTiersPage() {
  await requireRolePage("ADMIN");
  const tiers = await listPriceTiersWithUsage();

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Mức giá</h1>
        <p className="mt-1 text-sm text-stone-600">
          Danh sách mức giá suất chung. Quán chỉ tick chọn trong danh sách này. Ẩn một mức thì mọi
          quán và khách không dùng được mức đó nữa; đơn cũ giữ giá đã đặt.
        </p>
      </div>

      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-6">
        <CreatePriceTierForm />
      </div>

      {tiers.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-sm">
          <p className="text-base font-medium text-stone-800">Chưa có mức giá nào.</p>
        </div>
      ) : (
        <ul aria-label="Mức giá chung" className="space-y-3">
          {tiers.map((tier) => (
            <li
              key={tier.id}
              data-price-tier-id={tier.id}
              className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"
            >
              {/* Không đặt key theo sortOrder: lưu thứ tự xong form không bị dựng lại,
                  nên thông báo "Đã lưu thứ tự." còn hiện sau khi danh sách sắp lại. */}
              <PriceTierRow
                tier={{
                  id: tier.id,
                  priceVnd: tier.priceVnd,
                  sortOrder: tier.sortOrder,
                  shopCount: tier.shopCount,
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
