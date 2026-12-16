"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  cartLineName,
  cartPortions,
  cartTotalVnd,
  cartUnit,
  emptyCart,
  lineKey,
  lineTotalVnd,
  removedLineMessage,
  type CartLineCheck,
  type CartSaleMode,
} from "@/lib/khach/cart";
import {
  cartToOrderLines,
  PLACE_ORDER_GENERIC_ERROR,
  type PlaceOrderActionResult,
} from "@/lib/khach/order";
import {
  forgetPhone,
  loadPhoneHistory,
  matchSavedPhones,
  rememberPhone,
  type SavedPhone,
} from "@/lib/order/phone-history";
import { validatePhone } from "@/lib/phone";
import { formatPriceVnd, formatRetailLine } from "@/lib/quan/format";
import { checkCartPricesAction, placeOrderAction } from "../../../dat-don/actions";
import { CartClearedNotice } from "../cart-panel";
import { useCart } from "../use-cart";

/**
 * UUID v4 cho khóa chống đặt trùng. `crypto.randomUUID` chỉ có trong secure
 * context (HTTPS/localhost); ngoài đó tạo từ `crypto.getRandomValues`.
 */
function newClientRequestId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface OrderDeliveryPoint {
  id: string;
  name: string;
  description: string | null;
}

const NAME_MAX = 60;

const input =
  "block min-h-[44px] w-full min-w-0 rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900";
const primaryBtn =
  "inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-amber-700 px-4 text-base font-bold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-50";
const secondaryBtn =
  "inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-stone-300 bg-white px-4 text-base font-semibold text-stone-900 hover:bg-stone-100 disabled:opacity-50";

type FieldErrors = Partial<Record<"phone" | "name" | "point", string>>;
type Done = Extract<PlaceOrderActionResult, { ok: true }>;
type Failure = { message: string; itemNames: string[] };

export function OrderForm({
  shopId,
  mode,
  isAcceptingOrders,
  deliveryPoints,
}: {
  shopId: string;
  /** Kiểu bán của quán; giỏ lưu với kiểu bán khác bị xóa. */
  mode: CartSaleMode;
  isAcceptingOrders: boolean;
  deliveryPoints: OrderDeliveryPoint[];
}) {
  const { cart, cleared, update } = useCart(shopId, mode);
  const unit = cartUnit(mode);
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [pointId, setPointId] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  /** Số đã đặt trên máy này (localStorage); đọc sau khi mount để khớp HTML của server. */
  const [savedPhones, setSavedPhones] = useState<SavedPhone[]>([]);
  /** Ẩn gợi ý sau khi chọn số hoặc bấm "Tiếp tục"; gõ lại thì hiện. */
  const [suggestHidden, setSuggestHidden] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** Kết quả tính lại giá theo DB ở lần bấm "Tiếp tục" gần nhất. */
  const [priceChecks, setPriceChecks] = useState<CartLineCheck[]>([]);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const inFlight = useRef(false);
  /** Khóa của lần bấm "Đặt đơn" chưa thành công, kèm dữ liệu đã gửi (để thử lại giữ khóa). */
  const pendingRequest = useRef<{ id: string; fingerprint: string } | null>(null);

  useEffect(() => {
    setSavedPhones(loadPhoneHistory());
  }, []);

  const portions = cartPortions(cart);
  const total = cartTotalVnd(cart);
  const point = deliveryPoints.find((p) => p.id === pointId) ?? null;

  const suggestions = suggestHidden ? [] : matchSavedPhones(savedPhones, phone);

  function onPhoneChange(value: string) {
    setPhone(value);
    setSuggestHidden(false);
    setErrors((e) => ({ ...e, phone: undefined }));
  }

  function pickSuggestion(s: SavedPhone) {
    setPhone(s.phone);
    setSuggestHidden(true);
    setErrors((e) => ({ ...e, phone: undefined }));
    if (s.deliveryPointId && deliveryPoints.some((p) => p.id === s.deliveryPointId)) {
      setPointId(s.deliveryPointId);
      setErrors((e) => ({ ...e, point: undefined }));
    }
  }

  function removeSuggestion(s: SavedPhone) {
    setSavedPhones(forgetPhone(s.phone));
  }

  async function goConfirm(event: React.FormEvent) {
    event.preventDefault();
    const next: FieldErrors = {};
    const p = validatePhone(phone);
    if (!p.ok) next.phone = p.message;
    const cleanName = name.trim().replace(/\s+/g, " ");
    if (!cleanName || cleanName.length > NAME_MAX) {
      next.name = `Vui lòng nhập tên người đặt (tối đa ${NAME_MAX} ký tự).`;
    }
    if (!point) next.point = "Vui lòng chọn điểm giao.";
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    if (p.ok) setPhone(p.phone);
    setName(cleanName);
    setSuggestHidden(true);
    setFailure(null);
    setCheckError(null);
    if (inFlight.current) return;
    inFlight.current = true;
    setChecking(true);
    try {
      // Màn xác nhận hiện giá server tính theo DB; dòng đổi giá được cập nhật vào
      // giỏ, dòng hết/ẩn/mất giá bị bỏ. Server vẫn tính lại giá khi đặt đơn.
      const result = await checkCartPricesAction(shopId, cart);
      if (!result.ok) {
        setCheckError(result.message);
        return;
      }
      if (result.changed) update(() => result.cart);
      setPriceChecks(result.lines);
      if (result.cart.lines.length > 0) setStep("confirm");
    } catch {
      setCheckError("Chưa kiểm được giá mới nhất. Vui lòng thử lại.");
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
  }

  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setFailure(null);
    const payload = {
      shopId,
      customerName: name,
      phone,
      deliveryPointId: pointId,
      lines: cartToOrderLines(cart),
    };
    // Mỗi lần bấm "Đặt đơn" một khóa mới; bấm lại (thử lại) với cùng thông tin và
    // giỏ thì giữ khóa cũ, để server trả đơn đã nhận thay vì đặt thêm.
    const fingerprint = JSON.stringify(payload);
    if (!pendingRequest.current || pendingRequest.current.fingerprint !== fingerprint) {
      pendingRequest.current = { id: newClientRequestId(), fingerprint };
    }
    try {
      const result = await placeOrderAction({ ...payload, clientRequestId: pendingRequest.current.id });
      if (result.ok) {
        pendingRequest.current = null;
        // Nhớ số và điểm giao trên máy này để lần sau gợi ý (không gửi đi đâu).
        setSavedPhones(rememberPhone(payload.phone, payload.deliveryPointId));
        // Chỉ xóa giỏ khi server đã nhận đơn.
        update(() => emptyCart());
        setDone(result);
      } else {
        setFailure({ message: result.message, itemNames: result.itemNames });
      }
    } catch {
      setFailure({ message: PLACE_ORDER_GENERIC_ERROR, itemNames: [] });
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <section
        data-testid="order-done"
        aria-labelledby="order-done-title"
        className="space-y-3 rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-4"
      >
        <h2 id="order-done-title" className="text-lg font-bold text-emerald-900">
          Cảm ơn bạn đã đặt đơn!
        </h2>
        <p className="text-base text-stone-900">
          Mã đơn:{" "}
          <span data-testid="order-code" className="font-mono text-xl font-bold tracking-wider">
            {done.code}
          </span>
        </p>
        {done.splitFromFull ? (
          <p data-testid="order-done-split" className="text-sm text-stone-700">
            Đơn chung của số này đã đủ 50 suất, phần của bạn được đặt thành
            đơn mới mã <span className="font-mono font-bold">{done.code}</span>.
          </p>
        ) : done.merged ? (
          <p className="text-sm text-stone-700">
            Lần đặt này được gộp vào đơn bạn đã đặt trước đó ở bữa này.
          </p>
        ) : null}
        <p className="text-base text-stone-900">
          Tổng tiền đơn:{" "}
          <span data-testid="order-done-total" className="whitespace-nowrap font-bold tabular-nums">
            {formatPriceVnd(done.totalVnd)}
          </span>
        </p>
        <p className="text-sm text-stone-700">Thanh toán khi nhận hàng. Hãy giữ mã đơn để tra cứu.</p>
        <Link href="/tra-cuu" className={secondaryBtn}>
          Tra cứu đơn
        </Link>
        <Link href={`/quan/${shopId}`} className={secondaryBtn}>
          Về trang quán
        </Link>
      </section>
    );
  }

  const priceChanged = new Map(
    priceChecks.flatMap((c) => (c.status === "PRICE_CHANGED" ? [[c.key, c] as const] : [])),
  );
  const removed = priceChecks.filter((c) => c.status === "REMOVED");
  const removedNotice =
    removed.length > 0 ? (
      <div
        role="alert"
        data-testid="order-removed"
        className="min-w-0 space-y-1 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800"
      >
        <p className="font-semibold">Đã bỏ khỏi giỏ vì không đặt được:</p>
        <ul className="list-disc pl-5">
          {removed.map((c) => (
            <li key={c.key} className="break-words">
              {c.name}: {removedLineMessage(c.reason)}
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  const priceNotice =
    priceChanged.size > 0 ? (
      <p
        role="status"
        data-testid="order-price-updated"
        className="rounded-xl border border-amber-400 bg-amber-100 p-3 text-sm font-semibold text-amber-900"
      >
        Giá đã cập nhật theo giá mới của quán. Vui lòng xem lại tổng tiền.
      </p>
    ) : null;

  if (cart.lines.length === 0) {
    return (
      <section data-testid="order-empty" className="space-y-3">
        {cleared ? <CartClearedNotice /> : null}
        {removedNotice}
        <p className="text-base text-stone-700">
          Giỏ đang trống. Hãy chọn {unit} trước khi đặt đơn.
        </p>
        <Link href={`/quan/${shopId}`} className={secondaryBtn}>
          Chọn {unit}
        </Link>
      </section>
    );
  }

  const closedNotice = isAcceptingOrders ? null : (
    <p
      role="alert"
      data-testid="order-closed"
      className="rounded-xl border border-stone-300 bg-stone-100 p-3 text-sm font-semibold text-stone-800"
    >
      Quán chưa nhận đơn lúc này nên chưa đặt được. Giỏ của bạn vẫn được giữ.
    </p>
  );

  const summary = (
    <section
      aria-labelledby="order-summary"
      data-testid="order-summary"
      className="min-w-0 space-y-2 rounded-2xl border-2 border-amber-300 bg-amber-50 p-3"
    >
      <h2 id="order-summary" className="text-base font-bold text-stone-900">
        {mode === "ITEM" ? "Món đã chọn" : "Suất đã chọn"}
      </h2>
      <ul className="space-y-1">
        {cart.lines.map((line) => (
          <li
            key={lineKey(line)}
            data-order-line={lineKey(line)}
            className="flex min-w-0 items-start justify-between gap-2 text-sm text-stone-900"
          >
            <span className="min-w-0 break-words">
              {line.kind === "item" ? (
                <span data-testid="order-line-retail">
                  {formatRetailLine(line.quantity, cartLineName(line), line.unitPriceVnd)}
                </span>
              ) : (
                <>
                  {cartLineName(line)} × {line.quantity}
                </>
              )}
              {priceChanged.has(lineKey(line)) ? (
                <span data-testid="order-line-price-updated" className="block text-xs font-semibold text-amber-800">
                  Giá đã cập nhật (trước:{" "}
                  <span className="whitespace-nowrap">
                    {formatPriceVnd(priceChanged.get(lineKey(line))!.oldUnitPriceVnd)}
                  </span>
                  )
                </span>
              ) : null}
              {line.note ? (
                <span data-testid="order-line-note" className="block text-xs text-stone-600">
                  Ghi chú: {line.note}
                </span>
              ) : null}
            </span>
            <span data-testid="order-line-total" className="shrink-0 whitespace-nowrap font-semibold tabular-nums">
              {formatPriceVnd(lineTotalVnd(line))}
            </span>
          </li>
        ))}
      </ul>
      <p className="flex items-center justify-between gap-2 border-t border-amber-200 pt-2 text-base font-bold text-stone-900">
        <span data-testid="order-portions">
          {portions} {unit}
        </span>
        <span>
          Tổng: <span data-testid="order-total" className="whitespace-nowrap tabular-nums">{formatPriceVnd(total)}</span>
        </span>
      </p>
    </section>
  );

  if (step === "confirm" && point) {
    return (
      <div className="space-y-4" data-testid="order-confirm">
        {closedNotice}
        <h2 className="text-lg font-bold text-stone-900">Xác nhận đơn</h2>
        {removedNotice}
        {priceNotice}
        {summary}
        <dl className="min-w-0 space-y-1 rounded-2xl border border-stone-200 bg-white p-3 text-sm">
          <div className="flex min-w-0 gap-2">
            <dt className="shrink-0 text-stone-600">Người đặt:</dt>
            <dd data-testid="confirm-name" className="min-w-0 break-words font-semibold">
              {name}
            </dd>
          </div>
          <div className="flex min-w-0 gap-2">
            <dt className="shrink-0 text-stone-600">Số điện thoại:</dt>
            <dd data-testid="confirm-phone" className="min-w-0 break-words font-semibold">
              {phone}
            </dd>
          </div>
          <div className="flex min-w-0 gap-2">
            <dt className="shrink-0 text-stone-600">Điểm giao:</dt>
            <dd data-testid="confirm-point" className="min-w-0 break-words font-semibold">
              {point.name}
            </dd>
          </div>
        </dl>
        <p className="text-sm text-stone-700">
          Thanh toán khi nhận hàng. Giá được quán xác nhận lại khi gửi đơn.
        </p>
        {failure ? (
          <div
            role="alert"
            data-testid="order-error"
            className="space-y-1 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800"
          >
            <p className="font-semibold">{failure.message}</p>
            {failure.itemNames.length > 0 ? (
              <ul className="list-disc pl-5">
                {failure.itemNames.map((n) => (
                  <li key={n} className="break-words">
                    {n}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <button type="button" className={primaryBtn} onClick={submit} disabled={submitting}>
          {submitting ? "Đang gửi đơn…" : "Đặt đơn"}
        </button>
        <button
          type="button"
          className={secondaryBtn}
          onClick={() => setStep("form")}
          disabled={submitting}
        >
          Sửa thông tin
        </button>
        <Link href={`/quan/${shopId}`} className={secondaryBtn}>
          Sửa giỏ hàng
        </Link>
      </div>
    );
  }

  return (
    <form className="space-y-4" onSubmit={goConfirm} noValidate data-testid="order-form">
      {closedNotice}
      {summary}

      <div className="space-y-1">
        <label htmlFor="order-phone" className="block text-sm font-semibold text-stone-900">
          Số điện thoại
        </label>
        <input
          id="order-phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={phone}
          onChange={(e) => onPhoneChange(e.target.value)}
          aria-invalid={errors.phone ? true : undefined}
          aria-describedby={errors.phone ? "order-phone-error" : undefined}
          className={input}
        />
        {errors.phone ? (
          <p id="order-phone-error" role="alert" className="text-sm text-red-700">
            {errors.phone}
          </p>
        ) : null}
        {suggestions.length > 0 ? (
          <ul aria-label="Số đã đặt trên máy này" data-testid="phone-suggestions" className="space-y-1">
            {suggestions.map((s) => {
              const lastPoint = s.deliveryPointId
                ? (deliveryPoints.find((p) => p.id === s.deliveryPointId) ?? null)
                : null;
              return (
                <li key={s.phone} className="flex min-w-0 items-stretch gap-2">
                  <button
                    type="button"
                    onClick={() => pickSuggestion(s)}
                    className="flex min-h-[44px] min-w-0 flex-1 flex-col items-start justify-center rounded-lg border border-amber-300 bg-amber-50 px-3 py-1 text-left hover:bg-amber-100"
                  >
                    <span className="font-mono text-base font-semibold text-stone-900">{s.phone}</span>
                    {lastPoint ? (
                      <span className="min-w-0 break-words text-xs text-stone-600">
                        Giao lần trước: {lastPoint.name}
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeSuggestion(s)}
                    aria-label={`Xóa ${s.phone}`}
                    className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-800 hover:bg-stone-100"
                  >
                    Xóa
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

      <div className="space-y-1">
        <label htmlFor="order-name" className="block text-sm font-semibold text-stone-900">
          Tên người đặt
        </label>
        <input
          id="order-name"
          type="text"
          autoComplete="name"
          maxLength={NAME_MAX}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setErrors((er) => ({ ...er, name: undefined }));
          }}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? "order-name-error" : undefined}
          className={input}
        />
        {errors.name ? (
          <p id="order-name-error" role="alert" className="text-sm text-red-700">
            {errors.name}
          </p>
        ) : null}
      </div>

      <div className="space-y-1">
        <label htmlFor="order-point" className="block text-sm font-semibold text-stone-900">
          Điểm giao
        </label>
        <select
          id="order-point"
          value={pointId}
          onChange={(e) => {
            setPointId(e.target.value);
            setErrors((er) => ({ ...er, point: undefined }));
          }}
          aria-invalid={errors.point ? true : undefined}
          aria-describedby={errors.point ? "order-point-error" : undefined}
          className={input}
        >
          <option value="">— Chọn điểm giao —</option>
          {deliveryPoints.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {point?.description ? (
          <p className="break-words text-xs text-stone-600">{point.description}</p>
        ) : null}
        {deliveryPoints.length === 0 ? (
          <p className="text-sm text-stone-600">Chưa có điểm giao nào đang dùng.</p>
        ) : null}
        {errors.point ? (
          <p id="order-point-error" role="alert" className="text-sm text-red-700">
            {errors.point}
          </p>
        ) : null}
      </div>

      {checkError ? (
        <p role="alert" data-testid="order-check-error" className="text-sm text-red-700">
          {checkError}
        </p>
      ) : null}
      <button type="submit" className={primaryBtn} disabled={!isAcceptingOrders || checking}>
        {checking ? "Đang kiểm giá…" : "Tiếp tục"}
      </button>
    </form>
  );
}
