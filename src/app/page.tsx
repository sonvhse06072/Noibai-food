import { APP_DESCRIPTION, APP_NAME, APP_TAGLINE } from "@/lib/app-info";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10">
      <section className="w-full rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
          Sắp ra mắt
        </p>
        <h1 className="mt-2 break-words text-2xl font-bold text-stone-900">
          {APP_NAME}
        </h1>
        <p className="mt-2 text-base font-medium text-stone-700">
          {APP_TAGLINE}
        </p>
        <p className="mt-3 text-sm leading-relaxed text-stone-600">
          {APP_DESCRIPTION}
        </p>
        <div className="mt-6 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Hệ thống đang trong giai đoạn dựng khung kỹ thuật ban đầu.
        </div>
      </section>
    </main>
  );
}
