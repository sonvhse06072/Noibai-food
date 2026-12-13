import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { APP_NAME } from "@/lib/app-info";
import { requireRolePage } from "@/lib/auth/page-guard";
import { getDeliveryPointById } from "@/lib/delivery-points";
import { toggleDeliveryPointHiddenAction } from "../../actions";
import { DeliveryPointForm } from "../../delivery-point-form";

export const metadata: Metadata = {
  title: `Sửa điểm giao - ${APP_NAME}`,
};

export const dynamic = "force-dynamic";

export default async function EditDeliveryPointPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireRolePage("ADMIN");
  const { id } = await params;
  const point = await getDeliveryPointById(id);

  if (!point) {
    notFound();
  }

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="break-words text-2xl font-bold text-stone-900">
          Sửa điểm giao
        </h1>
        <Link
          href="/admin/diem-giao"
          className="flex min-h-[44px] shrink-0 items-center rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-700 hover:bg-stone-100"
        >
          Quay lại
        </Link>
      </div>

      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-6">
        <DeliveryPointForm
          mode="edit"
          pointId={point.id}
          initialValues={{
            name: point.name,
            description: point.description ?? "",
            sortOrder: String(point.sortOrder),
          }}
        />
      </div>

      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold text-stone-900">
              Trạng thái hiển thị
            </h2>
            <p className="mt-1 text-sm text-stone-600">
              Hiện tại:{" "}
              <span
                className={
                  point.isHidden
                    ? "font-semibold text-stone-700"
                    : "font-semibold text-emerald-700"
                }
              >
                {point.isHidden ? "Đang ẩn" : "Đang hiển thị"}
              </span>
            </p>
          </div>
          <form action={toggleDeliveryPointHiddenAction}>
            <input type="hidden" name="pointId" value={point.id} />
            <input
              type="hidden"
              name="nextHidden"
              value={point.isHidden ? "false" : "true"}
            />
            <button
              type="submit"
              className={`min-h-[44px] w-full rounded-lg border px-4 text-sm font-semibold sm:w-auto ${
                point.isHidden
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                  : "border-red-300 bg-red-50 text-red-800 hover:bg-red-100"
              }`}
            >
              {point.isHidden ? "Hiện lại điểm giao" : "Ẩn điểm giao"}
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
