import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdvanceStatusErrorCode, AdvanceStatusResult } from "@/lib/order/status";
import type { RejectOrderErrorCode, RejectOrderResult } from "@/lib/order/reject";
import type { UndoStatusErrorCode, UndoStatusResult } from "@/lib/order/undo";

const revalidatePath = vi.fn();
const runAdvanceOrderStatusAction = vi.fn<
  (input: { orderId: unknown; seenStatus: unknown }) => Promise<AdvanceStatusResult>
>();
const runMarkOrderSeenAction = vi.fn<
  (orderId: unknown, seenIds: unknown) => Promise<{ ok: boolean }>
>();

const runRejectOrderAction = vi.fn<
  (input: { orderId: unknown; reason: unknown; otherText?: unknown }) => Promise<RejectOrderResult>
>();

const runUndoOrderStatusAction = vi.fn<
  (input: { orderId: unknown }) => Promise<UndoStatusResult>
>();

vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/lib/order/reject", () => ({ runRejectOrderAction }));
vi.mock("@/lib/order/status", () => ({ runAdvanceOrderStatusAction }));
vi.mock("@/lib/order/undo", () => ({ runUndoOrderStatusAction }));
vi.mock("@/lib/quan/orders", () => ({ runMarkOrderSeenAction }));

const { advanceOrderStatusAction, markOrderSeenAction, rejectOrderAction, undoOrderAction } =
  await import("@/app/quan/don/actions");

describe("advanceOrderStatusAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runMarkOrderSeenAction.mockResolvedValue({ ok: true });
  });

  it("đánh dấu đã xem và revalidate khi đổi trạng thái thành công", async () => {
    const okResult: AdvanceStatusResult = {
      ok: true,
      orderId: "ord-1",
      from: "NEW",
      status: "COOKING",
    };
    runAdvanceOrderStatusAction.mockResolvedValue(okResult);

    const res = await advanceOrderStatusAction("ord-1", "NEW", ["n1"]);

    expect(res).toEqual(okResult);
    expect(runMarkOrderSeenAction).toHaveBeenCalledTimes(1);
    expect(runMarkOrderSeenAction).toHaveBeenCalledWith("ord-1", ["n1"]);
    expect(revalidatePath).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith("/quan", "layout");
  });

  it("đánh dấu đã xem và revalidate khi lệch trạng thái (STATUS_MISMATCH)", async () => {
    const mismatch: AdvanceStatusResult = {
      ok: false,
      code: "STATUS_MISMATCH",
      message: "Đơn đã được đổi trạng thái ở nơi khác.",
    };
    runAdvanceOrderStatusAction.mockResolvedValue(mismatch);

    const res = await advanceOrderStatusAction("ord-1", "NEW", ["n1"]);

    expect(res).toEqual(mismatch);
    expect(runMarkOrderSeenAction).toHaveBeenCalledTimes(1);
    expect(runMarkOrderSeenAction).toHaveBeenCalledWith("ord-1", ["n1"]);
    expect(revalidatePath).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith("/quan", "layout");
  });

  it.each<AdvanceStatusErrorCode>([
    "UNAUTHORIZED",
    "INVALID_INPUT",
    "ORDER_NOT_FOUND",
    "ORDER_CANCELLED",
    "ORDER_FINISHED",
  ])("bỏ qua markOrderSeen và revalidate khi thất bại với mã %s", async (code) => {
    const failed: AdvanceStatusResult = { ok: false, code, message: "Lỗi" };
    runAdvanceOrderStatusAction.mockResolvedValue(failed);

    const res = await advanceOrderStatusAction("ord-1", "NEW", ["n1"]);

    expect(res).toEqual(failed);
    expect(runMarkOrderSeenAction).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("advanceOrderStatusAction chỉ đánh dấu cái đã thấy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runMarkOrderSeenAction.mockResolvedValue({ ok: true });
  });

  it("chỉ chuyển đúng id thông báo đã hiện lúc tải trang, không đánh dấu tất cả", async () => {
    runAdvanceOrderStatusAction.mockResolvedValue({
      ok: true,
      orderId: "ord-1",
      from: "NEW",
      status: "COOKING",
    });
    await advanceOrderStatusAction("ord-1", "NEW", ["n1", "n2"]);
    expect(runMarkOrderSeenAction).toHaveBeenCalledWith("ord-1", ["n1", "n2"]);

    vi.clearAllMocks();
    // Không có thông báo nào trên trang lúc tải: không đánh dấu gì thêm.
    await advanceOrderStatusAction("ord-1", "COOKING");
    expect(runMarkOrderSeenAction).toHaveBeenCalledWith("ord-1", []);
  });
});

describe("markOrderSeenAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("chỉ revalidate khi đánh dấu đã xem thành công", async () => {
    runMarkOrderSeenAction.mockResolvedValueOnce({ ok: true });
    expect(await markOrderSeenAction("ord-1", ["n1"])).toEqual({ ok: true });
    expect(runMarkOrderSeenAction).toHaveBeenCalledWith("ord-1", ["n1"]);
    expect(revalidatePath).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith("/quan", "layout");

    vi.clearAllMocks();
    runMarkOrderSeenAction.mockResolvedValueOnce({ ok: false });
    expect(await markOrderSeenAction("ord-1")).toEqual({ ok: false });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("rejectOrderAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runMarkOrderSeenAction.mockResolvedValue({ ok: true });
  });

  it("chuyển orderId, lý do và văn bản xuống logic (shopId không nhận từ client); thành công thì đánh dấu đã xem và revalidate", async () => {
    const okResult: RejectOrderResult = {
      ok: true,
      orderId: "ord-1",
      from: "NEW",
      status: "CANCELLED",
      cancelReason: "Hết gas",
    };
    runRejectOrderAction.mockResolvedValue(okResult);

    const res = await rejectOrderAction("ord-1", "Khác", "Hết gas", ["n1"]);

    expect(res).toEqual(okResult);
    expect(runRejectOrderAction).toHaveBeenCalledWith({
      orderId: "ord-1",
      reason: "Khác",
      otherText: "Hết gas",
    });
    expect(runMarkOrderSeenAction).toHaveBeenCalledWith("ord-1", ["n1"]);
    expect(revalidatePath).toHaveBeenCalledWith("/quan", "layout");
  });

  it.each<RejectOrderErrorCode>([
    "STATUS_MISMATCH",
    "ORDER_CANCELLED",
    "ORDER_READY",
    "ORDER_SHIPPED",
  ])("đơn đã đổi ở nơi khác (%s): vẫn revalidate để trang tải trạng thái mới", async (code) => {
    const failed: RejectOrderResult = { ok: false, code, message: "Lỗi" };
    runRejectOrderAction.mockResolvedValue(failed);

    expect(await rejectOrderAction("ord-1", "Hết món")).toEqual(failed);
    expect(runMarkOrderSeenAction).toHaveBeenCalledWith("ord-1", []);
    expect(revalidatePath).toHaveBeenCalledWith("/quan", "layout");
  });

  it.each<RejectOrderErrorCode>([
    "UNAUTHORIZED",
    "INVALID_INPUT",
    "INVALID_REASON",
    "OTHER_TEXT_REQUIRED",
    "OTHER_TEXT_TOO_LONG",
    "ORDER_NOT_FOUND",
  ])("lỗi %s: không đánh dấu đã xem, không revalidate", async (code) => {
    const failed: RejectOrderResult = { ok: false, code, message: "Lỗi" };
    runRejectOrderAction.mockResolvedValue(failed);

    expect(await rejectOrderAction("ord-1", "Khác", "")).toEqual(failed);
    expect(runMarkOrderSeenAction).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("undoOrderAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("chỉ chuyển orderId xuống logic (shopId lấy từ session); thành công thì revalidate", async () => {
    const okResult: UndoStatusResult = { ok: true, orderId: "ord-1", from: "COOKING", status: "NEW" };
    runUndoOrderStatusAction.mockResolvedValue(okResult);

    expect(await undoOrderAction("ord-1")).toEqual(okResult);
    expect(runUndoOrderStatusAction).toHaveBeenCalledWith({ orderId: "ord-1" });
    expect(revalidatePath).toHaveBeenCalledWith("/quan", "layout");
  });

  it.each<UndoStatusErrorCode>(["ORDER_CHANGED", "CUSTOMER_CANCELLED", "NOTHING_TO_UNDO", "UNDO_EXPIRED"])(
    "không hoàn tác được vì đơn đã đổi (%s): trả lỗi và revalidate để trang tải trạng thái mới",
    async (code) => {
      const failed: UndoStatusResult = { ok: false, code, message: "Lỗi" };
      runUndoOrderStatusAction.mockResolvedValue(failed);

      expect(await undoOrderAction("ord-1")).toEqual(failed);
      expect(revalidatePath).toHaveBeenCalledWith("/quan", "layout");
    },
  );

  it.each<UndoStatusErrorCode>(["UNAUTHORIZED", "INVALID_INPUT", "ORDER_NOT_FOUND"])(
    "lỗi %s: không revalidate",
    async (code) => {
      const failed: UndoStatusResult = { ok: false, code, message: "Lỗi" };
      runUndoOrderStatusAction.mockResolvedValue(failed);

      expect(await undoOrderAction("ord-1")).toEqual(failed);
      expect(revalidatePath).not.toHaveBeenCalled();
    },
  );
});
