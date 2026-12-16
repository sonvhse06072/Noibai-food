import { createRequestRateLimiter, type RequestRateLimiter } from "@/lib/auth/ratelimit";
import { DIRECT_CLIENT_KEY } from "@/lib/client-ip";

/** Theo IP: tối đa 60 lần đặt trong 10 phút (Owner chọn 1B ở #147). */
export const PLACE_IP_LIMIT = 60;
export const PLACE_IP_WINDOW_MS = 10 * 60 * 1000;
/** Theo số điện thoại: tối đa 20 dòng Order mỗi (bữa của quán, số). Gộp đơn không tính. */
export const PLACE_PHONE_ORDER_LIMIT = 20;

export const PLACE_IP_LIMIT_MESSAGE =
  "Bạn đặt đơn quá nhiều lần trong thời gian ngắn. Vui lòng đợi vài phút rồi thử lại.";
export const PLACE_PHONE_LIMIT_MESSAGE =
  "Số điện thoại này đã đạt giới hạn số đơn trong bữa này. Vui lòng liên hệ quán.";

const ipLimiter = createRequestRateLimiter(PLACE_IP_LIMIT, PLACE_IP_WINDOW_MS);

/**
 * Lấy một lượt đặt của IP. Trả true khi được phép. IP là khóa chung `direct`
 * (không biết địa chỉ khách) thì không giới hạn, tránh một người khóa cả quán.
 */
export function takePlaceIpSlot(
  ip: string,
  now?: Date,
  limiter: RequestRateLimiter = ipLimiter,
): boolean {
  if (ip === DIRECT_CLIENT_KEY) return true;
  return limiter.take(ip, now);
}

/** Tạo hàm "lấy lượt" cho một IP, truyền vào `placeOrder` qua deps. */
export function ipSlotTaker(ip: string, limiter?: RequestRateLimiter): () => boolean {
  return () => takePlaceIpSlot(ip, undefined, limiter);
}
