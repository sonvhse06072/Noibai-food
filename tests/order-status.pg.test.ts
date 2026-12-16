import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { MERGEABLE_STATUSES } from "@/lib/order/place";
import { advanceOrderStatus } from "@/lib/order/status";
import { rejectOrder } from "@/lib/order/reject";
import { UNDO_WINDOW_MS, undoOrderStatus } from "@/lib/order/undo";

const hasDb = Boolean(process.env.DATABASE_URL);
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

describe.skipIf(!hasDb)("advanceOrderStatus trên Postgres thật", () => {
  const tag = randomBytes(4).toString("hex");
  const ids = {
    shop: `s-shop-${tag}`,
    dp: `s-dp-${tag}`,
    sm: `s-sm-${tag}`,
    order: `s-ord-${tag}`,
  };

  beforeAll(async () => {
    execFileSync(
      path.join(repoRoot, "node_modules", ".bin", "prisma"),
      ["migrate", "deploy"],
      {
        cwd: repoRoot,
        stdio: "inherit",
        env: process.env,
        timeout: 120_000,
      },
    );
    await prisma.shop.create({
      data: { id: ids.shop, slug: `s-${tag}`, name: `Quán ${tag}` },
    });
    await prisma.deliveryPoint.create({
      data: { id: ids.dp, name: `DP ${tag}` },
    });
    await prisma.shopMeal.create({
      data: {
        id: ids.sm,
        shopId: ids.shop,
        serviceDate: new Date("2026-12-14T00:00:00.000Z"),
        mealType: "LUNCH",
        openAt: new Date(),
        closeAt: new Date(),
        isOpen: false,
      },
    });
    await prisma.order.create({
      data: {
        id: ids.order,
        code: `T${tag}`.slice(0, 8).toUpperCase(),
        shopId: ids.shop,
        shopMealId: ids.sm,
        deliveryPointId: ids.dp,
        phoneNormalized: "0900000000",
        totalVnd: 1000,
      },
    });
  }, 150_000);

  afterAll(async () => {
    await prisma.orderItem.deleteMany({ where: { order: { shopId: ids.shop } } });
    await prisma.order.deleteMany({ where: { shopId: ids.shop } });
    await prisma.shopMeal.deleteMany({ where: { shopId: ids.shop } });
    await prisma.deliveryPoint.deleteMany({ where: { id: ids.dp } });
    await prisma.shop.deleteMany({ where: { id: ids.shop } });
    await prisma.$disconnect();
  });

  it("10 lần bấm song song với trạng thái NEW: đúng một lần thành công", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        advanceOrderStatus(prisma as never, {
          shopId: ids.shop,
          orderId: ids.order,
          seenStatus: "NEW",
        }),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const row = await prisma.order.findUniqueOrThrow({
      where: { id: ids.order },
    });
    expect(row.status).toBe("COOKING");
  });

  let seq = 0;
  async function cookingOrder(): Promise<string> {
    seq += 1;
    const order = await prisma.order.create({
      data: {
        code: `C${String(seq).padStart(2, "0")}${tag}`.slice(0, 10).toUpperCase(),
        shopId: ids.shop,
        shopMealId: ids.sm,
        deliveryPointId: ids.dp,
        phoneNormalized: `09000000${String(seq).padStart(2, "0")}`,
        totalVnd: 1000,
        status: "COOKING",
        items: { create: { ordererName: "Đầu", itemName: "Suất", unitPriceVnd: 1000, quantity: 1 } },
      },
    });
    return order.id;
  }

  /** Gộp giống placeOrder: cập nhật có điều kiện trạng thái, rồi thêm món. */
  async function merge(orderId: string, tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) {
    const { count } = await tx.order.updateMany({
      where: { id: orderId, status: { in: [...MERGEABLE_STATUSES] } },
      data: { totalVnd: { increment: 2000 } },
    });
    if (count === 1) {
      await tx.orderItem.create({
        data: { orderId, ordererName: "Thêm", itemName: "Suất", unitPriceVnd: 2000, quantity: 1 },
      });
    }
    return count;
  }

  const makeReady = (orderId: string) =>
    advanceOrderStatus(prisma as never, { shopId: ids.shop, orderId, seenStatus: "COOKING" });

  it("Làm xong khi một lần gộp đang giữ đơn: chờ gộp commit rồi mới READY, món thêm nằm trước khi chuyển", async () => {
    const orderId = await cookingOrder();
    let advance: ReturnType<typeof makeReady> | undefined;
    let advanceDone = false;
    await prisma.$transaction(async (tx) => {
      expect(await merge(orderId, tx)).toBe(1);
      advance = makeReady(orderId);
      void advance.then(() => (advanceDone = true));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(advanceDone).toBe(false);
    });
    expect(await advance).toMatchObject({ ok: true, status: "READY" });
    const row = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    expect(row).toMatchObject({ status: "READY", totalVnd: 3000 });
    expect(row.items).toHaveLength(2);
  });

  it("Làm xong commit trước: lần gộp sau không còn hàng nào (count = 0), đơn READY không đổi", async () => {
    const orderId = await cookingOrder();
    expect(await makeReady(orderId)).toMatchObject({ ok: true, status: "READY" });
    const count = await prisma.$transaction((tx) => merge(orderId, tx));
    expect(count).toBe(0);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    expect(row).toMatchObject({ status: "READY", totalVnd: 1000 });
    expect(row.items).toHaveLength(1);
  });

  it("gộp và Làm xong chạy song song nhiều lần: đơn READY luôn khớp món, không món nào thêm sau khi chuyển", async () => {
    for (let round = 0; round < 10; round++) {
      const orderId = await cookingOrder();
      const [count, advanced] = await Promise.all([
        prisma.$transaction((tx) => merge(orderId, tx)),
        makeReady(orderId),
      ]);
      expect(advanced).toMatchObject({ ok: true, status: "READY" });
      const row = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
      expect(row.status).toBe("READY");
      expect(row.items).toHaveLength(1 + count);
      expect(row.totalVnd).toBe(row.items.reduce((s, i) => s + i.unitPriceVnd * i.quantity, 0));
    }
  });
  async function orderWithStatus(status: "NEW" | "COOKING" | "READY" | "SHIPPED" | "CANCELLED") {
    seq += 1;
    const order = await prisma.order.create({
      data: {
        code: `R${String(seq).padStart(2, "0")}${tag}`.slice(0, 10).toUpperCase(),
        shopId: ids.shop,
        shopMealId: ids.sm,
        deliveryPointId: ids.dp,
        phoneNormalized: `09100000${String(seq).padStart(2, "0")}`,
        totalVnd: 1000,
        status,
      },
    });
    return order.id;
  }

  const reject = (orderId: string, reason = "Quán quá tải", otherText?: string) =>
    rejectOrder(prisma as never, { shopId: ids.shop, orderId, reason, otherText });

  it.each(["NEW", "COOKING"] as const)("quán từ chối đơn %s: CANCELLED, ghi người hủy, lý do và dữ liệu hoàn tác", async (from) => {
    const orderId = await orderWithStatus(from);
    const before = Date.now();
    expect(await reject(orderId, "Đơn trùng hoặc không thật")).toMatchObject({
      ok: true,
      from,
      status: "CANCELLED",
    });
    const row = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(row).toMatchObject({
      status: "CANCELLED",
      cancelledBy: "SHOP",
      cancelReason: "Đơn trùng hoặc không thật",
      prevStatus: from,
      statusChangedBy: "SHOP",
    });
    expect(row.statusChangedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it.each([
    ["READY", "ORDER_READY"],
    ["SHIPPED", "ORDER_SHIPPED"],
    ["CANCELLED", "ORDER_CANCELLED"],
  ] as const)("quán từ chối đơn %s bị chặn (%s), DB không đổi", async (status, code) => {
    const orderId = await orderWithStatus(status);
    const res = await reject(orderId);
    expect(res).toMatchObject({ ok: false, code });
    expect(!res.ok && res.message).toMatch(/không thể từ chối/);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(row).toMatchObject({ status, cancelledBy: null, cancelReason: null, prevStatus: null });
  });

  it('"Khác" rỗng hoặc dài hơn 100 ký tự bị từ chối, DB không đổi', async () => {
    const orderId = await orderWithStatus("NEW");
    expect(await reject(orderId, "Khác", " ")).toMatchObject({ ok: false, code: "OTHER_TEXT_REQUIRED" });
    expect(await reject(orderId, "Khác", "x".repeat(101))).toMatchObject({
      ok: false,
      code: "OTHER_TEXT_TOO_LONG",
    });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("NEW");
    expect(await reject(orderId, "Khác", "x".repeat(100))).toMatchObject({ ok: true });
    expect(await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      status: "CANCELLED",
      cancelReason: "x".repeat(100),
    });
  });

  it("hai lần từ chối song song: đúng một lần thành công", async () => {
    for (const from of ["NEW", "COOKING"] as const) {
      for (let round = 0; round < 5; round++) {
        const orderId = await orderWithStatus(from);
        const results = await Promise.all([reject(orderId, "Hết món"), reject(orderId, "Quán quá tải")]);
        const ok = results.filter((r) => r.ok);
        expect(ok).toHaveLength(1);
        expect(results.find((r) => !r.ok)).toMatchObject({ code: "ORDER_CANCELLED" });
        const row = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
        expect(row).toMatchObject({ status: "CANCELLED", prevStatus: from });
        expect(row.cancelReason).toBe(ok[0].ok ? ok[0].cancelReason : "");
      }
    }
  });

  it("từ chối và Làm xong song song: chỉ một bên thắng, không bao giờ cả hai", async () => {
    for (let round = 0; round < 10; round++) {
      const orderId = await orderWithStatus("COOKING");
      const [rejected, advanced] = await Promise.all([reject(orderId), makeReady(orderId)]);
      expect([rejected.ok, advanced.ok].filter(Boolean)).toHaveLength(1);
      const row = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
      expect(row.status).toBe(rejected.ok ? "CANCELLED" : "READY");
      if (!rejected.ok) expect(rejected.code).toBe("ORDER_READY");
    }
  });
  // ---- Hoàn tác một bước ----

  const undo = (orderId: string, now?: () => Date) =>
    undoOrderStatus(prisma as never, { shopId: ids.shop, orderId }, { now });
  const advance = (orderId: string, seenStatus: "NEW" | "COOKING" | "READY") =>
    advanceOrderStatus(prisma as never, { shopId: ids.shop, orderId, seenStatus });

  /** Khách sửa/hủy: cùng lệnh ghi như `conditionalUpdate` trong amend.ts. */
  async function customerAmend(orderId: string) {
    const { count } = await prisma.order.updateMany({
      where: { id: orderId, status: { in: [...MERGEABLE_STATUSES] } },
      data: { totalVnd: 500, editedAt: new Date(), lastChangeSummary: "Sửa" },
    });
    expect(count).toBe(1);
  }
  async function customerCancel(orderId: string) {
    const { count } = await prisma.order.updateMany({
      where: { id: orderId, status: { in: [...MERGEABLE_STATUSES] } },
      data: {
        status: "CANCELLED",
        editedAt: new Date(),
        lastChangeSummary: "Khách hủy đơn.",
        cancelledBy: "CUSTOMER",
        statusChangedBy: "CUSTOMER",
      },
    });
    expect(count).toBe(1);
  }

  it.each([
    ["Nhận làm", "NEW", "COOKING"],
    ["Làm xong", "COOKING", "READY"],
    ["Giao ship", "READY", "SHIPPED"],
  ] as const)("%s ghi dấu hoàn tác; hoàn tác trong 5 phút đưa đơn về đúng một bước", async (_label, from, to) => {
    const orderId = await orderWithStatus(from);
    expect(await advance(orderId, from)).toMatchObject({ ok: true, status: to });
    const changed = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(changed).toMatchObject({ status: to, prevStatus: from, statusChangedBy: "SHOP" });
    expect(changed.updatedAt.getTime()).toBe(changed.statusChangedAt!.getTime());

    // Sát mốc 5 phút vẫn được.
    const at = changed.statusChangedAt!.getTime() + UNDO_WINDOW_MS;
    expect(await undo(orderId, () => new Date(at))).toMatchObject({ ok: true, from: to, status: from });
    expect(await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      status: from,
      prevStatus: null,
      statusChangedBy: "SHOP",
    });
    // Lần hai liên tiếp: không hoàn tác chuỗi.
    expect(await undo(orderId)).toMatchObject({ ok: false, code: "NOTHING_TO_UNDO" });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe(from);
  });

  it.each(["NEW", "COOKING"] as const)("hoàn tác Từ chối đơn %s: về trạng thái cũ, xóa người hủy và lý do", async (from) => {
    const orderId = await orderWithStatus(from);
    expect(await reject(orderId, "Hết món")).toMatchObject({ ok: true });
    expect(await undo(orderId)).toMatchObject({ ok: true, from: "CANCELLED", status: from });
    expect(await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      status: from,
      cancelledBy: null,
      cancelReason: null,
      prevStatus: null,
    });
  });

  it("quá 5 phút: bị từ chối, DB không đổi", async () => {
    const orderId = await orderWithStatus("NEW");
    await advance(orderId, "NEW");
    const row = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    const late = row.statusChangedAt!.getTime() + UNDO_WINDOW_MS + 1;
    const res = await undo(orderId, () => new Date(late));
    expect(res).toMatchObject({ ok: false, code: "UNDO_EXPIRED" });
    expect(!res.ok && res.message).toMatch(/5 phút/);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      status: "COOKING",
      prevStatus: "NEW",
    });
  });

  it("khách sửa đơn sau khi quán đổi trạng thái: bị từ chối", async () => {
    const orderId = await orderWithStatus("NEW");
    await advance(orderId, "NEW");
    await customerAmend(orderId);
    expect(await undo(orderId)).toMatchObject({ ok: false, code: "ORDER_CHANGED" });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("COOKING");
  });

  it("gộp đơn sau khi quán đổi trạng thái: bị từ chối", async () => {
    const orderId = await orderWithStatus("NEW");
    await advance(orderId, "NEW");
    expect(await prisma.$transaction((tx) => merge(orderId, tx))).toBe(1);
    expect(await undo(orderId)).toMatchObject({ ok: false, code: "ORDER_CHANGED" });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("COOKING");
  });

  it("khách hủy sau khi quán đổi trạng thái, hoặc đơn do khách hủy: bị từ chối", async () => {
    const orderId = await orderWithStatus("NEW");
    await advance(orderId, "NEW");
    await customerCancel(orderId);
    const res = await undo(orderId);
    expect(res).toMatchObject({ ok: false, code: "CUSTOMER_CANCELLED" });
    expect(!res.ok && res.message).toMatch(/khách tự hủy/);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      status: "CANCELLED",
      cancelledBy: "CUSTOMER",
    });

    const other = await orderWithStatus("NEW");
    await customerCancel(other);
    expect(await undo(other)).toMatchObject({ ok: false, code: "CUSTOMER_CANCELLED" });
  });

  it("đơn chưa từng đổi trạng thái: không có gì để hoàn tác", async () => {
    const orderId = await orderWithStatus("NEW");
    expect(await undo(orderId)).toMatchObject({ ok: false, code: "NOTHING_TO_UNDO" });
  });

  it("hai lần hoàn tác song song: đúng một lần thành công", async () => {
    for (let round = 0; round < 10; round++) {
      const orderId = await orderWithStatus(round % 2 ? "NEW" : "COOKING");
      if (round % 2) await advance(orderId, "NEW");
      else await reject(orderId);
      const results = await Promise.all([undo(orderId), undo(orderId)]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.find((r) => !r.ok)).toMatchObject({ code: "NOTHING_TO_UNDO" });
      const row = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
      expect(row).toMatchObject({ status: round % 2 ? "NEW" : "COOKING", prevStatus: null, cancelledBy: null });
    }
  });

  it("hoàn tác và gộp đơn song song: không bao giờ hoàn tác sau khi đã gộp", async () => {
    for (let round = 0; round < 10; round++) {
      const orderId = await orderWithStatus("NEW");
      await advance(orderId, "NEW");
      const [undone, count] = await Promise.all([undo(orderId), prisma.$transaction((tx) => merge(orderId, tx))]);
      expect(count).toBe(1);
      const row = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
      expect(row.status).toBe(undone.ok ? "NEW" : "COOKING");
      if (!undone.ok) expect(undone.code).toBe("ORDER_CHANGED");
    }
  });
});
