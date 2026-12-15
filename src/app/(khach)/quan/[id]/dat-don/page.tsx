import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { APP_NAME } from "@/lib/app-info";
import { listActiveDeliveryPoints } from "@/lib/delivery-points";
import { getKhachShopMenu } from "@/lib/khach/menu";
import { OrderForm } from "./order-form";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const metadata: Metadata = { title: `Đặt đơn - ${APP_NAME}` };

export default async function KhachOrderPage({ params }: Params) {
  const { id } = await params;
  const menu = await getKhachShopMenu(id);
  if (!menu) notFound();
  const points = await listActiveDeliveryPoints();

  return (
    <article className="space-y-4" data-shop-id={menu.shop.id}>
      <Link
        href={`/quan/${menu.shop.id}`}
        className="inline-flex min-h-[44px] items-center text-sm font-semibold text-amber-800"
      >
        ← Quay lại menu
      </Link>
      <h1 className="break-words text-xl font-bold text-stone-900">
        Đặt đơn: {menu.shop.name}
      </h1>
      <OrderForm
        shopId={menu.shop.id}
        mode={menu.shop.saleMode}
        isAcceptingOrders={menu.isAcceptingOrders}
        deliveryPoints={points.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
        }))}
      />
    </article>
  );
}
