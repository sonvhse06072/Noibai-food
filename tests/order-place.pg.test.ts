import { randomBytes, randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { getMealWindows } from "@/lib/admin/meal-windows";
import { placeOrder, type PlaceOrderInput } from "@/lib/order/place";
import { vnServiceDate } from "@/lib/quan/shop-meal";

/**
 * Chạy trên Postgres thật (cần DATABASE_URL đã `prisma migrate deploy`).
 * Bỏ qua khi không có DATABASE_URL, giống các e2e cần database.
 */
const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)("placeOrder trên Postgres thật", () => {
  const tag = randomBytes(4).toString("hex");
  const ids = {
    shop: `t-shop-${tag}`,
    dp1: `t-dp1-${tag}`,
    dp2: `t-dp2-${tag}`,
    rice: `t-rice-${tag}`,
    pork: `t-pork-${tag}`,
    set: `t-set-${tag}`,
  };
  const phones: string[] = [];
  let now: Date;

  function newPhone(): string {
    const p = `09${String(randomInt(0, 100_000_000)).padStart(8, "0")}`;
    phones.push(p);
    return p;
  }

  function input(phone: string, over: Partial<PlaceOrderInput> = {}): PlaceOrderInput {
    return {
      shopId: ids.shop,
      customerName: "Khách",
      phone,
      deliveryPointId: ids.dp1,
      lines: [{ setMealId: ids.set, quantity: 1 }],
      ...over,
    };
  }

  beforeAll(async () => {
    const windows = await getMealWindows();
    // Một ngày xa trong tương lai, 1 phút sau giờ bắt đầu bữa trưa (giờ VN).
    now = new Date(`2099-06-15T${windows.lunch.start}:00+07:00`);
    now = new Date(now.getTime() + 60_000);
    await prisma.shop.create({ data: { id: ids.shop, slug: `t-shop-${tag}`, name: `Quán test ${tag}` } });
    await prisma.deliveryPoint.createMany({
      data: [
        { id: ids.dp1, name: `Điểm 1 ${tag}` },
        { id: ids.dp2, name: `Điểm 2 ${tag}` },
      ],
    });
    await prisma.dish.createMany({
      data: [
        { id: ids.rice, shopId: ids.shop, name: "Cơm", priceVnd: 10000 },
        { id: ids.pork, shopId: ids.shop, name: "Thịt kho", priceVnd: 25000 },
      ],
    });
    await prisma.setMeal.create({
      data: {
        id: ids.set,
        shopId: ids.shop,
        name: "Suất thịt kho",
        priceVnd: 35000,
        items: { create: [{ dishId: ids.rice }, { dishId: ids.pork }] },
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
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { shopId: ids.shop } });
    await prisma.order.deleteMany({ where: { shopId: ids.shop } });
    await prisma.shop.deleteMany({ where: { id: ids.shop } });
    await prisma.deliveryPoint.deleteMany({ where: { id: { in: [ids.dp1, ids.dp2] } } });
    await prisma.knownPhone.deleteMany({ where: { phoneNormalized: { in: phones } } });
    await prisma.$disconnect();
  });

  const deps = () => ({ now: () => now });

  it("hai lần đặt cùng số gửi song song chỉ tạo một đơn", async () => {
    const phone = newPhone();
    const results = await Promise.all([
      placeOrder(input(phone, { customerName: "An" }), deps()),
      placeOrder(input(phone, { customerName: "Bình", lines: [{ setMealId: ids.set, quantity: 2 }] }), deps()),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.ok && r.merged)).toHaveLength(1);

    const orders = await prisma.order.findMany({
      where: { shopId: ids.shop, phoneNormalized: phone },
      include: { items: true },
    });
    expect(orders).toHaveLength(1);
    expect(orders[0].totalVnd).toBe(105000);
    expect(orders[0].items.map((i) => i.ordererName).sort()).toEqual(["An", "Bình"]);

    const known = await prisma.knownPhone.findUnique({ where: { phoneNormalized: phone } });
    expect(known?.orderCount).toBe(2);
    const types = await prisma.notification.findMany({
      where: { orderId: orders[0].id },
      select: { type: true },
    });
    expect(types.map((t) => t.type).sort()).toEqual(["ORDER_MERGED", "ORDER_NEW"]);
  });

  it("nhiều lần đặt song song cùng số vẫn chỉ một đơn, tổng tiền đúng", async () => {
    const phone = newPhone();
    const n = 8;
    const results = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        placeOrder(input(phone, { customerName: `Người ${i}` }), deps()),
      ),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    const orders = await prisma.order.findMany({
      where: { shopId: ids.shop, phoneNormalized: phone },
      include: { items: true },
    });
    expect(orders).toHaveLength(1);
    expect(orders[0].items).toHaveLength(n);
    expect(orders[0].totalVnd).toBe(n * 35000);
  });

  it("đổi điểm giao, đổi giá sau đó: đơn lấy điểm mới, giá cũ giữ nguyên", async () => {
    const phone = newPhone();
    await placeOrder(input(phone), deps());
    const r = await placeOrder(input(phone, { deliveryPointId: ids.dp2 }), deps());
    expect(r).toMatchObject({ ok: true, merged: true, deliveryChanged: true, totalVnd: 70000 });

    await prisma.setMeal.update({ where: { id: ids.set }, data: { priceVnd: 99000 } });
    try {
      const order = await prisma.order.findFirstOrThrow({
        where: { shopId: ids.shop, phoneNormalized: phone },
        include: { items: true },
      });
      expect(order).toMatchObject({ deliveryPointId: ids.dp2, deliveryChanged: true, totalVnd: 70000 });
      expect(order.items.map((i) => i.unitPriceVnd)).toEqual([35000, 35000]);
    } finally {
      await prisma.setMeal.update({ where: { id: ids.set }, data: { priceVnd: 35000 } });
    }
  });

  it("món vừa hết: không ghi gì", async () => {
    const phone = newPhone();
    await prisma.dish.update({ where: { id: ids.pork }, data: { isAvailable: false } });
    try {
      const r = await placeOrder(input(phone), deps());
      expect(r).toMatchObject({ ok: false, code: "ITEM_UNAVAILABLE", itemNames: ["Thịt kho"] });
    } finally {
      await prisma.dish.update({ where: { id: ids.pork }, data: { isAvailable: true } });
    }
    expect(await prisma.order.count({ where: { phoneNormalized: phone } })).toBe(0);
    expect(await prisma.knownPhone.count({ where: { phoneNormalized: phone } })).toBe(0);
  });
});
