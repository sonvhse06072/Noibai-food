import type { Metadata } from "next";
import { CUSTOMER_NAME_MAX, ORDER_MAX_PORTIONS } from "@/lib/order/place";
import { LookupForm } from "./lookup-form";

export const metadata: Metadata = { title: "Tra cứu đơn" };

export default function TraCuuPage() {
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-bold text-stone-900">Tra cứu đơn hôm nay</h1>
      <LookupForm maxPortions={ORDER_MAX_PORTIONS} nameMax={CUSTOMER_NAME_MAX} />
    </section>
  );
}
