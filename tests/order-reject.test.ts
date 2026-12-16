import { beforeEach, describe, expect, it, vi } from "vitest";

class FakeAuthError extends Error {}
const requireSeller = vi.fn();
vi.mock("@/lib/auth/guards", () => ({ AuthError: FakeAuthError, requireSeller }));

const { subscribeShopEvents } = await import("@/lib/order/events");
const {
  REJECT_REASONS,
  rejectOrder,
  runRejectOrderAction,
  validateRejectReason,
} = await import("@/lib/order/reject");
type RejectOrderDb = import("@/lib/order/reject").RejectOrderDb;

type Status = "NEW" | "COOKING" | "READY" | "SHIPPED" | "CANCELLED";
interface Row {
  id: string;
  shopId: string;
  status: Status;
  cancelledBy?: string | null;
  cancelReason?: string | null;
  prevStatus?: Status | null;
  statusChangedAt?: Date | null;
  statusChangedBy?: string | null;
}

function fakeDb(rows: Row[]): RejectOrderDb {
  const tx = {
    order: {
      findFirst: async ({ where }: { where: { id: string; shopId: string } }) => {
        const r = rows.find((x) => x.id === where.id && x.shopId === where.shopId);
        return r ? { id: r.id, status: r.status } : null;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; shopId: string; status: Status };
        data: Partial<Row>;
      }) => {
        const hit = rows.filter(
          (x) => x.id === where.id && x.shopId === where.shopId && x.status === where.status,
        );
        hit.forEach((x) => Object.assign(x, data));
        return { count: hit.length };
      },
    },
  };
  return { $transaction: async (fn) => fn(tx as never) };
}

const A = "shop-a";
const B = "shop-b";
const NOW = new Date("2026-12-16T05:00:00.000Z");

describe("validateRejectReason", () => {
  it("nhận đúng ba lý do có sẵn", () => {
    expect(REJECT_REASONS).toEqual(["Hết món", "Quán quá tải", "Đơn trùng hoặc không thật"]);
    for (const r of REJECT_REASONS) {
      expect(validateRejectReason(r)).toEqual({ ok: true, cancelReason: r });
    }
  });

  it("lý do lạ hoặc không phải chuỗi bị từ chối", () => {
    expect(validateRejectReason("Hết hàng")).toEqual({ ok: false, code: "INVALID_REASON" });
    expect(validateRejectReason(undefined)).toEqual({ ok: false, code: "INVALID_REASON" });
    expect(validateRejectReason(1)).toEqual({ ok: false, code: "INVALID_REASON" });
  });

  it('"Khác": cần văn bản 1–100 ký tự, gọn khoảng trắng', () => {
    expect(validateRejectReason("Khác", "  Shipper\nnghỉ  ốm ")).toEqual({
      ok: true,
      cancelReason: "Shipper nghỉ ốm",
    });
    expect(validateRejectReason("Khác", "ơ".repeat(100))).toEqual({
      ok: true,
      cancelReason: "ơ".repeat(100),
    });
    expect(validateRejectReason("Khác", "ơ".repeat(101))).toEqual({
      ok: false,
      code: "OTHER_TEXT_TOO_LONG",
    });
    expect(validateRejectReason("Khác", "")).toEqual({ ok: false, code: "OTHER_TEXT_REQUIRED" });
    expect(validateRejectReason("Khác", "   \n\t ")).toEqual({
      ok: false,
      code: "OTHER_TEXT_REQUIRED",
    });
    expect(validateRejectReason("Khác")).toEqual({ ok: false, code: "OTHER_TEXT_REQUIRED" });
    expect(validateRejectReason("Khác", 5)).toEqual({ ok: false, code: "INVALID_INPUT" });
  });
});

describe("rejectOrder", () => {
  it.each<Status>(["NEW", "COOKING"])("từ chối từ %s thành công, ghi đủ cột", async (from) => {
    const rows: Row[] = [{ id: "o1", shopId: A, status: from }];
    const res = await rejectOrder(
      fakeDb(rows),
      { shopId: A, orderId: "o1", reason: "Hết món" },
      { now: () => NOW },
    );
    expect(res).toEqual({
      ok: true,
      orderId: "o1",
      from,
      status: "CANCELLED",
      cancelReason: "Hết món",
    });
    expect(rows[0]).toEqual({
      id: "o1",
      shopId: A,
      status: "CANCELLED",
      cancelledBy: "SHOP",
      cancelReason: "Hết món",
      prevStatus: from,
      statusChangedAt: NOW,
      statusChangedBy: "SHOP",
      // Bằng statusChangedAt: hoàn tác nhận ra lần ghi khác sau đó.
      updatedAt: NOW,
    });
  });

  it.each<[Status, string, string]>([
    ["READY", "ORDER_READY", "Đơn đã làm xong, không thể từ chối."],
    ["SHIPPED", "ORDER_SHIPPED", "Đơn đã chuyển ship, không thể từ chối."],
    ["CANCELLED", "ORDER_CANCELLED", "Đơn đã bị hủy, không thể từ chối."],
  ])("từ chối từ %s bị chặn (%s), không ghi gì", async (status, code, message) => {
    const rows: Row[] = [{ id: "o1", shopId: A, status }];
    const res = await rejectOrder(fakeDb(rows), { shopId: A, orderId: "o1", reason: "Hết món" });
    expect(res).toEqual({ ok: false, code, message });
    expect(rows[0]).toEqual({ id: "o1", shopId: A, status });
  });

  it("đơn của quán khác: không tìm thấy, không ghi gì", async () => {
    const rows: Row[] = [{ id: "o1", shopId: B, status: "NEW" }];
    const res = await rejectOrder(fakeDb(rows), { shopId: A, orderId: "o1", reason: "Hết món" });
    expect(res).toMatchObject({ ok: false, code: "ORDER_NOT_FOUND" });
    expect(rows[0].status).toBe("NEW");
  });

  it('"Khác" rỗng hoặc dài hơn 100 ký tự bị từ chối, không ghi gì', async () => {
    const rows: Row[] = [{ id: "o1", shopId: A, status: "NEW" }];
    const db = fakeDb(rows);
    expect(
      await rejectOrder(db, { shopId: A, orderId: "o1", reason: "Khác", otherText: "  " }),
    ).toMatchObject({ ok: false, code: "OTHER_TEXT_REQUIRED", message: "Vui lòng ghi lý do từ chối." });
    expect(
      await rejectOrder(db, { shopId: A, orderId: "o1", reason: "Khác", otherText: "a".repeat(101) }),
    ).toMatchObject({
      ok: false,
      code: "OTHER_TEXT_TOO_LONG",
      message: "Lý do từ chối tối đa 100 ký tự.",
    });
    expect(rows[0].status).toBe("NEW");

    const ok = await rejectOrder(db, {
      shopId: A,
      orderId: "o1",
      reason: "Khác",
      otherText: "Hết gas",
    });
    expect(ok).toMatchObject({ ok: true, cancelReason: "Hết gas" });
    expect(rows[0].cancelReason).toBe("Hết gas");
  });

  it("đầu vào sai kiểu bị từ chối", async () => {
    const db = fakeDb([]);
    expect(await rejectOrder(db, { shopId: "", orderId: "o1", reason: "Hết món" })).toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(
      await rejectOrder(db, { shopId: A, orderId: 1 as never, reason: "Hết món" }),
    ).toMatchObject({ code: "INVALID_INPUT" });
  });

  it("phát ORDER_STATUS cho đúng quán khi thành công, không phát khi thất bại", async () => {
    const seenA: string[] = [];
    const seenB: string[] = [];
    const offA = subscribeShopEvents(A, (e) => seenA.push(`${e.type}:${e.orderId}`));
    const offB = subscribeShopEvents(B, (e) => seenB.push(`${e.type}:${e.orderId}`));
    try {
      const rows: Row[] = [
        { id: "o1", shopId: A, status: "NEW" },
        { id: "o2", shopId: A, status: "READY" },
      ];
      await rejectOrder(fakeDb(rows), { shopId: A, orderId: "o1", reason: "Quán quá tải" });
      await rejectOrder(fakeDb(rows), { shopId: A, orderId: "o2", reason: "Quán quá tải" });
      expect(seenA).toEqual(["ORDER_STATUS:o1"]);
      expect(seenB).toEqual([]);
    } finally {
      offA();
      offB();
    }
  });
});

describe("runRejectOrderAction", () => {
  beforeEach(() => {
    requireSeller.mockReset();
  });

  it("shopId lấy từ session, không từ client: đơn quán khác không bị đụng", async () => {
    requireSeller.mockResolvedValue({ user: { role: "SELLER", shopId: A } });
    const rows: Row[] = [
      { id: "mine", shopId: A, status: "COOKING" },
      { id: "theirs", shopId: B, status: "NEW" },
    ];
    const db = fakeDb(rows) as never;
    expect(
      await runRejectOrderAction({ orderId: "theirs", reason: "Hết món", shopId: B } as never, { db }),
    ).toMatchObject({ ok: false, code: "ORDER_NOT_FOUND" });
    expect(rows[1].status).toBe("NEW");
    expect(
      await runRejectOrderAction({ orderId: "mine", reason: "Khác", otherText: "Mất điện" }, { db }),
    ).toMatchObject({ ok: true, from: "COOKING", cancelReason: "Mất điện" });
    expect(rows[0]).toMatchObject({ status: "CANCELLED", cancelledBy: "SHOP" });
  });

  it("chưa đăng nhập SELLER: UNAUTHORIZED", async () => {
    requireSeller.mockRejectedValue(new FakeAuthError("no"));
    const rows: Row[] = [{ id: "o1", shopId: A, status: "NEW" }];
    expect(
      await runRejectOrderAction({ orderId: "o1", reason: "Hết món" }, { db: fakeDb(rows) as never }),
    ).toMatchObject({ ok: false, code: "UNAUTHORIZED" });
    expect(rows[0].status).toBe("NEW");
  });
});
