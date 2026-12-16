import type { Metadata } from "next";
import Link from "next/link";
import { MEAL_LABELS } from "@/lib/admin/meal-windows-labels";
import { requireRolePage } from "@/lib/auth/page-guard";
import { advanceButtonLabel, STATUS_LABELS } from "@/lib/order/status";
import { listSellerOrders, resolveSellerMeal } from "@/lib/quan/orders";
import type { MealType } from "@/lib/time";
import { OrderCard, type OrderCardData } from "./order-card";
import { OrderLive } from "./order-live";

export const metadata: Metadata = { title: "Đơn hôm nay" };

export const dynamic = "force-dynamic";

const MEAL_OPTIONS: MealType[] = ["lunch", "dinner"];

export default async function SellerOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ bua?: string | string[] }>;
}) {
  const session = await requireRolePage("SELLER");
  const shopId = session.user.shopId ?? "";
  const { bua } = await searchParams;
  const meal = await resolveSellerMeal(typeof bua === "string" ? bua : undefined);
  const orders = await listSellerOrders(shopId, meal);
  const cards: OrderCardData[] = orders.map((o) => ({
    id: o.id,
    code: o.code,
    status: o.status,
    statusLabel: STATUS_LABELS[o.status],
    buttonLabel: advanceButtonLabel(o.status),
    phone: o.phone,
    deliveryPointName: o.deliveryPointName,
    deliveryChanged: o.deliveryChanged,
    edited: o.editedAt !== null,
    changeSummary: o.changeSummary,
    unseen: o.unseen,
    unseenNotificationIds: o.unseenNotificationIds,
    updatedAt: o.updatedAt.toISOString(),
    portions: o.portions,
    totalVnd: o.totalVnd,
    items: o.items,
  }));

  return (
    <section className="min-w-0 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-bold text-stone-900">Đơn hôm nay</h2>
        <nav aria-label="Chọn bữa" className="flex gap-1">
          {MEAL_OPTIONS.map((m) => {
            const active = m === meal;
            return (
              <Link
                key={m}
                href={`/quan/don?bua=${m}`}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-[44px] items-center rounded-lg px-3 text-sm font-semibold ${
                  active
                    ? "bg-amber-700 text-white"
                    : "border border-stone-300 bg-white text-stone-700 hover:bg-stone-100"
                }`}
              >
                {MEAL_LABELS[m]}
              </Link>
            );
          })}
        </nav>
      </div>
      <OrderLive />
      {cards.length === 0 ? (
        <p
          data-testid="orders-empty"
          className="rounded-2xl border border-stone-200 bg-white p-4 text-sm text-stone-600"
        >
          Chưa có đơn nào cho {MEAL_LABELS[meal].toLowerCase()} hôm nay.
        </p>
      ) : (
        <ul className="space-y-3" data-testid="order-list">
          {cards.map((card) => (
            <OrderCard key={card.id} order={card} />
          ))}
        </ul>
      )}
    </section>
  );
}
