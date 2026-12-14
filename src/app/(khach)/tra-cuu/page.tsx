import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import { lookupOrdersByPhone } from "@/lib/khach/lookup";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tra cứu đơn" };

const vnd = (n: number) => `${n.toLocaleString("vi-VN")} đ`;

export default async function TraCuuPage({
  searchParams,
}: {
  searchParams: Promise<{ sdt?: string | string[] }>;
}) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.sdt) ? sp.sdt[0] : sp.sdt;
  const submitted = typeof raw === "string" && raw.trim() !== "";
  const result = submitted
    ? await lookupOrdersByPhone(raw, { ip: clientIp(await headers()) })
    : null;

  return (
    <section className="space-y-4">
      <h1 className="text-xl font-bold text-stone-900">Tra cứu đơn hôm nay</h1>
      <form method="get" action="/tra-cuu" className="space-y-2">
        <label htmlFor="sdt" className="block text-sm font-medium text-stone-800">
          Số điện thoại
        </label>
        <input
          id="sdt"
          name="sdt"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          defaultValue={submitted ? raw : ""}
          className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-base"
        />
        <button
          type="submit"
          className="min-h-[44px] w-full rounded-xl bg-stone-900 px-4 text-base font-semibold text-white"
        >
          Tra cứu
        </button>
      </form>

      {result && !result.ok && (
        <p role="alert" data-testid="lookup-error" className="break-words text-base text-red-700">
          {result.message}
        </p>
      )}

      {result?.ok &&
        (result.orders.length === 0 ? (
          <p data-testid="lookup-empty" className="text-base text-stone-700">
            Hôm nay chưa có đơn nào của số này.
          </p>
        ) : (
          <ul aria-label="Đơn hôm nay" className="space-y-3">
            {result.orders.map((o) => (
              <li
                key={o.code}
                data-testid="lookup-order"
                className="min-w-0 space-y-1 rounded-2xl border border-stone-200 bg-white p-3"
              >
                <p className="break-words text-base font-bold text-stone-900">{o.shopName}</p>
                <p className="text-sm text-stone-600">
                  {o.mealLabel} · Mã {o.code}
                </p>
                <p data-testid="lookup-status" className="text-base font-semibold text-stone-900">
                  {o.statusLabel}
                </p>
                <ul className="text-sm text-stone-800">
                  {o.items.map((i, idx) => (
                    <li key={idx} className="break-words">
                      {i.quantity} × {i.name}
                    </li>
                  ))}
                </ul>
                <p className="text-base text-stone-900">Tổng: {vnd(o.totalVnd)}</p>
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}
