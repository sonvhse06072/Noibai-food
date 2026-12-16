import { beforeEach, describe, expect, it, vi } from "vitest";

class FakeAuthError extends Error {}
const requireSeller = vi.fn();
vi.mock("@/lib/auth/guards", () => ({ AuthError: FakeAuthError, requireSeller }));

const { subscribeShopEvents } = await import("@/lib/order/events");
const { advanceOrderStatus } = await import("@/lib/order/status");
const { rejectOrder } = await import("@/lib/order/reject");
const { UNDO_WINDOW_MS, runUndoOrderStatusAction, undoOrderStatus } = await import("@/lib/order/undo");

type Status = "NEW" | "COOKING" | "READY" | "SHIPPED" | "CANCELLED";
interface Row {
  id: string;
  shopId: string;
  status: Status;
  prevStatus: Status | null;
  statusChangedAt: Date | null;
  statusChangedBy: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  editedAt: Date | null;
  updatedAt: Date;
  [k: string]: unknown;
}

const same = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;

/** DB giả giống Prisma: updateMany so khớp từng cột, `updatedAt` tự đặt nếu không truyền. */
function fakeDb(rows: Row[], clock: () => Date) {
  const tx = {
    order: {
      findFirst: async ({ where }: { where: { id: string; shopId: string } }) => {
        const r = rows.find((x) => x.id === where.id && x.shopId === where.shopId);
        return r ? { ...r } : null;
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
        const hit = rows.filter((x) => Object.entries(where).every(([k, v]) => same(x[k], v)));
        hit.forEach((x) => Object.assign(x, { updatedAt: clock() }, data));
        return { count: hit.length };
      },
    },
  };
  return { $transaction: async <T,>(fn: (t: never) => Promise<T>) => fn(tx as never) };
}

const A = "shop-a";
let t: number;
const clock = () => new Date(t);
let rows: Row[];
let db: ReturnType<typeof fakeDb>;

function row(status: Status, extra: Partial<Row> = {}): Row {
  const r: Row = {
    id: `o${rows.length + 1}`,
    shopId: A,
    status,
    prevStatus: null,
    statusChangedAt: null,
    statusChangedBy: null,
    cancelledBy: null,
    cancelReason: null,
    editedAt: null,
    updatedAt: new Date(t - 60_000),
    ...extra,
  };
  rows.push(r);
  return r;
}

const undo = (orderId: string, shopId = A) => undoOrderStatus(db, { shopId, orderId }, { now: clock });
const advance = (orderId: string, seenStatus: Status) =>
  advanceOrderStatus(db, { shopId: A, orderId, seenStatus } as never, { now: clock });

beforeEach(() => {
  t = Date.parse("2026-12-16T05:00:00.000Z");
  rows = [];
  db = fakeDb(rows, clock);
});

describe("undoOrderStatus", () => {
  it.each([
    ["NEW", "COOKING"],
    ["COOKING", "READY"],
    ["READY", "SHIPPED"],
  ] as const)("hoàn tác %s → %s trong 5 phút, đúng một bước; lần hai bị từ chối", async (from, to) => {
    const r = row(from);
    expect(await advance(r.id, from)).toMatchObject({ ok: true, status: to });
    expect(r).toMatchObject({ status: to, prevStatus: from, statusChangedBy: "SHOP" });
    expect(r.updatedAt.getTime()).toBe(r.statusChangedAt!.getTime());

    t += UNDO_WINDOW_MS;
    const events: string[] = [];
    const off = subscribeShopEvents(A, (e) => events.push(`${e.type}:${e.orderId}`));
    expect(await undo(r.id)).toEqual({ ok: true, orderId: r.id, from: to, status: from });
    off();
    expect(events).toEqual([`ORDER_STATUS:${r.id}`]);
    expect(r).toMatchObject({ status: from, prevStatus: null });

    t += 1000;
    expect(await undo(r.id)).toMatchObject({ ok: false, code: "NOTHING_TO_UNDO" });
    expect(r.status).toBe(from);
  });

  it("hoàn tác Từ chối: xóa người hủy và lý do", async () => {
    const r = row("COOKING");
    const rejected = await rejectOrder(db as never, { shopId: A, orderId: r.id, reason: "Hết món" }, { now: clock });
    expect(rejected).toMatchObject({ ok: true });
    expect(await undo(r.id)).toMatchObject({ ok: true, from: "CANCELLED", status: "COOKING" });
    expect(r).toMatchObject({ status: "COOKING", cancelledBy: null, cancelReason: null, prevStatus: null });
  });

  it("quá 5 phút: UNDO_EXPIRED, không đổi", async () => {
    const r = row("NEW");
    await advance(r.id, "NEW");
    t += UNDO_WINDOW_MS + 1;
    const res = await undo(r.id);
    expect(res).toMatchObject({ ok: false, code: "UNDO_EXPIRED" });
    expect(!res.ok && res.message).toMatch(/5 phút/);
    expect(r.status).toBe("COOKING");
  });

  it("khách sửa hoặc gộp đơn sau đó: ORDER_CHANGED", async () => {
    const amended = row("NEW");
    await advance(amended.id, "NEW");
    t += 10;
    await db.$transaction((tx: never) =>
      (tx as { order: { updateMany: (a: unknown) => Promise<unknown> } }).order.updateMany({
        where: { id: amended.id },
        data: { editedAt: clock(), totalVnd: 1 },
      }),
    );
    expect(await undo(amended.id)).toMatchObject({ ok: false, code: "ORDER_CHANGED" });

    const merged = row("NEW");
    await advance(merged.id, "NEW");
    t += 10;
    await db.$transaction((tx: never) =>
      (tx as { order: { updateMany: (a: unknown) => Promise<unknown> } }).order.updateMany({
        where: { id: merged.id },
        data: { totalVnd: 2 },
      }),
    );
    expect(await undo(merged.id)).toMatchObject({ ok: false, code: "ORDER_CHANGED" });
    expect(merged.status).toBe("COOKING");
  });

  it("đơn do khách hủy (kể cả sau khi quán đổi trạng thái): CUSTOMER_CANCELLED", async () => {
    const r = row("NEW");
    await advance(r.id, "NEW");
    t += 10;
    Object.assign(r, {
      status: "CANCELLED",
      cancelledBy: "CUSTOMER",
      statusChangedBy: "CUSTOMER",
      editedAt: clock(),
      updatedAt: clock(),
    });
    expect(await undo(r.id)).toMatchObject({ ok: false, code: "CUSTOMER_CANCELLED" });
    expect(r.status).toBe("CANCELLED");
  });

  it("đơn chưa từng đổi, đơn quán khác, input sai", async () => {
    const r = row("NEW");
    expect(await undo(r.id)).toMatchObject({ ok: false, code: "NOTHING_TO_UNDO" });
    expect(await undo(r.id, "shop-b")).toMatchObject({ ok: false, code: "ORDER_NOT_FOUND" });
    expect(await undo("")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });

  it("thua tranh chấp ở lệnh ghi (ai đó vừa hoàn tác): báo NOTHING_TO_UNDO, không ghi", async () => {
    const r = row("NEW");
    await advance(r.id, "NEW");
    const original = db.$transaction;
    let first = true;
    db.$transaction = async (fn) =>
      original(async (tx) => {
        const order = (tx as { order: { findFirst: unknown; updateMany: unknown } }).order;
        const wrapped = {
          order: {
            findFirst: order.findFirst,
            updateMany: async (args: unknown) => {
              if (first) {
                first = false;
                await undo(r.id); // lần hoàn tác khác commit trước
              }
              return (order.updateMany as (a: unknown) => Promise<{ count: number }>)(args);
            },
          },
        };
        return fn(wrapped as never);
      });
    const res = await undo(r.id);
    expect(res).toMatchObject({ ok: false, code: "NOTHING_TO_UNDO" });
    expect(r).toMatchObject({ status: "NEW", prevStatus: null });
  });
});

describe("runUndoOrderStatusAction", () => {
  it("shop lấy từ session; phiên sai trả UNAUTHORIZED", async () => {
    const r = row("NEW");
    await advance(r.id, "NEW");
    requireSeller.mockResolvedValueOnce({ user: { shopId: A } });
    expect(await runUndoOrderStatusAction({ orderId: r.id }, { db: db as never, now: clock })).toMatchObject({
      ok: true,
      status: "NEW",
    });
    requireSeller.mockRejectedValueOnce(new FakeAuthError());
    expect(await runUndoOrderStatusAction({ orderId: r.id }, { db: db as never })).toMatchObject({
      ok: false,
      code: "UNAUTHORIZED",
    });
  });
});
