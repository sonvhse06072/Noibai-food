import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const PHONE = "0912345678";
const NAME = "Nguyễn Văn Khách";

/** Prisma-style error whose message and meta echo the query arguments. */
function leakyPrismaError(): Error {
  return Object.assign(
    new Error(`Invalid prisma.order.create() invocation: { customerName: "${NAME}", phone: "${PHONE}" }`),
    {
      name: "PrismaClientKnownRequestError",
      code: "P2002",
      meta: { target: ["phone"], value: PHONE, customerName: NAME },
    },
  );
}

vi.mock("@/lib/order/place", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/order/place")>()),
  placeOrder: vi.fn(() => Promise.reject(leakyPrismaError())),
}));
vi.mock("@/lib/order/phone-suggest", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/order/phone-suggest")>()),
  suggestPhones: vi.fn(() => Promise.reject(leakyPrismaError())),
}));

const { placeOrderAction, suggestPhonesAction } = await import("@/app/(khach)/dat-don/actions");
const { placeOrderErrorLog } = await import("@/lib/order/place");

afterEach(() => vi.restoreAllMocks());

describe("log lỗi đặt đơn", () => {
  it("chỉ in tên lỗi và mã lỗi, không in số điện thoại hay tên khách", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await placeOrderAction({
      shopId: "c123456789012345678901234",
      customerName: NAME,
      phone: PHONE,
      deliveryPointId: "c123456789012345678901235",
      lines: [],
    } as never);
    expect(result.ok).toBe(false);
    expect(logged).toHaveBeenCalledOnce();
    const log = JSON.stringify(logged.mock.calls);
    expect(log).toContain("PrismaClientKnownRequestError");
    expect(log).toContain("P2002");
    expect(log).not.toContain(PHONE);
    expect(log).not.toContain(NAME);
    expect(log).not.toContain("Invalid prisma");
  });

  it("gợi ý số điện thoại lỗi: log không chứa số đang gõ", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await suggestPhonesAction(PHONE.slice(0, 6));
    const log = JSON.stringify(logged.mock.calls);
    expect(log).toContain("P2002");
    expect(log).not.toContain(PHONE);
    expect(log).not.toContain(NAME);
  });

  it("giữ mã đơn khi có, bỏ giá trị lạ", () => {
    expect(placeOrderErrorLog(leakyPrismaError(), "NB-AB12")).toEqual({
      name: "PrismaClientKnownRequestError",
      code: "P2002",
      orderCode: "NB-AB12",
    });
    expect(placeOrderErrorLog("boom")).toEqual({ name: "string" });
    expect(placeOrderErrorLog({ name: `x ${PHONE}`, code: `${NAME}` })).toEqual({ name: "object" });
  });
});
