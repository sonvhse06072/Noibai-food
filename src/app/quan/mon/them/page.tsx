import { requireRolePage } from "@/lib/auth/page-guard";
import { DishForm } from "../dish-form";

export const dynamic = "force-dynamic";

export default async function CreateDishPage() {
  await requireRolePage("SELLER");
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-bold text-stone-900">Thêm món</h2>
      <div className="rounded-2xl border border-stone-200 bg-white p-4">
        <DishForm mode="create" />
      </div>
    </section>
  );
}
