import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdvanceStatusErrorCode, AdvanceStatusResult } from "@/lib/order/status";

const revalidatePath = vi.fn();
const runAdvanceOrderStatusAction = vi.fn<
  (input: { orderId: unknown; seenStatus: unknown }) => Promise<AdvanceStatusResult>
>();
const runMarkOrderSeenAction = vi.fn<(orderId: unknown) => Promise<{ ok: boolean }>>();

vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/lib/order/status", () => ({ runAdvanceOrderStatusAction }));
vi.mock("@/lib/quan/orders", () => ({ runMarkOrderSeenAction }));

const { advanceOrderStatusAction, markOrderSeenAction } = await import("@/app/quan/don/actions");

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

    const res = await advanceOrderStatusAction("ord-1", "NEW");

    expect(res).toEqual(okResult);
    expect(runMarkOrderSeenAction).toHaveBeenCalledTimes(1);
    expect(runMarkOrderSeenAction).toHaveBeenCalledWith("ord-1");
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

    const res = await advanceOrderStatusAction("ord-1", "NEW");

    expect(res).toEqual(mismatch);
    expect(runMarkOrderSeenAction).toHaveBeenCalledTimes(1);
    expect(runMarkOrderSeenAction).toHaveBeenCalledWith("ord-1");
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

    const res = await advanceOrderStatusAction("ord-1", "NEW");

    expect(res).toEqual(failed);
    expect(runMarkOrderSeenAction).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("markOrderSeenAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("chỉ revalidate khi đánh dấu đã xem thành công", async () => {
    runMarkOrderSeenAction.mockResolvedValueOnce({ ok: true });
    expect(await markOrderSeenAction("ord-1")).toEqual({ ok: true });
    expect(revalidatePath).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith("/quan", "layout");

    vi.clearAllMocks();
    runMarkOrderSeenAction.mockResolvedValueOnce({ ok: false });
    expect(await markOrderSeenAction("ord-1")).toEqual({ ok: false });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
