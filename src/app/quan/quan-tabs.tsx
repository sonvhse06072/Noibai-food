"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/quan/mon", label: "Món" },
  { href: "/quan/don", label: "Đơn" },
  { href: "/quan/qr", label: "QR quán" },
];

export function QuanTabs({ unseenOrders = 0 }: { unseenOrders?: number }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Điều hướng quán" className="flex border-b border-stone-200 bg-white">
      {TABS.map((tab) => {
        const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-[44px] flex-1 items-center justify-center border-b-2 px-4 text-base font-semibold ${
              active
                ? "border-amber-600 text-amber-800"
                : "border-transparent text-stone-600 hover:bg-stone-100"
            }`}
          >
            {tab.label}
            {tab.href === "/quan/don" && unseenOrders > 0 ? (
              <span
                data-testid="unseen-orders-count"
                data-count={unseenOrders}
                title={`${unseenOrders} đơn chưa xem`}
                className="ml-2 inline-flex min-w-[1.5rem] items-center justify-center rounded-full bg-red-600 px-1.5 text-sm font-bold text-white"
              >
                {unseenOrders > 99 ? "99+" : unseenOrders}
                <span className="sr-only"> đơn chưa xem</span>
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
