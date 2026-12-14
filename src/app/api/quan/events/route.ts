import { AuthError, requireSeller } from "@/lib/auth/guards";
import { createShopEventStream } from "@/lib/order/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * SSE cho trang Đơn của quán. Chỉ tài khoản SELLER; shopId lấy từ session,
 * nên mỗi kết nối chỉ nhận sự kiện của quán mình.
 */
export async function GET(request: Request): Promise<Response> {
  let shopId: string;
  try {
    const session = await requireSeller();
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

  return new Response(createShopEventStream({ shopId, signal: request.signal }), {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
