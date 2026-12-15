"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export interface AdminNavItem {
  href: string;
  label: string;
}

export const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = [
  { href: "/admin/quan", label: "Quán" },
  { href: "/admin/tai-khoan", label: "Tài khoản quán" },
  { href: "/admin/diem-giao", label: "Điểm giao" },
  { href: "/admin/khung-gio", label: "Khung giờ" },
  { href: "/admin/muc-gia", label: "Mức giá" },
] as const;

export function AdminNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="Điều hướng quản trị" className="mt-3">
      <ul className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {ADMIN_NAV_ITEMS.map((item) => {
          const isActive =
            pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <li key={item.href} className="min-w-0">
              <Link
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={`flex min-h-[44px] w-full items-center justify-center rounded-lg px-3 py-2 text-center text-sm font-semibold transition-colors ${
                  isActive
                    ? "bg-amber-600 text-white shadow-sm"
                    : "border border-stone-200 bg-white text-stone-700 hover:bg-stone-100"
                }`}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
