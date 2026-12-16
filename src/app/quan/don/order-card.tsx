"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  formatPriceVnd,
  formatRetailLine,
  lineTotalVnd,
  sharedOrdererName,
} from "@/lib/quan/format";
import { formatPortionsAndItems } from "@/lib/order/custom-item";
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
  /** Khách đã sửa hoặc hủy đơn. */
  edited?: boolean;
  /** Tóm tắt tiếng Việt lần sửa/hủy cuối của khách. */
  changeSummary?: string | null;
  unseen: boolean;
  /**
   * Id thông báo chưa xem đã hiện trên trang lúc tải. Bấm nút/mở đơn chỉ đánh
   * dấu đã xem các id này, không xóa chấm "mới" của lần gộp/sửa đến sau.
   */
  unseenNotificationIds?: string[];
  updatedAt: string;
  portions: number;
  totalVnd: number;
  items: {
    id: string;
    ordererName: string;
    itemName: string;
    quantity: number;
    /** Giá đã chụp lúc đặt; dùng cho dòng món lẻ. */
    unitPriceVnd?: number;
    retail?: boolean;
    note: string | null;
  }[];
}

const STATUS_STYLES: Record<string, string> = {
  NEW: "bg-amber-100 text-amber-900",
  COOKING: "bg-sky-100 text-sky-900",
  READY: "bg-emerald-100 text-emerald-900",
  SHIPPED: "bg-stone-200 text-stone-700",
  CANCELLED: "bg-red-100 text-red-800",
};

const ACTION_ERROR_MESSAGE = "Chưa đổi được trạng thái. Vui lòng thử lại.";

type SeenFields = Pick<OrderCardData, "unseen" | "updatedAt" | "unseenNotificationIds">;

export function orderSeenVersion(order: SeenFields): string {
  return `${order.unseen ? "1" : "0"}:${order.updatedAt}:${(order.unseenNotificationIds ?? []).join(",")}`;
}

export function isOrderUnseen(
  order: SeenFields,
  optimisticSeenFor: string | null,
): boolean {
  return order.unseen && optimisticSeenFor !== orderSeenVersion(order);
}

export function OrderCard({ order }: { order: OrderCardData }) {
  const router = useRouter();
  const seenVersion = orderSeenVersion(order);
  const [optimisticSeenFor, setOptimisticSeenFor] = useState<string | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const cancelled = order.status === "CANCELLED";
  const done = order.status === "SHIPPED" || cancelled;
  const amended = Boolean(order.edited) && !cancelled;

  useEffect(() => {
    setOptimisticSeenFor(null);
  }, [seenVersion]);

  const unseen = isOrderUnseen(order, optimisticSeenFor);
  const seenIds = order.unseenNotificationIds ?? [];
  const oneName = sharedOrdererName(order.items);

  function markSeen() {
    if (!unseen) return;
    setError(null);
    setOptimisticSeenFor(seenVersion);
    startTransition(async () => {
      try {
        const result = await markOrderSeenAction(order.id, seenIds);
        if (!result.ok) {
          setOptimisticSeenFor(null);
          setError(ACTION_ERROR_MESSAGE);
          return;
        }
        router.refresh();
      } catch {
        setOptimisticSeenFor(null);
        setError(ACTION_ERROR_MESSAGE);
      }
    });
  }

  function advance() {
    setError(null);
    setOptimisticSeenFor(seenVersion);
    startTransition(async () => {
      try {
        const result = await advanceOrderStatusAction(
          order.id,
          order.status,
          seenIds,
        );
        if (!result.ok) {
          if (result.code !== "STATUS_MISMATCH") {
            setOptimisticSeenFor(null);
          }
          setError(result.message);
        }
        if (result.ok || result.code === "STATUS_MISMATCH") {
          router.refresh();
        }
      } catch {
        setOptimisticSeenFor(null);
        setError(ACTION_ERROR_MESSAGE);
      }
    });
  }

  return (
    <li
      data-testid="order-card"
      data-order-id={order.id}
      data-status={order.status}
      data-edited={amended ? "true" : "false"}
      className={`min-w-0 rounded-2xl border bg-white p-3 ${
        cancelled
          ? "border-red-200 bg-red-50/40 opacity-80"
          : done
            ? "border-stone-200 opacity-80"
            : "border-stone-300"
      }`}
    >
      <details
        onToggle={(e) => {
          if ((e.currentTarget as HTMLDetailsElement).open) markSeen();
        }}
      >
        <summary className="flex min-h-[44px] cursor-pointer list-none flex-col justify-center gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-base font-bold text-stone-900">
              #{order.code}
            </span>
            <span
              data-testid="order-status"
              className={`rounded-full px-2 py-0.5 text-sm font-semibold ${STATUS_STYLES[order.status] ?? ""}`}
            >
              {order.statusLabel}
            </span>
            {unseen ? (
              <span
                data-testid="order-new-badge"
                className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white"
              >
                Mới
              </span>
            ) : null}
            {amended ? (
              <span
                data-testid="order-amended"
                className="rounded-full bg-orange-100 px-2 py-0.5 text-xs font-bold text-orange-900"
              >
                Đã sửa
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
          {(amended || cancelled) && order.changeSummary ? (
            <span
              data-testid="order-change-summary"
              className={`break-words text-sm font-medium ${cancelled ? "text-red-800" : "text-orange-900"}`}
            >
              {cancelled ? null : "Khách sửa: "}
              {order.changeSummary}
            </span>
          ) : null}
          <span className="break-words text-sm text-stone-700">
            {formatPortionsAndItems(
              order.items.map((i) => ({
                kind: i.retail ? "RETAIL" : null,
                quantity: i.quantity,
              })),
            )}{" "}
            · Giao: <strong>{order.deliveryPointName}</strong>
          </span>
          <span className="text-xs font-semibold text-amber-800">
            Bấm để xem chi tiết
          </span>
        </summary>
        <div className="mt-2 space-y-2 border-t border-stone-100 pt-2">
          <a
            href={`tel:${order.phone}`}
            data-testid="order-phone"
            className="inline-flex min-h-[44px] items-center rounded-lg border border-stone-300 px-3 text-base font-semibold text-sky-800 hover:bg-stone-100"
          >
            Gọi {order.phone}
          </a>
          {oneName ? (
            <p data-testid="order-orderer" className="break-words text-sm text-stone-800">
              Người đặt: <strong>{oneName}</strong>
            </p>
          ) : null}
          <ul className="space-y-1" data-testid="order-items">
            {order.items.map((item) => (
              <li
                key={item.id}
                data-testid="order-item"
                data-retail={item.retail ? "true" : "false"}
                className="break-words text-sm text-stone-800"
              >
                {item.retail && item.unitPriceVnd !== undefined ? (
                  <span className="flex items-start justify-between gap-2">
                    <span data-testid="order-item-retail" className="min-w-0">
                      {formatRetailLine(
                        item.quantity,
                        item.itemName,
                        item.unitPriceVnd,
                      )}
                      {oneName ? null : (
                        <span data-testid="order-item-orderer" className="text-stone-600">
                          {" "}
                          · {item.ordererName}
                        </span>
                      )}
                    </span>
                    <span
                      data-testid="order-item-total"
                      className="shrink-0 whitespace-nowrap font-semibold tabular-nums"
                    >
                      {formatPriceVnd(
                        lineTotalVnd(item.quantity, item.unitPriceVnd),
                      )}
                    </span>
                  </span>
                ) : (
                  <>
                    <span className="font-semibold">{item.quantity} ×</span>{" "}
                    {item.itemName}
                    {oneName ? null : (
                      <span data-testid="order-item-orderer" className="text-stone-600">
                        {" "}
                        — {item.ordererName}
                      </span>
                    )}
                  </>
                )}
                {item.note ? (
                  <span
                    data-testid="order-item-note"
                    className="mt-0.5 block rounded bg-amber-50 px-1 text-sm font-medium text-amber-900"
                  >
                    Ghi chú: {item.note}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="text-sm text-stone-700">
            Tổng:{" "}
            <span data-testid="order-card-total" className="whitespace-nowrap tabular-nums">
              {formatPriceVnd(order.totalVnd)}
            </span>
          </p>
        </div>
      </details>
      {order.buttonLabel ? (
        <button
          type="button"
          onClick={advance}
          disabled={pending}
          data-testid="order-advance"
          className="mt-3 min-h-[52px] w-full rounded-xl bg-amber-700 px-4 text-lg font-bold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-60"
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
