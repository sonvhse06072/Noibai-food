import type { Metadata } from "next";
import { requireRolePage } from "@/lib/auth/page-guard";
import { prisma } from "@/lib/db";
import { getAppBaseUrl, qrPngDataUrl, shopOrderUrl } from "@/lib/quan/qr";
import { PrintButton } from "./print-button";

export const metadata: Metadata = { title: "Mã QR đặt đơn" };

export const dynamic = "force-dynamic";

// Khi in: chỉ in khung QR (ẩn đầu trang, tab, nút).
const PRINT_CSS = `@media print {
  body * { visibility: hidden !important; }
  #quan-qr-print, #quan-qr-print * { visibility: visible !important; }
  #quan-qr-print { position: absolute; left: 0; top: 0; width: 100%; border: 0; }
}`;

export default async function SellerQrPage() {
  const session = await requireRolePage("SELLER");
  const shopId = session.user.shopId;

  if (!shopId) {
    return (
      <section className="rounded-2xl border border-stone-200 bg-white p-4">
        <h2 className="text-base font-bold text-stone-900">QR quán</h2>
        <p className="mt-2 text-sm text-stone-600">
          Tài khoản chưa được gắn với quán nào. Vui lòng liên hệ quản trị viên.
        </p>
      </section>
    );
  }

  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { name: true, isLocked: true },
  });
  const base = getAppBaseUrl();
  const url = shopOrderUrl(shopId, base.url);
  const dataUrl = await qrPngDataUrl(url);

  return (
    <section className="space-y-4">
      <style>{PRINT_CSS}</style>
      <h2 className="text-lg font-bold text-stone-900">QR quán</h2>

      {!base.configured || base.isLocal ? (
        <div
          role="alert"
          data-testid="quan-qr-local-warning"
          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          Chưa đặt địa chỉ thật cho trang web (APP_BASE_URL). Mã QR đang dùng địa chỉ thử{" "}
          {base.url}, chỉ mở được trên chính máy chủ; khách quét bằng điện thoại sẽ không mở được.
        </div>
      ) : null}
      {shop?.isLocked ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          Quán đang bị khóa, khách quét mã sẽ không thấy quán.
        </div>
      ) : null}

      <div
        id="quan-qr-print"
        className="rounded-2xl border border-stone-200 bg-white p-4 text-center"
      >
        {shop ? <p className="break-words text-lg font-bold text-stone-900">{shop.name}</p> : null}
        <p className="mt-1 text-sm text-stone-600">Quét mã để xem thực đơn và đặt cơm</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- data URL tạo tại chỗ */}
        <img
          src={dataUrl}
          alt={`Mã QR trang đặt hàng của quán: ${url}`}
          data-testid="quan-qr-image"
          data-url={url}
          className="mx-auto mt-3 aspect-square w-full max-w-[18rem]"
        />
        <p className="mt-2 break-all text-sm text-stone-700" data-testid="quan-qr-url">
          {url}
        </p>
      </div>

      <div className="flex gap-2 print:hidden">
        <a
          href={dataUrl}
          download="qr-quan.png"
          className="flex min-h-[44px] flex-1 items-center justify-center rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900"
        >
          Tải PNG
        </a>
        <PrintButton />
      </div>
    </section>
  );
}
