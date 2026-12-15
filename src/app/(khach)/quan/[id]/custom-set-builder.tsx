"use client";

import { useId, useMemo, useState } from "react";
import {
  CART_MAX_PORTIONS,
  NOTE_MAX,
  normalizeNote,
  remainingPortions,
  type CartItem,
} from "@/lib/khach/cart";
import {
  checkTierLimits,
  tierLimitViolationMessage,
  tierLimitViolationTail,
  type TierLimitRule,
} from "@/lib/order/tier-limits";
import { formatPriceVnd } from "@/lib/quan/format";
import { ShopImage } from "../../shop-image";
import { CollapsibleNote } from "./collapsible-note";
import { useCart } from "./use-cart";

export interface BuilderDish {
  id: string;
  name: string;
  imageUrl: string | null;
  /** Nhóm món của quán; null = "Không tính" (không đếm vào giới hạn). */
  groupId?: string | null;
}

export interface BuilderGroup {
  id: string;
  name: string;
}

export interface BuilderPriceTier {
  id: string;
  priceVnd: number;
  /** Giới hạn món của mức; null/thiếu = mức chưa cấu hình (không giới hạn). */
  limit?: TierLimitRule | null;
}

/**
 * Tự chọn suất: lưới card món (ảnh, nhóm, tên, ô tick; chạm cả card để tick).
 * Thanh dính ở đáy màn hình: số món đã chọn và đếm theo nhóm ("Mặn 2/3 · Rau
 * 1/2"), các mức giá của quán, ghi chú và nút "Thêm suất vào giỏ" (thêm 1 suất)
 * để khách không phải cuộn lên. Bắt buộc chọn một mức giá; giá suất = giá mức
 * đó (server tính lại và kiểm lại giới hạn).
 *
 * Giới hạn món theo mức (hàm dùng chung `checkTierLimits`): mức không hợp với
 * các món đang chọn bị mờ kèm lý do ngắn; đã chọn mức thì tick vượt giới hạn bị
 * chặn kèm câu báo ("Suất 35.000 đ tối đa 2 món mặn"). Mức chưa cấu hình giới
 * hạn thì chọn bao nhiêu món cũng được. Trang chỉ hiện builder khi quán có ít
 * nhất một mức giá.
 */
export function CustomSetBuilder({
  shopId,
  dishes,
  groups = [],
  priceTiers,
}: {
  shopId: string;
  dishes: BuilderDish[];
  groups?: BuilderGroup[];
  priceTiers: BuilderPriceTier[];
}) {
  const { cart, add } = useCart(shopId, "COMBO");
  const uid = useId();
  const [noteKey, setNoteKey] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [tierId, setTierId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const selected = useMemo(() => dishes.filter((d) => picked.includes(d.id)), [dishes, picked]);
  const tier = priceTiers.find((t) => t.id === tierId) ?? null;
  const room = remainingPortions(cart);
  const groupNames = useMemo(
    () => Object.fromEntries(groups.map((g) => [g.id, g.name])) as Record<string, string>,
    [groups],
  );
  const toLimitDish = (d: BuilderDish) => ({
    groupId: d.groupId && groupNames[d.groupId] !== undefined ? d.groupId : null,
  });
  const check = checkTierLimits(selected.map(toLimitDish), tier?.limit);
  const hasLimits = priceTiers.some((t) => t.limit);

  const item: CartItem | null =
    selected.length === 0 || !tier || !check.ok
      ? null
      : {
          kind: "custom",
          dishIds: selected.map((d) => d.id),
          dishNames: selected.map((d) => d.name),
          priceTierId: tier.id,
          unitPriceVnd: tier.priceVnd,
        };

  function toggle(id: string, checked: boolean) {
    if (checked && tier?.limit && !picked.includes(id)) {
      const dish = dishes.find((d) => d.id === id);
      const next = checkTierLimits(
        [...selected, ...(dish ? [dish] : [])].map(toLimitDish),
        tier.limit,
      );
      if (!next.ok) {
        setMessage({
          text: tierLimitViolationMessage(tier.priceVnd, next.violations[0], groupNames),
          error: true,
        });
        return;
      }
    }
    setPicked((cur) =>
      checked ? (cur.includes(id) ? cur : [...cur, id]) : cur.filter((x) => x !== id),
    );
    setMessage(null);
  }

  function handleAdd() {
    if (!item || room < 1) return;
    const normalized = normalizeNote(note);
    if (!normalized) {
      setMessage({ text: `Ghi chú tối đa ${NOTE_MAX} ký tự.`, error: true });
      return;
    }
    const result = add({ ...item, note: normalized.note }, 1);
    if (result.ok) {
      setMessage({ text: "Đã thêm 1 suất vào giỏ.", error: false });
      setPicked([]);
      setTierId(null);
      setNote("");
      setNoteKey((k) => k + 1);
    } else if (result.reason === "LIMIT") {
      setMessage({ text: `Giỏ tối đa ${CART_MAX_PORTIONS} suất.`, error: true });
    } else {
      setMessage({ text: "Không thêm được suất này.", error: true });
    }
  }

  function chooseTier(t: BuilderPriceTier, reason: string | null) {
    if (t.id === tierId) {
      setTierId(null);
      setMessage(null);
      return;
    }
    if (reason) {
      setMessage({ text: `Suất ${formatPriceVnd(t.priceVnd)} ${reason}.`, error: true });
      return;
    }
    setTierId(t.id);
    setMessage(null);
  }

  // Đếm theo nhóm: nhóm có món đang chọn hoặc có giới hạn ở mức đang chọn.
  const groupCounts = groups
    .map((g) => ({
      id: g.id,
      name: g.name,
      count: check.counts[g.id] ?? 0,
      max: tier?.limit?.groupMax[g.id],
    }))
    .filter((g) => g.count > 0 || g.max !== undefined);
  const maxTotal = tier?.limit?.maxTotal ?? null;

  if (dishes.length === 0 || priceTiers.length === 0) {
    return <p className="text-sm text-stone-600">Quán chưa có món để tự chọn.</p>;
  }

  let hint: string | null = null;
  if (room === 0) hint = `Giỏ đã đủ ${CART_MAX_PORTIONS} suất.`;
  else if (selected.length === 0) hint = "Chạm vào món để chọn.";
  else if (!tier) hint = "Chọn mức giá cho suất.";

  return (
    <div className="min-w-0" data-testid="custom-set">
      <fieldset className="min-w-0">
        <legend className="text-sm text-stone-700">
          {hasLimits
            ? "Chạm vào món muốn có trong một suất. Mỗi mức giá có số món tối đa theo nhóm."
            : "Chạm vào món muốn có trong một suất, chọn bao nhiêu món cũng được."}
        </legend>
        <ul className="mt-2 grid min-w-0 grid-cols-2 gap-2">
          {dishes.map((dish) => {
            const checked = picked.includes(dish.id);
            const nameId = `${uid}-dish-${dish.id}`;
            const groupName = dish.groupId ? groupNames[dish.groupId] : undefined;
            return (
              <li key={dish.id} data-builder-dish-id={dish.id} className="min-w-0">
                <label
                  data-checked={checked ? "true" : "false"}
                  className={`relative block h-full min-h-[44px] cursor-pointer overflow-hidden rounded-xl border-2 bg-white ${
                    checked ? "border-amber-600 ring-2 ring-amber-300" : "border-stone-200"
                  }`}
                >
                  <div aria-hidden="true">
                    <ShopImage
                      src={dish.imageUrl}
                      name={dish.name}
                      className="block aspect-[4/3] w-full"
                    />
                  </div>
                  <input
                    type="checkbox"
                    aria-labelledby={nameId}
                    className="absolute right-2 top-2 h-6 w-6 accent-amber-600"
                    checked={checked}
                    onChange={(e) => toggle(dish.id, e.target.checked)}
                  />
                  {groupName ? (
                    <span
                      data-testid="builder-dish-group"
                      className="mx-2 mt-2 inline-block max-w-[calc(100%-1rem)] break-words rounded-md bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900"
                    >
                      {groupName}
                    </span>
                  ) : null}
                  <span
                    id={nameId}
                    className="block min-w-0 break-words px-2 py-2 text-sm font-semibold text-stone-900"
                  >
                    {dish.name}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>

      <div
        data-testid="custom-set-bar"
        className="sticky bottom-0 z-20 -mx-4 mt-3 min-w-0 space-y-2 border-t-2 border-amber-300 bg-white px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 shadow-[0_-4px_12px_rgba(0,0,0,0.08)]"
      >
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
          <p className="text-base font-bold text-stone-900" data-testid="custom-set-count">
            Đã chọn {selected.length} món
          </p>
          {groupCounts.length > 0 || maxTotal !== null ? (
            <p
              data-testid="custom-set-group-counts"
              className="break-words text-sm font-semibold text-stone-800"
            >
              {[
                ...groupCounts.map((g) =>
                  g.max === undefined ? `${g.name} ${g.count}` : `${g.name} ${g.count}/${g.max}`,
                ),
                ...(maxTotal !== null ? [`Tổng ${check.total}/${maxTotal}`] : []),
              ].join(" · ")}
            </p>
          ) : null}
        </div>
        <div
          role="group"
          aria-label="Mức giá suất"
          className="-mx-4 flex min-w-0 gap-2 overflow-x-auto px-4"
        >
          {priceTiers.map((t) => {
            const active = t.id === tierId;
            const fit = active ? null : checkTierLimits(selected.map(toLimitDish), t.limit);
            const reason =
              fit && !fit.ok ? tierLimitViolationTail(fit.violations[0], groupNames) : null;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={active}
                aria-disabled={reason ? true : undefined}
                data-tier-fits={reason ? "false" : "true"}
                onClick={() => chooseTier(t, reason)}
                className={`flex min-h-[44px] min-w-[44px] shrink-0 flex-col items-center justify-center rounded-lg border-2 px-3 font-semibold ${
                  active
                    ? "border-amber-700 bg-amber-700 text-white"
                    : reason
                      ? "border-stone-200 bg-stone-100 text-stone-500 opacity-60"
                      : "border-stone-300 bg-white text-stone-900 hover:bg-stone-100"
                }`}
              >
                <span className="text-base">{formatPriceVnd(t.priceVnd)}</span>
                {reason ? (
                  <span data-testid="tier-reason" className="whitespace-nowrap text-xs font-normal">
                    {reason}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <div className="flex min-w-0 flex-wrap items-start gap-2">
          <div className={note.length > 0 ? "basis-full" : "shrink-0"}>
            <CollapsibleNote
              key={noteKey}
              value={note}
              onChange={(v) => {
                setNote(v);
                setMessage(null);
              }}
            />
          </div>
          <button
            type="button"
            disabled={!item || room < 1}
            onClick={handleAdd}
            className="min-h-[44px] min-w-0 flex-1 rounded-xl bg-amber-700 px-3 text-base font-bold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-50"
          >
            Thêm suất vào giỏ
          </button>
        </div>
        {message ? (
          <p
            role={message.error ? "alert" : "status"}
            className={`break-words text-sm ${message.error ? "text-red-700" : "text-emerald-700"}`}
          >
            {message.text}
          </p>
        ) : hint ? (
          <p className="text-xs text-stone-600">{hint}</p>
        ) : null}
      </div>
    </div>
  );
}
