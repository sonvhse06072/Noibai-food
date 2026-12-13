import type { Metadata } from "next";
import { getMealWindows } from "@/lib/admin/meal-windows";
import { APP_NAME } from "@/lib/app-info";
import { requireRolePage } from "@/lib/auth/page-guard";
import { MealWindowForm } from "./meal-window-form";

export const metadata: Metadata = {
  title: `Khung giờ - ${APP_NAME}`,
};

export const dynamic = "force-dynamic";

export default async function AdminMealWindowsPage() {
  await requireRolePage("ADMIN");
  const windows = await getMealWindows();

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Khung giờ</h1>
        <p className="mt-1 text-sm text-stone-600">
          Khung giờ hiện nút mở bán của quán (giờ Việt Nam). Giờ bắt đầu phải
          nhỏ hơn giờ kết thúc.
        </p>
      </div>
      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-6">
        <MealWindowForm initial={windows} />
      </div>
    </section>
  );
}
