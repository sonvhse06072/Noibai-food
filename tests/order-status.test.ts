import { describe, expect, it } from "vitest";
import { subscribeShopEvents, type ShopEvent } from "@/lib/order/events";
import {
  ADVANCE_BUTTON_LABELS,
  advanceButtonLabel,
  advanceOrderStatus,
  nextStatus,
  STATUS_LABELS,
  type AdvanceStatusDb,
} from "@/lib/order/status";

type Status = "NEW" | "COOKING" | "READY" | "SHIPPED" | "CANCELLED";
interface Row {
  id: string;
  shopId: string;
  status: Status;
}

function fakeDb(rows: Row[]): AdvanceStatusDb {
  const tx = {
    order: {
      findFirst: async ({
        where,
      }: {
        where: { id: string; shopId: string };
      }) => {
        const r = rows.find(
          (x) => x.id === where.id && x.shopId === where.shopId,
        );
        return r ? { id: r.id, status: r.status } : null;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; shopId: string; status: Status };
        data: { status: Status };
      }) => {
        const hit = rows.filter(
          (x) =>
            x.id === where.id &&
            x.shopId === where.shopId &&
            x.status === where.status,
        );
        hit.forEach((x) => (x.status = data.status));
        return { count: hit.length };
      },
    },
  };
  return { $transaction: async (fn) => fn(tx as never) };
}

const A = "shop-a";
const B = "shop-b";

describe("nextStatus / nhãn", () => {
  it("chỉ tiến một bước, không lùi", () => {
    expect(nextStatus("NEW" as never)).toBe("COOKING");
    expect(nextStatus("COOKING" as never)).toBe("READY");
    expect(nextStatus("READY" as never)).toBe("SHIPPED");
    expect(nextStatus("SHIPPED" as never)).toBeNull();
    expect(nextStatus("CANCELLED" as never)).toBeNull();
  });
  it("có nhãn tiếng Việt đúng theo plan", () => {
    expect(STATUS_LABELS).toEqual({
      NEW: "Đơn mới",
      COOKING: "Đang làm",
      READY: "Chuẩn bị ship",
      SHIPPED: "Ship",
      CANCELLED: "Đã hủy",
    });
    expect(ADVANCE_BUTTON_LABELS).toEqual({
      NEW: "Nhận làm",
      COOKING: "Làm xong",
      READY: "Giao ship",
    });
    expect(advanceButtonLabel("NEW" as never)).toBe("Nhận làm");
    expect(advanceButtonLabel("COOKING" as never)).toBe("Làm xong");
    expect(advanceButtonLabel("READY" as never)).toBe("Giao ship");
    expect(advanceButtonLabel("SHIPPED" as never)).toBeNull();
    expect(advanceButtonLabel("CANCELLED" as never)).toBeNull();
  });
});

describe("advanceOrderStatus", () => {
  it("đi tuần tự từng bước, không nhảy", async () => {
    const rows: Row[] = [{ id: "o1", shopId: A, status: "NEW" }];
    const db = fakeDb(rows);
    for (const [seen, to] of [
      ["NEW", "COOKING"],
      ["COOKING", "READY"],
      ["READY", "SHIPPED"],
    ] as const) {
      const r = await advanceOrderStatus(db, {
        shopId: A,
        orderId: "o1",
        seenStatus: seen as never,
      });
      expect(r).toMatchObject({ ok: true, status: to });
      expect(rows[0].status).toBe(to);
    }
  });

  it("không nhảy bước khi gửi trạng thái xa hơn", async () => {
    const rows: Row[] = [{ id: "o1", shopId: A, status: "NEW" }];
    const r = await advanceOrderStatus(fakeDb(rows), {
      shopId: A,
      orderId: "o1",
      seenStatus: "READY" as never,
    });
    expect(r).toMatchObject({ ok: false, code: "STATUS_MISMATCH" });
    expect(rows[0].status).toBe("NEW");
  });

  it("trạng thái cũ (bấm 2 lần) bị từ chối, đơn chỉ tiến 1 bước", async () => {
    const rows: Row[] = [{ id: "o1", shopId: A, status: "NEW" }];
    const db = fakeDb(rows);
    const input = { shopId: A, orderId: "o1", seenStatus: "NEW" as never };
    const [r1, r2] = await Promise.all([
      advanceOrderStatus(db, input),
      advanceOrderStatus(db, input),
    ]);
    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
    const bad = [r1, r2].find((r) => !r.ok)!;
    expect(bad).toMatchObject({ ok: false, code: "STATUS_MISMATCH" });
    if (!bad.ok) expect(bad.message).toMatch(/trạng thái/);
    expect(rows[0].status).toBe("COOKING");
  });

  it("từ chối đơn CANCELLED và SHIPPED", async () => {
    const rows: Row[] = [
      { id: "c", shopId: A, status: "CANCELLED" },
      { id: "s", shopId: A, status: "SHIPPED" },
    ];
    const db = fakeDb(rows);
    expect(
      await advanceOrderStatus(db, {
        shopId: A,
        orderId: "c",
        seenStatus: "CANCELLED" as never,
      }),
    ).toMatchObject({
      ok: false,
      code: "ORDER_CANCELLED",
    });
    expect(
      await advanceOrderStatus(db, {
        shopId: A,
        orderId: "s",
        seenStatus: "SHIPPED" as never,
      }),
    ).toMatchObject({
      ok: false,
      code: "ORDER_FINISHED",
    });
    expect(rows.map((r) => r.status)).toEqual(["CANCELLED", "SHIPPED"]);
  });

  it("quán A không đổi được đơn của quán B", async () => {
    const rows: Row[] = [{ id: "o1", shopId: B, status: "NEW" }];
    const r = await advanceOrderStatus(fakeDb(rows), {
      shopId: A,
      orderId: "o1",
      seenStatus: "NEW" as never,
    });
    expect(r).toMatchObject({ ok: false, code: "ORDER_NOT_FOUND" });
    expect(rows[0].status).toBe("NEW");
  });

  it("từ chối đầu vào sai", async () => {
    const r = await advanceOrderStatus(fakeDb([]), {
      shopId: A,
      orderId: "o1",
      seenStatus: "BOGUS" as never,
    });
    expect(r).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });
});

describe("advanceOrderStatus phát sự kiện SSE", () => {
  it("đổi trạng thái thành công phát ORDER_STATUS cho đúng quán, không tới quán khác", async () => {
    const rows: Row[] = [{ id: "o-ev", shopId: A, status: "NEW" }];
    const gotA: ShopEvent[] = [];
    const gotB: ShopEvent[] = [];
    const offA = subscribeShopEvents(A, (e) => gotA.push(e));
    const offB = subscribeShopEvents(B, (e) => gotB.push(e));
    try {
      const r = await advanceOrderStatus(fakeDb(rows), {
        shopId: A,
        orderId: "o-ev",
        seenStatus: "NEW" as never,
      });
      expect(r).toMatchObject({ ok: true, status: "COOKING" });
      expect(gotA).toHaveLength(1);
      expect(gotA[0]).toMatchObject({ type: "ORDER_STATUS", orderId: "o-ev" });
      expect(gotB).toHaveLength(0);
    } finally {
      offA();
      offB();
    }
  });

  it("đổi trạng thái thất bại thì không phát sự kiện", async () => {
    const rows: Row[] = [{ id: "o-ev2", shopId: A, status: "COOKING" }];
    const got: ShopEvent[] = [];
    const off = subscribeShopEvents(A, (e) => got.push(e));
    try {
      const mismatch = await advanceOrderStatus(fakeDb(rows), {
        shopId: A,
        orderId: "o-ev2",
        seenStatus: "NEW" as never,
      });
      expect(mismatch).toMatchObject({ ok: false, code: "STATUS_MISMATCH" });
      const otherShop = await advanceOrderStatus(fakeDb(rows), {
        shopId: B,
        orderId: "o-ev2",
        seenStatus: "COOKING" as never,
      });
      expect(otherShop).toMatchObject({ ok: false, code: "ORDER_NOT_FOUND" });
      expect(got).toHaveLength(0);
    } finally {
      off();
    }
  });
});
