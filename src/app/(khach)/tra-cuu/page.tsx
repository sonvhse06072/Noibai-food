import { LookupForm } from "./lookup-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tra cứu đơn" };

export default function TraCuuPage() {
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-bold text-stone-900">Tra cứu đơn hôm nay</h1>
      <LookupForm />
    </section>
  );
}
