import type { Metadata } from "next";
import type { ReactNode } from "react";
import { logoutAction } from "@/app/dang-nhap/actions";
import { InstallAppButton } from "@/components/install-app-button";
import { APP_NAME, NOINDEX_ROBOTS } from "@/lib/app-info";
import { requireRolePage } from "@/lib/auth/page-guard";
import { countUnseenOrders } from "@/lib/quan/orders";
import { getShopMealStatus } from "@/lib/quan/shop-meal";
import { MealToggle } from "./meal-toggle";
import { QuanTabs } from "./quan-tabs";

export const metadata: Metadata = {
  title: `Quán - ${APP_NAME}`,
  // Khu quán (/quan/mon, /quan/don, /quan/qr…) không cho máy tìm kiếm lập chỉ mục.
  robots: NOINDEX_ROBOTS,
};

export const dynamic = "force-dynamic";

export default async function SellerLayout({ children }: { children: ReactNode }) {
  const session = await requireRolePage("SELLER");
  const shopId = session.user.shopId;
  const [status, unseenOrders] = shopId
    ? await Promise.all([getShopMealStatus(shopId), countUnseenOrders(shopId)])
    : [null, 0];

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col bg-stone-50">
      <header className="border-b border-stone-200 bg-white px-4 py-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
          Khu vực quán
        </p>
        <h1 className="mt-1 break-words text-lg font-bold text-stone-900">
          Xin chào, {session.user.displayName}
        </h1>
        <div className="mt-3 flex items-center gap-2">
          <div id="quan-meal-toggle" className="min-w-0 flex-1">
            {status?.meal ? (
              <MealToggle
                key={`${status.meal}-${status.state?.isOpen ? "open" : "closed"}`}
                meal={status.meal}
                isOpen={status.state?.isOpen ?? false}
              />
            ) : null}
          </div>
          <form action={logoutAction}>
            <button
              type="submit"
              className="min-h-[44px] rounded-lg border border-stone-300 bg-white px-4 text-base font-semibold text-stone-800 hover:bg-stone-100"
            >
              Đăng xuất
            </button>
          </form>
        </div>
      </header>
      <QuanTabs unseenOrders={unseenOrders} />
      <main className="min-w-0 flex-1 px-4 py-4">
        <InstallAppButton className="mb-4" />
        {children}
      </main>
    </div>
  );
}
