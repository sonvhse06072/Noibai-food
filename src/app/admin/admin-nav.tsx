"use client";

import { useEffect, useRef } from "react";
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
  const activeRef = useRef<HTMLAnchorElement | null>(null);

  useEffect(() => {
    const el = activeRef.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    // Cuộn riêng thanh tab (không cuộn trang) để tab đang chọn nằm giữa.
    box.scrollLeft = el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2;
  }, [pathname]);

  return (
    <nav aria-label="Điều hướng quản trị" className="mt-3">
      <div
        data-testid="admin-nav-tabs"
        className="flex overflow-x-auto overscroll-x-contain border-b border-stone-200 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {ADMIN_NAV_ITEMS.map((item) => {
          const isActive =
            pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              ref={isActive ? activeRef : undefined}
              aria-current={isActive ? "page" : undefined}
              className={`flex min-h-[44px] shrink-0 items-center justify-center whitespace-nowrap border-b-2 px-4 text-sm font-semibold transition-colors ${
                isActive
                  ? "border-amber-700 text-amber-800"
                  : "border-transparent text-stone-600 hover:bg-stone-100"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
