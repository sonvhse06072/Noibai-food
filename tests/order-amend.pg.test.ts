import { execFileSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRequestRateLimiter } from "@/lib/auth/ratelimit";
import { prisma } from "@/lib/db";
import { getMealWindows } from "@/lib/admin/meal-windows";
import { amendOrder, cancelOrder, type AmendDeps } from "@/lib/order/amend";
import { ORDER_MAX_PORTIONS, placeOrder } from "@/lib/order/place";
import { advanceOrderStatus } from "@/lib/order/status";
import { vnServiceDate } from "@/lib/quan/shop-meal";

/**
 * Tranh chấp trên Postgres thật (tự chạy `prisma migrate deploy` trong beforeAll).
 * Bỏ qua khi không có DATABASE_URL.
 */
const hasDb = Boolean(process.env.DATABASE_URL);
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const MIGRATE_TIMEOUT_MS = 120_000;
const ROUNDS = 8;

describe.skipIf(!hasDb)("sửa/hủy đơn trên Postgres thật", () => {
  const tag = randomBytes(4).toString("hex");
  const ids = {
    shop: `a-shop-${tag}`,
    dp1: `a-dp1-${tag}`,
    dp2: `a-dp2-${tag}`,
    rice: `a-rice-${tag}`,
    set: `a-set-${tag}`,
  };
  const phones: string[] = [];
  let now: Date;
  let deps: AmendDeps;

  function newPhone(): string {
    const p = `09${String(randomInt(0, 100_000_000)).padStart(8, "0")}`;
    phones.push(p);
    return p;
  }

  async function place(phone: string, name = "Khách", quantity = 2) {
    const r = await placeOrder(
      {
        shopId: ids.shop,
        customerName: name,
        phone,
        deliveryPointId: ids.dp1,
        lines: [{ setMealId: ids.set, quantity }],
      },
      { now: () => now },
    );
    if (!r.ok) throw new Error(r.code);
    return r;
  }

  beforeAll(async () => {
    execFileSync(path.join(repoRoot, "node_modules", ".bin", "prisma"), ["migrate", "deploy"], {
      cwd: repoRoot,
      stdio: "inherit",
      env: process.env,
      timeout: MIGRATE_TIMEOUT_MS,
    });
    const windows = await getMealWindows();
    now = new Date(new Date(`2099-07-20T${windows.lunch.start}:00+07:00`).getTime() + 60_000);
    deps = { now: () => now, limiter: createRequestRateLimiter(100_000), ip: "pg-test" };

    await prisma.shop.create({ data: { id: ids.shop, slug: ids.shop, name: `Quán ${tag}` } });
    await prisma.deliveryPoint.createMany({
      data: [
        { id: ids.dp1, name: `Điểm 1 ${tag}` },
        { id: ids.dp2, name: `Điểm 2 ${tag}` },
      ],
    });
    await prisma.dish.create({
      data: { id: ids.rice, shopId: ids.shop, name: "Cơm", priceVnd: 10000 },
    });
    await prisma.setMeal.create({
      data: {
        id: ids.set,
        shopId: ids.shop,
        name: "Suất cơm",
        priceVnd: 30000,
        items: { create: [{ dishId: ids.rice }] },
      },
    });
    await prisma.shopMeal.create({
      data: {
        shopId: ids.shop,
        serviceDate: vnServiceDate(now),
        mealType: "LUNCH",
        openAt: new Date(now.getTime() - 60_000),
        closeAt: new Date(now.getTime() + 3_600_000),
        isOpen: true,
      },
    });
  }, MIGRATE_TIMEOUT_MS + 10_000);

  afterAll(async () => {
    await prisma.knownPhone.deleteMany({ where: { phoneNormalized: { in: phones } } });
    await prisma.notification.deleteMany({ where: { shopId: ids.shop } });
    await prisma.orderItem.deleteMany({ where: { order: { shopId: ids.shop } } });
    await prisma.order.deleteMany({ where: { shopId: ids.shop } });
    await prisma.shopMeal.deleteMany({ where: { shopId: ids.shop } });
    await prisma.setMeal.deleteMany({ where: { shopId: ids.shop } });
    await prisma.dish.deleteMany({ where: { shopId: ids.shop } });
    await prisma.shop.deleteMany({ where: { id: ids.shop } });
    await prisma.deliveryPoint.deleteMany({ where: { id: { in: [ids.dp1, ids.dp2] } } });
    await prisma.$disconnect();
  });

  it("sửa số lượng + điểm giao: tổng đúng, giá suất cũ giữ nguyên dù quán đổi giá", async () => {
    const phone = newPhone();
    const placed = await place(phone);
    await prisma.setMeal.update({ where: { id: ids.set }, data: { priceVnd: 99000 } });
    try {
      const [item] = await prisma.orderItem.findMany({ where: { orderId: placed.orderId } });
      const r = await amendOrder(
        {
          code: placed.code,
          phone,
          items: [{ itemId: item.id, quantity: 3 }],
          deliveryPointId: ids.dp2,
        },
        deps,
      );
      expect(r).toMatchObject({ ok: true, totalVnd: 90000, deliveryChanged: true });
      const row = await prisma.order.findUniqueOrThrow({
        where: { id: placed.orderId },
        include: { items: true },
      });
      expect(row.totalVnd).toBe(90000);
      expect(row.deliveryPointId).toBe(ids.dp2);
      expect(row.editedAt).not.toBeNull();
      expect(row.lastChangeSummary).toContain("2 → 3 suất");
      expect(row.items.map((i) => [i.unitPriceVnd, i.quantity])).toEqual([[30000, 3]]);
    } finally {
      await prisma.setMeal.update({ where: { id: ids.set }, data: { priceVnd: 30000 } });
    }
  });

  it("quán bấm Làm xong cùng lúc khách hủy: đúng một bên thắng, bên thua nhận lỗi tiếng Việt", async () => {
    const outcomes = new Set<string>();
    for (let round = 0; round < ROUNDS; round++) {
      const phone = newPhone();
      const placed = await place(phone);
      await prisma.order.update({ where: { id: placed.orderId }, data: { status: "COOKING" } });

      const [customer, seller] = await Promise.all([
        cancelOrder({ code: placed.code, phone }, deps),
        advanceOrderStatus(prisma as never, {
          shopId: ids.shop,
          orderId: placed.orderId,
          seenStatus: "COOKING",
        }),
      ]);
      const row = await prisma.order.findUniqueOrThrow({ where: { id: placed.orderId } });
      expect([customer.ok, seller.ok].filter(Boolean)).toHaveLength(1);
      if (customer.ok) {
        expect(row.status).toBe("CANCELLED");
        expect(seller.ok).toBe(false);
        if (!seller.ok) expect(seller.message).toMatch(/hủy|trạng thái/);
        outcomes.add("customer");
      } else {
        expect(row.status).toBe("READY");
        expect(customer.message).toBe("Quán đã làm xong, không hủy được.");
        expect(row.editedAt).toBeNull();
        outcomes.add("seller");
      }
    }
    expect(outcomes.size).toBeGreaterThan(0);
  });

  it("quán bấm Làm xong cùng lúc khách sửa: sửa thua thì không ghi gì", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const phone = newPhone();
      const placed = await place(phone);
      await prisma.order.update({ where: { id: placed.orderId }, data: { status: "COOKING" } });
      const [item] = await prisma.orderItem.findMany({ where: { orderId: placed.orderId } });

      const [customer, seller] = await Promise.all([
        amendOrder({ code: placed.code, phone, items: [{ itemId: item.id, quantity: 1 }] }, deps),
        advanceOrderStatus(prisma as never, {
          shopId: ids.shop,
          orderId: placed.orderId,
          seenStatus: "COOKING",
        }),
      ]);
      expect(seller.ok).toBe(true);
      const row = await prisma.order.findUniqueOrThrow({
        where: { id: placed.orderId },
        include: { items: true },
      });
      expect(row.status).toBe("READY");
      if (customer.ok) {
        // Sửa commit trước khi quán bấm: thay đổi được giữ, tổng khớp suất.
        expect(row.totalVnd).toBe(30000);
        expect(row.items[0].quantity).toBe(1);
      } else {
        expect(customer.message).toBe("Quán đã làm xong, không sửa được.");
        expect(row.totalVnd).toBe(60000);
        expect(row.items[0].quantity).toBe(2);
      }
    }
  });

  it("đặt thêm (gộp đơn) cùng lúc khách sửa: không ghi đè, tổng luôn khớp các suất", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const phone = newPhone();
      const placed = await place(phone, "An", 2);
      const [item] = await prisma.orderItem.findMany({ where: { orderId: placed.orderId } });

      const [amended, merged] = await Promise.all([
        amendOrder({ code: placed.code, phone, items: [{ itemId: item.id, quantity: 1 }] }, deps),
        place(phone, "Bình", 1),
      ]);
      expect(amended.ok).toBe(true);
      expect(merged.merged).toBe(true);
      expect(merged.orderId).toBe(placed.orderId);

      const row = await prisma.order.findUniqueOrThrow({
        where: { id: placed.orderId },
        include: { items: { orderBy: { createdAt: "asc" } } },
      });
      expect(row.items.map((i) => [i.ordererName, i.quantity])).toEqual([
        ["An", 1],
        ["Bình", 1],
      ]);
      expect(row.totalVnd).toBe(row.items.reduce((s, i) => s + i.unitPriceVnd * i.quantity, 0));
      expect(row.totalVnd).toBe(60000);
    }
  });

  it("suất bị ẩn hoặc món hết: tăng bị từ chối, giảm vẫn được", async () => {
    const hide = [
      {
        name: "suất bị ẩn",
        on: () => prisma.setMeal.update({ where: { id: ids.set }, data: { isHidden: true } }),
        off: () => prisma.setMeal.update({ where: { id: ids.set }, data: { isHidden: false } }),
        names: ["Suất cơm"],
      },
      {
        name: "món trong suất hết",
        on: () => prisma.dish.update({ where: { id: ids.rice }, data: { isAvailable: false } }),
        off: () => prisma.dish.update({ where: { id: ids.rice }, data: { isAvailable: true } }),
        names: ["Cơm"],
      },
    ];
    for (const c of hide) {
      const phone = newPhone();
      const placed = await place(phone, "An", 2);
      const [item] = await prisma.orderItem.findMany({ where: { orderId: placed.orderId } });
      await c.on();
      try {
        const up = await amendOrder(
          { code: placed.code, phone, items: [{ itemId: item.id, quantity: 3 }] },
          deps,
        );
        expect(up, c.name).toMatchObject({
          ok: false,
          code: "ITEM_UNAVAILABLE",
          itemNames: c.names,
        });
        let row = await prisma.order.findUniqueOrThrow({
          where: { id: placed.orderId },
          include: { items: true },
        });
        expect(row.items[0].quantity).toBe(2);
        expect(row.totalVnd).toBe(60000);
        expect(row.editedAt).toBeNull();

        const down = await amendOrder(
          { code: placed.code, phone, items: [{ itemId: item.id, quantity: 1 }] },
          deps,
        );
        expect(down, c.name).toMatchObject({ ok: true, totalVnd: 30000 });
        row = await prisma.order.findUniqueOrThrow({
          where: { id: placed.orderId },
          include: { items: true },
        });
        expect(row.items[0].quantity).toBe(1);
        expect(row.totalVnd).toBe(30000);
      } finally {
        await c.off();
      }
    }
  });

  it(`tăng làm đơn quá ${ORDER_MAX_PORTIONS} suất thì từ chối`, async () => {
    const phone = newPhone();
    const placed = await place(phone, "An", 2);
    const [item] = await prisma.orderItem.findMany({ where: { orderId: placed.orderId } });
    const r = await amendOrder(
      { code: placed.code, phone, items: [{ itemId: item.id, quantity: ORDER_MAX_PORTIONS }] },
      deps,
    );
    expect(r).toMatchObject({ ok: true });
    await place(phone, "Bình", 1);
    const again = await amendOrder(
      { code: placed.code, phone, items: [{ itemId: item.id, quantity: ORDER_MAX_PORTIONS }] },
      deps,
    );
    expect(again).toMatchObject({ ok: false, code: "NO_CHANGES" });
    const rows = await prisma.orderItem.findMany({
      where: { orderId: placed.orderId },
      orderBy: { createdAt: "asc" },
    });
    const bump = await amendOrder(
      { code: placed.code, phone, items: [{ itemId: rows[1].id, quantity: 2 }] },
      deps,
    );
    expect(bump).toMatchObject({ ok: false, code: "TOO_MANY_PORTIONS" });
  });

  it("số điện thoại khác không hủy được; bỏ hết suất thì CANCELLED", async () => {
    const phone = newPhone();
    const placed = await place(phone);
    const other = await cancelOrder({ code: placed.code, phone: newPhone() }, deps);
    expect(other).toMatchObject({ ok: false, code: "ORDER_NOT_FOUND" });
    const [item] = await prisma.orderItem.findMany({ where: { orderId: placed.orderId } });
    const r = await amendOrder(
      { code: placed.code, phone, items: [{ itemId: item.id, quantity: 0 }] },
      deps,
    );
    expect(r).toMatchObject({ ok: true, status: "CANCELLED" });
    const row = await prisma.order.findUniqueOrThrow({ where: { id: placed.orderId } });
    expect(row.status).toBe("CANCELLED");
    const notes = await prisma.notification.findMany({ where: { orderId: placed.orderId } });
    expect(notes.map((n) => n.type).sort()).toEqual(["ORDER_CANCELLED", "ORDER_NEW"]);
  });
});
