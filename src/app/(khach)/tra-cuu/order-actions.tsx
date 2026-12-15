"use client";

import { useState, useTransition } from "react";
import { NOTE_MAX, normalizeNote } from "@/lib/khach/cart";
import type {
  LookupNoIncreaseReason,
  LookupOrder,
  LookupPriceTier,
  LookupResult,
} from "@/lib/khach/lookup";
import type { AmendItemChange } from "@/lib/order/amend";
import { formatRetailLine, lineTotalVnd } from "@/lib/quan/format";
import { CUSTOM_NOT_INCREASABLE_MESSAGE } from "@/lib/order/custom-item";
import {
  amendFromLookupAction,
  cancelFromLookupAction,
  type ChangeOrderResponse,
  type LookupDeliveryPoint,
} from "./actions";

const vnd = (n: number) => `${n.toLocaleString("vi-VN")} đ`;

/** Cùng lời với server (`RETAIL_PRICE_CHANGED_MESSAGE`); không import amend.ts vào client. */
export const RETAIL_PRICE_CHANGED_MESSAGE = "Giá món đã đổi, vui lòng đặt thêm đơn mới";
/** Cùng lời với server (`SALE_MODE_RETIRED_MESSAGE`). */
export const SALE_MODE_RETIRED_MESSAGE =
  "Quán không còn bán kiểu này, chỉ giảm, bỏ hoặc sửa ghi chú được.";

/** Câu giải thích vì sao dòng không tăng được. */
export function noIncreaseMessage(reason: LookupNoIncreaseReason | null, retail: boolean): string {
  if (reason === "SALE_MODE_RETIRED") return SALE_MODE_RETIRED_MESSAGE;
  if (reason === "RETAIL_PRICE_CHANGED" || retail) return RETAIL_PRICE_CHANGED_MESSAGE;
  return CUSTOM_NOT_INCREASABLE_MESSAGE;
}

export const CHANGE_ERROR_MESSAGE = "Chưa lưu được thay đổi. Vui lòng thử lại.";
export const PICK_TIER_MESSAGE = "Vui lòng chọn mức giá cho suất tự chọn trước khi tăng suất.";

interface Line {
  id: string;
  name: string;
  /** Dòng món lẻ: hiển thị theo đơn giá. */
  retail: boolean;
  /** Giá đã chụp lúc đặt. */
  unitPriceVnd: number;
  /** Suất tự chọn và quán có mức giá: khách chọn được mức giá. */
  tierPick: boolean;
  /** Mức giá khớp giá dòng lúc mở form (null nếu giá không còn là mức hiệu lực). */
  originalTierId: string | null;
  tierId: string | null;
  /** false: không tăng được (lý do ở `noIncreaseReason`). */
  canIncrease: boolean;
  noIncreaseReason: LookupNoIncreaseReason | null;
  originalQuantity: number;
  originalName: string;
  quantity: number;
  ordererName: string;
  originalNote: string;
  note: string;
}

function initialLines(order: LookupOrder): Line[] {
  return order.items.map((i) => {
    const tierPick = i.custom && order.priceTiers.length > 0;
    const matched = tierPick
      ? (order.priceTiers.find((t) => t.priceVnd === i.unitPriceVnd)?.id ?? null)
      : null;
    return {
      id: i.id,
      name: i.name,
      retail: i.retail,
      unitPriceVnd: i.unitPriceVnd,
      tierPick,
      originalTierId: matched,
      tierId: matched,
      canIncrease: i.canIncrease,
      noIncreaseReason: i.noIncreaseReason ?? null,
      originalQuantity: i.quantity,
      originalName: i.ordererName,
      quantity: i.quantity,
      ordererName: i.ordererName,
      originalNote: i.note ?? "",
      note: i.note ?? "",
    };
  });
}

/** Giá một suất sau khi sửa: giá mức giá khách vừa chọn, hoặc giá đã chụp. */
export function linePrice(line: Line, tiers: LookupPriceTier[]): number {
  if (line.tierId === null || line.tierId === line.originalTierId) return line.unitPriceVnd;
  return tiers.find((t) => t.id === line.tierId)?.priceVnd ?? line.unitPriceVnd;
}

/** Tăng suất tự chọn mà chưa chọn mức giá còn hiệu lực. */
export function needsTier(line: Line): boolean {
  return line.tierPick && line.tierId === null && line.quantity > line.originalQuantity;
}

/** Ghi chú đã làm sạch như server; `undefined` nếu quá dài. */
function cleanedNote(value: string): string | undefined {
  const r = normalizeNote(value);
  return r ? (r.note ?? "") : undefined;
}

/** Ghi chú của suất quá dài (sau khi làm sạch). */
export function noteTooLong(line: Pick<Line, "quantity" | "note">): boolean {
  return line.quantity > 0 && cleanedNote(line.note) === undefined;
}

/** Chỉ gửi các suất có thay đổi (số lượng, tên, ghi chú hoặc mức giá). */
export function changedItems(lines: Line[]): AmendItemChange[] {
  const out: AmendItemChange[] = [];
  for (const l of lines) {
    const name = l.ordererName.trim().replace(/\s+/g, " ");
    const nameChanged = l.quantity > 0 && name !== l.originalName;
    const note = cleanedNote(l.note);
    const noteChanged = l.quantity > 0 && note !== undefined && note !== l.originalNote;
    const tierChanged = l.quantity > 0 && l.tierId !== null && l.tierId !== l.originalTierId;
    if (l.quantity === l.originalQuantity && !nameChanged && !noteChanged && !tierChanged) continue;
    out.push({
      itemId: l.id,
      quantity: l.quantity,
      ...(nameChanged ? { ordererName: name } : {}),
      ...(noteChanged ? { note: note ? note : null } : {}),
      ...(tierChanged ? { priceTierId: l.tierId! } : {}),
    });
  }
  return out;
}

const BTN =
  "min-h-[44px] rounded-xl px-4 text-base font-semibold disabled:opacity-60";

export function OrderActions({
  order,
  phone,
  deliveryPoints,
  maxPortions,
  nameMax,
  onChanged,
}: {
  order: LookupOrder;
  phone: string;
  deliveryPoints: LookupDeliveryPoint[];
  maxPortions: number;
  nameMax: number;
  onChanged: (lookup: LookupResult, notice: string) => void;
}) {
  const [mode, setMode] = useState<"idle" | "edit" | "cancel">("idle");
  const [lines, setLines] = useState<Line[]>(() => initialLines(order));
  const [pointId, setPointId] = useState(order.deliveryPointId);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!order.editable) return null;

  const points = deliveryPoints.some((p) => p.id === order.deliveryPointId)
    ? deliveryPoints
    : [{ id: order.deliveryPointId, name: order.deliveryPointName }, ...deliveryPoints];
  const tiers = order.priceTiers;
  const newTotal = lines.reduce((sum, l) => sum + linePrice(l, tiers) * l.quantity, 0);
  const allRemoved = lines.every((l) => l.quantity === 0);

  function open(next: "edit" | "cancel") {
    setError(null);
    setLines(initialLines(order));
    setPointId(order.deliveryPointId);
    setMode(next);
  }

  function setLine(id: string, patch: Partial<Line>) {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  }

  function finish(res: ChangeOrderResponse, notice: string) {
    if (!res.result.ok) {
      setError(res.result.message);
      return;
    }
    setMode("idle");
    if (res.lookup) onChanged(res.lookup, notice);
  }

  function save() {
    setError(null);
    if (lines.some(noteTooLong)) {
      setError(`Ghi chú mỗi suất tối đa ${NOTE_MAX} ký tự.`);
      return;
    }
    if (lines.some(needsTier)) {
      setError(PICK_TIER_MESSAGE);
      return;
    }
    const items = changedItems(lines);
    if (items.some((i) => i.ordererName !== undefined && (!i.ordererName || i.ordererName.length > nameMax))) {
      setError(`Vui lòng nhập tên người đặt (tối đa ${nameMax} ký tự).`);
      return;
    }
    const pointChanged = pointId !== order.deliveryPointId;
    if (items.length === 0 && !pointChanged) {
      setError("Bạn chưa thay đổi gì trong đơn.");
      return;
    }
    startTransition(async () => {
      try {
        const res = await amendFromLookupAction({
          code: order.code,
          phone,
          items,
          ...(pointChanged ? { deliveryPointId: pointId } : {}),
        });
        finish(
          res,
          res.result.ok && res.result.cancelled
            ? `Đã hủy đơn ${order.code}.`
            : `Đã lưu thay đổi đơn ${order.code}.`,
        );
      } catch {
        setError(CHANGE_ERROR_MESSAGE);
      }
    });
  }

  function confirmCancel() {
    setError(null);
    startTransition(async () => {
      try {
        const res = await cancelFromLookupAction({ code: order.code, phone });
        finish(res, `Đã hủy đơn ${order.code}.`);
      } catch {
        setError(CHANGE_ERROR_MESSAGE);
      }
    });
  }

  return (
    <div className="space-y-2 pt-1" data-testid="order-actions">
      {mode === "idle" ? (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            data-testid="order-edit"
            onClick={() => open("edit")}
            className={`${BTN} border border-stone-300 bg-white text-stone-900`}
          >
            Sửa đơn
          </button>
          <button
            type="button"
            data-testid="order-cancel"
            onClick={() => open("cancel")}
            className={`${BTN} border border-red-300 bg-white text-red-700`}
          >
            Hủy đơn
          </button>
        </div>
      ) : null}

      {mode === "edit" ? (
        <form
          data-testid="order-edit-form"
          aria-label={`Sửa đơn ${order.code}`}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          className="space-y-3 rounded-xl border border-stone-200 bg-stone-50 p-2"
        >
          <ul className="space-y-3">
            {lines.map((l, idx) => {
              const removed = l.quantity === 0;
              const qtyId = `qty-${order.code}-${idx}`;
              const nameId = `name-${order.code}-${idx}`;
              const noteId = `note-${order.code}-${idx}`;
              const tierName = `tier-${order.code}-${idx}`;
              const maxQty = l.canIncrease ? maxPortions : l.originalQuantity;
              const unit = l.retail ? "món" : "suất";
              return (
                <li
                  key={l.id}
                  data-testid="edit-line"
                  data-removed={removed ? "true" : "false"}
                  className="min-w-0 space-y-2 rounded-lg border border-stone-200 bg-white p-2"
                >
                  <p className={`break-words text-base font-semibold ${removed ? "text-stone-400 line-through" : "text-stone-900"}`}>
                    {l.retail
                      ? formatRetailLine(l.quantity, l.name, l.unitPriceVnd)
                      : `${l.name} · ${vnd(linePrice(l, tiers))}/suất`}
                    {l.retail ? (
                      <span data-testid="edit-line-total" className="ml-2 font-bold">
                        {vnd(lineTotalVnd(l.quantity, l.unitPriceVnd))}
                      </span>
                    ) : null}
                  </p>
                  {removed ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-stone-600">Đã bỏ {unit} này.</span>
                      <button
                        type="button"
                        onClick={() => setLine(l.id, { quantity: l.originalQuantity })}
                        className={`${BTN} border border-stone-300 bg-white text-stone-900`}
                      >
                        Giữ lại
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <label htmlFor={qtyId} className="text-sm text-stone-700">
                          Số {unit}
                        </label>
                        <button
                          type="button"
                          aria-label={l.retail ? `Giảm món ${l.name}` : `Giảm ${l.name}`}
                          onClick={() => setLine(l.id, { quantity: Math.max(0, l.quantity - 1) })}
                          className="min-h-[44px] min-w-[44px] rounded-lg border border-stone-300 bg-white text-lg font-bold"
                        >
                          −
                        </button>
                        <input
                          id={qtyId}
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={maxQty}
                          value={l.quantity}
                          onChange={(e) => {
                            const n = Number.parseInt(e.target.value, 10);
                            setLine(l.id, {
                              quantity: Number.isFinite(n) ? Math.min(maxQty, Math.max(0, n)) : 0,
                            });
                          }}
                          className="min-h-[44px] w-16 rounded-lg border border-stone-300 bg-white px-2 text-center text-base"
                        />
                        <button
                          type="button"
                          aria-label={l.retail ? `Tăng món ${l.name}` : `Tăng ${l.name}`}
                          disabled={l.quantity >= maxQty}
                          onClick={() => setLine(l.id, { quantity: Math.min(maxQty, l.quantity + 1) })}
                          className="min-h-[44px] min-w-[44px] rounded-lg border border-stone-300 bg-white text-lg font-bold disabled:opacity-40"
                        >
                          +
                        </button>
                        <button
                          type="button"
                          onClick={() => setLine(l.id, { quantity: 0 })}
                          className={`${BTN} border border-red-300 bg-white text-red-700`}
                        >
                          Bỏ {unit}
                        </button>
                      </div>
                      {!l.canIncrease ? (
                        <p data-testid="edit-no-increase" className="text-sm text-stone-600">
                          {noIncreaseMessage(l.noIncreaseReason, l.retail)}
                        </p>
                      ) : null}
                      {l.tierPick ? (
                        <fieldset data-testid="edit-tier" className="space-y-1">
                          <legend className="text-sm text-stone-700">Mức giá</legend>
                          <div className="flex flex-wrap gap-2">
                            {tiers.map((t) => {
                              const checked = l.tierId === t.id;
                              return (
                                <label
                                  key={t.id}
                                  className={`flex min-h-[44px] cursor-pointer items-center rounded-lg border px-3 text-base ${
                                    checked
                                      ? "border-stone-900 bg-stone-900 text-white"
                                      : "border-stone-300 bg-white text-stone-900"
                                  }`}
                                >
                                  <input
                                    type="radio"
                                    name={tierName}
                                    value={t.id}
                                    checked={checked}
                                    onChange={() => setLine(l.id, { tierId: t.id })}
                                    className="sr-only"
                                  />
                                  {vnd(t.priceVnd)}
                                </label>
                              );
                            })}
                          </div>
                          {l.tierId === null ? (
                            <p className="text-sm text-stone-600">
                              Giá suất này không còn là mức giá của quán. Muốn tăng suất, vui lòng chọn mức giá.
                            </p>
                          ) : null}
                        </fieldset>
                      ) : null}
                      <div className="space-y-1">
                        <label htmlFor={nameId} className="block text-sm text-stone-700">
                          Tên người đặt
                        </label>
                        <input
                          id={nameId}
                          type="text"
                          maxLength={nameMax}
                          value={l.ordererName}
                          onChange={(e) => setLine(l.id, { ordererName: e.target.value })}
                          className="min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 text-base"
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor={noteId} className="block text-sm text-stone-700">
                          Ghi chú
                        </label>
                        <textarea
                          id={noteId}
                          data-testid="edit-note"
                          rows={2}
                          maxLength={NOTE_MAX}
                          value={l.note}
                          placeholder="Ví dụ: ít cơm, không hành"
                          onChange={(e) => setLine(l.id, { note: e.target.value })}
                          className="min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base"
                        />
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="space-y-1">
            <label htmlFor={`point-${order.code}`} className="block text-sm font-medium text-stone-800">
              Điểm giao
            </label>
            <select
              id={`point-${order.code}`}
              value={pointId}
              onChange={(e) => setPointId(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 text-base"
            >
              {points.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <p data-testid="edit-total" className="text-base font-semibold text-stone-900">
            Tổng mới: {vnd(newTotal)}
          </p>
          {allRemoved ? (
            <p className="text-sm text-red-700">Bỏ hết suất thì đơn sẽ bị hủy.</p>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            <button type="submit" disabled={pending} className={`${BTN} bg-stone-900 text-white`}>
              {pending ? "Đang lưu..." : "Lưu thay đổi"}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setError(null);
                setMode("idle");
              }}
              className={`${BTN} border border-stone-300 bg-white text-stone-900`}
            >
              Thôi
            </button>
          </div>
        </form>
      ) : null}

      {mode === "cancel" ? (
        <div
          role="group"
          aria-label={`Xác nhận hủy đơn ${order.code}`}
          data-testid="order-cancel-confirm"
          className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-2"
        >
          <p className="text-base text-stone-900">Hủy đơn {order.code}? Quán sẽ được báo ngay.</p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={confirmCancel}
              className={`${BTN} bg-red-700 text-white`}
            >
              {pending ? "Đang hủy..." : "Xác nhận hủy"}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setError(null);
                setMode("idle");
              }}
              className={`${BTN} border border-stone-300 bg-white text-stone-900`}
            >
              Không hủy
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" data-testid="order-change-error" className="break-words text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
