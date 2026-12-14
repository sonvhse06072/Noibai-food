"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatPriceVnd } from "@/lib/quan/format";
import { advanceOrderStatusAction, markOrderSeenAction } from "./actions";

export interface OrderCardData {
  id: string;
  code: string;
  status: string;
  statusLabel: string;
  /** Nhãn nút lớn; null khi đơn đã Ship hoặc Đã hủy. */
  buttonLabel: string | null;
  phone: string;
  deliveryPointName: string;
  deliveryChanged: boolean;
  unseen: boolean;
  portions: number;
  totalVnd: number;
  items: { id: string; ordererName: string; itemName: string; quantity: number; note: string | null }[];
}

const STATUS_STYLES: Record<string, string> = {
  NEW: "bg-amber-100 text-amber-900",
  COOKING: "bg-sky-100 text-sky-900",
  READY: "bg-emerald-100 text-emerald-900",
  SHIPPED: "bg-stone-200 text-stone-700",
  CANCELLED: "bg-red-100 text-red-800",
};

export function OrderCard({ order }: { order: OrderCardData }) {
  const router = useRouter();
  const [seen, setSeen] = useState(!order.unseen);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const done = order.status === "SHIPPED" || order.status === "CANCELLED";

  function markSeen() {
    if (seen) return;
    setSeen(true);
    startTransition(async () => {
      await markOrderSeenAction(order.id);
      router.refresh();
    });
  }

  function advance() {
    setError(null);
    setSeen(true);
    startTransition(async () => {
      const result = await advanceOrderStatusAction(order.id, order.status);
      if (!result.ok) setError(result.message);
      router.refresh();
    });
  }

  return (
    <li
      data-testid="order-card"
      data-order-id={order.id}
      data-status={order.status}
      className={`min-w-0 rounded-2xl border bg-white p-3 ${
        done ? "border-stone-200 opacity-80" : "border-stone-300"
      }`}
    >
      <details
        onToggle={(e) => {
          if ((e.currentTarget as HTMLDetailsElement).open) markSeen();
        }}
      >
        <summary className="flex min-h-[44px] cursor-pointer list-none flex-col justify-center gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-base font-bold text-stone-900">#{order.code}</span>
            <span
              data-testid="order-status"
              className={`rounded-full px-2 py-0.5 text-sm font-semibold ${STATUS_STYLES[order.status] ?? ""}`}
            >
              {order.statusLabel}
            </span>
            {!seen ? (
              <span
                data-testid="order-new-badge"
                className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white"
              >
                Mới
              </span>
            ) : null}
            {order.deliveryChanged ? (
              <span
                data-testid="order-delivery-changed"
                className="rounded-full bg-purple-100 px-2 py-0.5 text-xs font-bold text-purple-900"
              >
                Đổi điểm giao
              </span>
            ) : null}
          </span>
          <span className="break-words text-sm text-stone-700">
            {order.portions} suất · Giao: <strong>{order.deliveryPointName}</strong>
          </span>
          <span className="text-xs font-semibold text-amber-800">Bấm để xem chi tiết</span>
        </summary>
        <div className="mt-2 space-y-2 border-t border-stone-100 pt-2">
          <a
            href={`tel:${order.phone}`}
            data-testid="order-phone"
            className="inline-flex min-h-[44px] items-center rounded-lg border border-stone-300 px-3 text-base font-semibold text-sky-800 hover:bg-stone-100"
          >
            Gọi {order.phone}
          </a>
          <ul className="space-y-1" data-testid="order-items">
            {order.items.map((item) => (
              <li key={item.id} className="break-words text-sm text-stone-800">
                <span className="font-semibold">{item.quantity} ×</span> {item.itemName}
                <span className="text-stone-600"> — {item.ordererName}</span>
                {item.note ? <span className="block text-xs text-stone-500">Ghi chú: {item.note}</span> : null}
              </li>
            ))}
          </ul>
          <p className="text-sm text-stone-700">Tổng: {formatPriceVnd(order.totalVnd)}</p>
        </div>
      </details>
      {order.buttonLabel ? (
        <button
          type="button"
          onClick={advance}
          disabled={pending}
          data-testid="order-advance"
          className="mt-3 min-h-[52px] w-full rounded-xl bg-amber-600 px-4 text-lg font-bold text-white hover:bg-amber-700 disabled:opacity-60"
        >
          {order.buttonLabel}
        </button>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 break-words text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </li>
  );
}
