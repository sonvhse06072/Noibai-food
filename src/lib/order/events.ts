/**
 * Bus sự kiện trong process, theo shopId. Route SSE `/api/quan/events` đăng ký
 * nghe đúng shop của session; `placeOrder`, `amendOrder`/hủy đơn và
 * `advanceOrderStatus`, `rejectOrder`, `undoOrderStatus` phát sự kiện sau khi commit.
 *
 * Bus nằm trên `globalThis` để mọi bundle của Next.js (route handler, server
 * action) trong cùng process dùng chung một bản. Chỉ đúng khi chạy một process;
 * khi mở rộng nhiều process cần thay bằng Postgres LISTEN/NOTIFY hoặc tương tự.
 */

export type ShopEventType =
  | "ORDER_NEW"
  | "ORDER_MERGED"
  | "ORDER_AMENDED"
  | "ORDER_CANCELLED"
  /** Quán đổi trạng thái đơn: máy khác của cùng quán tải lại, không kêu chuông. */
  | "ORDER_STATUS";

export interface ShopEvent {
  type: ShopEventType;
  orderId: string;
  /** Thời điểm phát (ISO). */
  at: string;
}

export type ShopEventListener = (event: ShopEvent) => void;

type Bus = Map<string, Set<ShopEventListener>>;

const globalForBus = globalThis as unknown as { __noibaiShopEventBus?: Bus };

function bus(): Bus {
  if (!globalForBus.__noibaiShopEventBus) globalForBus.__noibaiShopEventBus = new Map();
  return globalForBus.__noibaiShopEventBus;
}

/** Nghe sự kiện của một quán. Trả hàm hủy đăng ký. */
export function subscribeShopEvents(shopId: string, listener: ShopEventListener): () => void {
  const map = bus();
  let set = map.get(shopId);
  if (!set) {
    set = new Set();
    map.set(shopId, set);
  }
  set.add(listener);
  return () => {
    const current = map.get(shopId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) map.delete(shopId);
  };
}

/**
 * Phát sự kiện cho mọi kết nối của quán `shopId` (không tới quán khác).
 * Lỗi của một listener không chặn listener khác và không ném ra ngoài.
 * Trả số listener đã nhận.
 */
export function publishShopEvent(shopId: string, type: ShopEventType, orderId: string): number {
  const set = bus().get(shopId);
  if (!set || set.size === 0) return 0;
  const event: ShopEvent = { type, orderId, at: new Date().toISOString() };
  let delivered = 0;
  for (const listener of [...set]) {
    try {
      listener(event);
      delivered++;
    } catch (err) {
      console.error("shop event listener failed", err);
    }
  }
  return delivered;
}

/** Số listener đang nghe một quán (dùng cho test). */
export function shopListenerCount(shopId: string): number {
  return bus().get(shopId)?.size ?? 0;
}

/* ---------- Định dạng SSE ---------- */

export const SSE_HEARTBEAT_MS = 15_000;
/** Gợi ý cho EventSource thời gian chờ trước khi tự nối lại. */
export const SSE_RETRY_MS = 2_000;

const encoder = new TextEncoder();

export function sseMessage(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export interface ShopEventStreamOptions {
  shopId: string;
  /** Hủy khi client ngắt kết nối. */
  signal?: AbortSignal;
  heartbeatMs?: number;
  /**
   * Kiểm tra phiên còn hợp lệ hay không ở mỗi nhịp heartbeat. Trả `false`
   * hoặc ném lỗi thì đóng luồng ngay và hủy đăng ký nghe sự kiện.
   */
  checkSession?: () => Promise<boolean> | boolean;
}

/**
 * Luồng SSE cho một quán: gửi `ready` khi mở, `order` cho mỗi sự kiện, và
 * `ping` định kỳ để giữ kết nối qua proxy (client dùng nó để phát hiện mất kết nối).
 * Nếu có `checkSession`, mỗi nhịp sẽ kiểm tra lại phiên và đóng luồng khi hết hiệu lực.
 */
export function createShopEventStream({
  shopId,
  signal,
  heartbeatMs = SSE_HEARTBEAT_MS,
  checkSession,
}: ShopEventStreamOptions): ReadableStream<Uint8Array> {
  let cleanup: (() => void) | null = null;

  return new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let checking = false;
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          stop();
        }
      };
      const unsubscribe = subscribeShopEvents(shopId, (event) => send(sseMessage("order", event)));
      const closeStream = () => {
        stop();
        try {
          controller.close();
        } catch {
          // đã đóng
        }
      };
      const onHeartbeat = () => {
        if (closed) return;
        if (!checkSession) {
          send(sseMessage("ping", {}));
          return;
        }
        if (checking) return;
        checking = true;
        void Promise.resolve()
          .then(() => checkSession())
          .then(
            (valid) => {
              checking = false;
              if (closed) return;
              if (!valid) {
                closeStream();
                return;
              }
              send(sseMessage("ping", {}));
            },
            () => {
              checking = false;
              if (!closed) closeStream();
            },
          );
      };
      const timer = setInterval(onHeartbeat, heartbeatMs);
      function stop() {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        unsubscribe();
        signal?.removeEventListener("abort", closeStream);
      }
      cleanup = stop;

      if (signal?.aborted) {
        closeStream();
        return;
      }
      signal?.addEventListener("abort", closeStream);
      send(`retry: ${SSE_RETRY_MS}\n\n`);
      send(sseMessage("ready", { at: new Date().toISOString() }));
    },
    cancel() {
      cleanup?.();
    },
  });
}
