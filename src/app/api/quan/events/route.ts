import {
  getSessionCookieName,
  readSessionToken,
  type ReadonlyCookieStore,
} from "@/lib/auth/cookie";
import { AuthError, requireSeller, type GuardDeps } from "@/lib/auth/guards";
import { createShopEventStream } from "@/lib/order/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isCookieStore(value: unknown): value is ReadonlyCookieStore {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ReadonlyCookieStore).get === "function"
  );
}

function readCookieFromHeader(header: string, name: string): string | null {
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) {
      const raw = part.slice(eq + 1).trim();
      if (!raw) return null;
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

/**
 * Trích token phiên ngay khi mở request để các lần kiểm tra định kỳ trong luồng
 * SSE không phụ thuộc vào ngữ cảnh `next/headers` sau khi handler đã trả về.
 */
function resolveGuardDeps(request: Request): GuardDeps | undefined {
  const maybeCookies = (request as { cookies?: unknown }).cookies;
  if (isCookieStore(maybeCookies)) {
    return { token: readSessionToken(maybeCookies) };
  }
  const cookieHeader = request.headers.get("cookie");
  if (cookieHeader !== null) {
    return { token: readCookieFromHeader(cookieHeader, getSessionCookieName()) };
  }
  return undefined;
}

/**
 * SSE cho trang Đơn của quán. Chỉ tài khoản SELLER; shopId lấy từ session,
 * nên mỗi kết nối chỉ nhận sự kiện của quán mình. Mỗi nhịp heartbeat kiểm tra
 * lại phiên và đóng luồng ngay nếu phiên/tài khoản không còn hợp lệ hoặc quán
 * đã bị khóa (validateSession thu hồi phiên khi quán khóa).
 */
export async function GET(request: Request): Promise<Response> {
  const guardDeps = resolveGuardDeps(request);
  let shopId: string;
  try {
    const session = await requireSeller(guardDeps);
    shopId = session.user.shopId;
  } catch (err) {
    if (err instanceof AuthError) {
      return new Response(JSON.stringify({ error: err.message }), {
        status: err.status,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }
    throw err;
  }

  const checkSession = async (): Promise<boolean> => {
    try {
      const current = await requireSeller(guardDeps);
      return current.user.shopId === shopId;
    } catch {
      return false;
    }
  };

  return new Response(
    createShopEventStream({ shopId, signal: request.signal, checkSession }),
    {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    },
  );
}
