import type { Metadata } from "next";
import Link from "next/link";
import { APP_NAME } from "@/lib/app-info";
import { requireRolePage } from "@/lib/auth/page-guard";
import {
  getDeliveryPointErrorMessage,
  listAllDeliveryPoints,
} from "@/lib/delivery-points";
import {
  moveDeliveryPointAction,
  toggleDeliveryPointHiddenAction,
} from "./actions";

export const metadata: Metadata = {
  title: `Quản lý điểm giao - ${APP_NAME}`,
};

export const dynamic = "force-dynamic";

export default async function AdminDeliveryPointsPage({
  searchParams,
}: {
  searchParams?: Promise<{ loi?: string | string[] }>;
}) {
  await requireRolePage("ADMIN");
  const resolvedParams = searchParams ? await searchParams : {};
  const rawError = Array.isArray(resolvedParams.loi)
    ? resolvedParams.loi[0]
    : resolvedParams.loi;
  const errorMessage = getDeliveryPointErrorMessage(rawError);
  const points = await listAllDeliveryPoints();
  const activeCount = points.filter((point) => !point.isHidden).length;

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">Điểm giao</h1>
          <p className="mt-1 text-sm text-stone-600">
            Tổng cộng {points.length} điểm giao ({activeCount} đang hiển thị).
          </p>
        </div>
        <Link
          href="/admin/diem-giao/them"
          className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900 sm:w-auto"
        >
          Thêm điểm giao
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

      {points.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-sm">
          <p className="text-base font-medium text-stone-800">
            Chưa có điểm giao nào.
          </p>
          <p className="mt-1 text-sm text-stone-600">
            Nhấn &ldquo;Thêm điểm giao&rdquo; để tạo điểm giao đầu tiên.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {points.map((point, index) => {
            const isFirst = index === 0;
            const isLast = index === points.length - 1;

            return (
              <li
                key={point.id}
                data-delivery-point-id={point.id}
                data-delivery-point-name={point.name}
                className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex h-7 min-w-[28px] items-center justify-center rounded-md bg-stone-100 px-2 text-xs font-bold text-stone-700">
                        #{index + 1}
                      </span>
                      <h2 className="break-words text-lg font-bold text-stone-900">
                        {point.name}
                      </h2>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          point.isHidden
                            ? "border-stone-300 bg-stone-100 text-stone-600"
                            : "border-emerald-200 bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {point.isHidden ? "Đang ẩn" : "Đang hiển thị"}
                      </span>
                    </div>

                    {point.description ? (
                      <p className="mt-1.5 break-words text-sm text-stone-600">
                        {point.description}
                      </p>
                    ) : null}

                    <p className="mt-1 text-xs text-stone-500">
                      Thứ tự: {point.sortOrder}
                    </p>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                  <form action={moveDeliveryPointAction}>
                    <input type="hidden" name="pointId" value={point.id} />
                    <input type="hidden" name="direction" value="up" />
                    <button
                      type="submit"
                      disabled={isFirst}
                      aria-label={`Đưa ${point.name} lên`}
                      className="min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-800 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
                    >
                      Lên
                    </button>
                  </form>

                  <form action={moveDeliveryPointAction}>
                    <input type="hidden" name="pointId" value={point.id} />
                    <input type="hidden" name="direction" value="down" />
                    <button
                      type="submit"
                      disabled={isLast}
                      aria-label={`Đưa ${point.name} xuống`}
                      className="min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-800 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
                    >
                      Xuống
                    </button>
                  </form>

                  <Link
                    href={`/admin/diem-giao/${point.id}/sua`}
                    aria-label={`Sửa ${point.name}`}
                    className="flex min-h-[44px] w-full items-center justify-center rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-800 hover:bg-stone-100 sm:w-auto"
                  >
                    Sửa
                  </Link>

                  <form action={toggleDeliveryPointHiddenAction}>
                    <input type="hidden" name="pointId" value={point.id} />
                    <input
                      type="hidden"
                      name="nextHidden"
                      value={point.isHidden ? "false" : "true"}
                    />
                    <button
                      type="submit"
                      aria-label={
                        point.isHidden
                          ? `Hiện lại ${point.name}`
                          : `Ẩn ${point.name}`
                      }
                      className={`min-h-[44px] w-full rounded-lg border px-3 text-sm font-semibold sm:w-auto ${
                        point.isHidden
                          ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                          : "border-red-300 bg-red-50 text-red-800 hover:bg-red-100"
                      }`}
                    >
                      {point.isHidden ? "Hiện lại" : "Ẩn"}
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
