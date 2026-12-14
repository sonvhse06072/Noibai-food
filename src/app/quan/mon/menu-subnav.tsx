import Link from "next/link";

const ITEMS = [
  { key: "mon", href: "/quan/mon", label: "Món lẻ" },
  { key: "suat", href: "/quan/mon/suat", label: "Suất mẫu" },
  { key: "gia", href: "/quan/mon/gia", label: "Mức giá" },
] as const;

/** Chuyển giữa "Món lẻ", "Suất mẫu" và "Mức giá" bên trong tab Món. */
export function MenuSubnav({ active }: { active: (typeof ITEMS)[number]["key"] }) {
  return (
    <nav aria-label="Mục trong tab Món" className="grid grid-cols-3 gap-1 rounded-xl bg-stone-200 p-1">
      {ITEMS.map((item) => {
        const isActive = item.key === active;
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={isActive ? "page" : undefined}
            className={`flex min-h-[44px] items-center justify-center rounded-lg px-2 text-sm font-semibold ${
              isActive ? "bg-white text-amber-800 shadow-sm" : "text-stone-700 hover:bg-stone-100"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
