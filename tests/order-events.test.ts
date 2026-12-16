import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaceOrderDb, PlaceOrderResult } from "@/lib/order/place";

const requireSeller = vi.fn();
vi.mock("@/lib/auth/guards", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/guards")>();
  return { ...actual, requireSeller };
});

const { AuthError } = await import("@/lib/auth/guards");
const events = await import("@/lib/order/events");
const { placeOrder } = await import("@/lib/order/place");
const { GET } = await import("@/app/api/quan/events/route");

const {
  createShopEventStream,
  publishShopEvent,
  shopListenerCount,
  subscribeShopEvents,
} = events;

const decoder = new TextDecoder();

/** Đọc luồng SSE cho tới khi gặp `count` khối (ngăn bằng dòng trống). */
async function readBlocks(reader: ReadableStreamDefaultReader<Uint8Array>, count: number) {
  let buf = "";
  const blocks: string[] = [];
  while (blocks.length < count) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) >= 0 && blocks.length < count) {
      blocks.push(buf.slice(0, idx));
      buf = buf.slice(idx + 2);
    }
  }
  return blocks;
}

function parseBlock(block: string): { event?: string; data?: unknown } {
  const out: { event?: string; data?: unknown } = {};
  for (const line of block.split("\n")) {
    if (line.startsWith("event: ")) out.event = line.slice(7);
    if (line.startsWith("data: ")) out.data = JSON.parse(line.slice(6));
  }
  return out;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("bus sự kiện theo quán", () => {
  it("chỉ listener của đúng quán nhận sự kiện", () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = subscribeShopEvents("shop-a", a);
    const offB = subscribeShopEvents("shop-b", b);

    expect(publishShopEvent("shop-a", "ORDER_NEW", "ord-1")).toBe(1);
    expect(a).toHaveBeenCalledTimes(1);
    expect(a.mock.calls[0][0]).toMatchObject({ type: "ORDER_NEW", orderId: "ord-1" });
    expect(b).not.toHaveBeenCalled();

    publishShopEvent("shop-b", "ORDER_MERGED", "ord-2");
    expect(b).toHaveBeenCalledTimes(1);
    expect(a).toHaveBeenCalledTimes(1);

    offA();
    offB();
    expect(shopListenerCount("shop-a")).toBe(0);
    expect(publishShopEvent("shop-a", "ORDER_NEW", "ord-3")).toBe(0);
    expect(a).toHaveBeenCalledTimes(1);
  });

  it("lỗi của một listener không chặn listener khác", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const bad = vi.fn(() => {
      throw new Error("hỏng");
    });
    const good = vi.fn();
    const off1 = subscribeShopEvents("shop-x", bad);
    const off2 = subscribeShopEvents("shop-x", good);
    expect(() => publishShopEvent("shop-x", "ORDER_NEW", "o")).not.toThrow();
    expect(good).toHaveBeenCalledTimes(1);
    off1();
    off2();
    spy.mockRestore();
  });
});

describe("luồng SSE", () => {
  it("quán đổi trạng thái đơn: luồng SSE của đúng quán nhận ORDER_STATUS, quán khác không", async () => {
    const { advanceOrderStatus } = await import("@/lib/order/status");
    const row = { id: "ord-st", shopId: "s-st-a", status: "NEW" };
    const tx = {
      order: {
        findFirst: async ({ where }: { where: { id: string; shopId: string } }) =>
          where.id === row.id && where.shopId === row.shopId ? { id: row.id, status: row.status } : null,
        updateMany: async ({ data }: { data: { status: string } }) => {
          row.status = data.status;
          return { count: 1 };
        },
      },
    };
    const db = { $transaction: async <T>(fn: (t: never) => Promise<T>) => fn(tx as never) };

    const acA = new AbortController();
    const acB = new AbortController();
    const readerA = createShopEventStream({ shopId: "s-st-a", signal: acA.signal }).getReader();
    const readerB = createShopEventStream({ shopId: "s-st-b", signal: acB.signal }).getReader();
    await readBlocks(readerA, 2);
    await readBlocks(readerB, 2);
    const gotB = vi.fn();
    const offB = subscribeShopEvents("s-st-b", gotB);

    const r = await advanceOrderStatus(db, { shopId: "s-st-a", orderId: "ord-st", seenStatus: "NEW" });
    expect(r).toMatchObject({ ok: true, status: "COOKING" });
    const [msg] = await readBlocks(readerA, 1);
    const parsed = parseBlock(msg);
    expect(parsed.event).toBe("order");
    expect(parsed.data).toMatchObject({ type: "ORDER_STATUS", orderId: "ord-st" });
    expect(gotB).not.toHaveBeenCalled();

    offB();
    acA.abort();
    acB.abort();
    await tick();
    expect(shopListenerCount("s-st-a")).toBe(0);
    expect(shopListenerCount("s-st-b")).toBe(0);
  });

  it("gửi ready, rồi sự kiện của quán mình; không nhận của quán khác; ngắt thì hủy đăng ký", async () => {
    const ac = new AbortController();
    const stream = createShopEventStream({ shopId: "s-a", signal: ac.signal });
    const reader = stream.getReader();
    const [retry, ready] = await readBlocks(reader, 2);
    expect(retry).toMatch(/^retry: \d+$/);
    expect(parseBlock(ready).event).toBe("ready");
    expect(shopListenerCount("s-a")).toBe(1);

    publishShopEvent("s-b", "ORDER_NEW", "ord-b");
    publishShopEvent("s-a", "ORDER_NEW", "ord-a");
    const [msg] = await readBlocks(reader, 1);
    const parsed = parseBlock(msg);
    expect(parsed.event).toBe("order");
    expect(parsed.data).toMatchObject({ type: "ORDER_NEW", orderId: "ord-a" });

    ac.abort();
    await tick();
    expect(shopListenerCount("s-a")).toBe(0);
    const end = await reader.read();
    expect(end.done).toBe(true);
  });

  it("gửi nhịp ping định kỳ", async () => {
    vi.useFakeTimers();
    try {
      const stream = createShopEventStream({ shopId: "s-ping", heartbeatMs: 1000 });
      const reader = stream.getReader();
      await readBlocks(reader, 2);
      vi.advanceTimersByTime(1000);
      const [ping] = await readBlocks(reader, 1);
      expect(parseBlock(ping).event).toBe("ping");
      await reader.cancel();
      expect(shopListenerCount("s-ping")).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("phiên hết hiệu lực ở nhịp heartbeat thì đóng luồng và hủy đăng ký", async () => {
    vi.useFakeTimers();
    try {
      let valid = true;
      const stream = createShopEventStream({
        shopId: "s-check",
        heartbeatMs: 1000,
        checkSession: async () => valid,
      });
      const reader = stream.getReader();
      await readBlocks(reader, 2);
      await vi.advanceTimersByTimeAsync(1000);
      const [ping] = await readBlocks(reader, 1);
      expect(parseBlock(ping).event).toBe("ping");
      expect(shopListenerCount("s-check")).toBe(1);

      valid = false;
      await vi.advanceTimersByTimeAsync(1000);
      expect(shopListenerCount("s-check")).toBe(0);
      const end = await reader.read();
      expect(end.done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("GET /api/quan/events", () => {
  beforeEach(() => {
    requireSeller.mockReset();
  });

  it("chưa đăng nhập: 401", async () => {
    requireSeller.mockRejectedValue(new AuthError(401, "Chưa đăng nhập"));
    const res = await GET(new Request("http://x/api/quan/events"));
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).not.toContain("text/event-stream");
  });

  it("sai role: 403", async () => {
    requireSeller.mockRejectedValue(new AuthError(403, "Chỉ người bán được truy cập"));
    const res = await GET(new Request("http://x/api/quan/events"));
    expect(res.status).toBe(403);
  });

  it("người bán: SSE với header tắt buffering, chỉ nhận sự kiện quán của session", async () => {
    requireSeller.mockResolvedValue({ user: { role: "SELLER", shopId: "shop-route-a" } });
    const ac = new AbortController();
    const res = await GET(new Request("http://x/api/quan/events", { signal: ac.signal }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    expect(res.headers.get("cache-control")).toContain("no-cache");

    const reader = res.body!.getReader();
    await readBlocks(reader, 2);
    publishShopEvent("shop-route-b", "ORDER_NEW", "khong-phai-cua-a");
    publishShopEvent("shop-route-a", "ORDER_MERGED", "cua-a");
    const [msg] = await readBlocks(reader, 1);
    expect(parseBlock(msg).data).toMatchObject({ type: "ORDER_MERGED", orderId: "cua-a" });
    ac.abort();
    await tick();
    expect(shopListenerCount("shop-route-a")).toBe(0);
  });
});

describe("placeOrder phát sự kiện sau khi commit", () => {
  const input = {
    shopId: "shop-place",
    customerName: "Lan",
    phone: "0912345678",
    deliveryPointId: "dp-1",
    lines: [{ dishIds: ["d1"], priceTierId: "t1", quantity: 1 }],
  };
  let listener: ReturnType<typeof vi.fn>;
  let off: () => void;

  beforeEach(() => {
    listener = vi.fn();
    off = subscribeShopEvents("shop-place", listener);
  });
  afterEach(() => off());

  function dbReturning(result: PlaceOrderResult | Error): PlaceOrderDb {
    return {
      $transaction: (async () => {
        // Chưa commit thì chưa được phát.
        expect(listener).not.toHaveBeenCalled();
        if (result instanceof Error) throw result;
        return result;
      }) as PlaceOrderDb["$transaction"],
    };
  }

  it.each([
    [false, "ORDER_NEW"],
    [true, "ORDER_MERGED"],
  ] as const)("merged=%s -> %s", async (merged, type) => {
    const res = await placeOrder(input, {
      db: dbReturning({
        ok: true,
        orderId: "ord-9",
        code: "ABCDEFGH",
        merged,
        splitFromFull: false,
        totalVnd: 1000,
        deliveryChanged: false,
      }),
    });
    expect(res.ok).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toMatchObject({ type, orderId: "ord-9" });
  });

  it("transaction lỗi hoặc dữ liệu sai thì không phát", async () => {
    await expect(placeOrder(input, { db: dbReturning(new Error("db down")) })).rejects.toThrow();
    const bad = await placeOrder({ ...input, phone: "123" }, { db: dbReturning(new Error("x")) });
    expect(bad.ok).toBe(false);
    expect(listener).not.toHaveBeenCalled();
  });
});
