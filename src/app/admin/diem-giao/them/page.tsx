import type { Metadata } from "next";
import Link from "next/link";
import { APP_NAME } from "@/lib/app-info";
import { requireRolePage } from "@/lib/auth/page-guard";
import { DeliveryPointForm } from "../delivery-point-form";

export const metadata: Metadata = {
  title: `Thêm điểm giao - ${APP_NAME}`,
};

export const dynamic = "force-dynamic";

export default async function CreateDeliveryPointPage() {
  await requireRolePage("ADMIN");

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-stone-900">Thêm điểm giao</h1>
        <Link
          href="/admin/diem-giao"
          className="flex min-h-[44px] shrink-0 items-center rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-700 hover:bg-stone-100"
        >
          Quay lại
        </Link>
      </div>

      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-6">
        <DeliveryPointForm mode="create" />
      </div>
    </section>
  );
}
