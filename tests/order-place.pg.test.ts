import { execFileSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { findOrCreatePriceTier } from "@/lib/shared-price-tier";
import { getMealWindows } from "@/lib/admin/meal-windows";
import { placeOrder, type PlaceOrderDb, type PlaceOrderInput, type PlaceOrderTx } from "@/lib/order/place";
import { advanceOrderStatus } from "@/lib/order/status";
import { rejectOrder } from "@/lib/order/reject";
import { countSoldLast7Days } from "@/lib/khach/shops";
import { vnServiceDate } from "@/lib/quan/shop-meal";

const sharedTierId = async (priceVnd: number) => (await findOrCreatePriceTier(prisma, priceVnd)).id;

/**
 * Chạy trên Postgres thật (tự chạy `prisma migrate deploy` trong beforeAll).
 * Bỏ qua khi không có DATABASE_URL, giống các e2e cần database.
 */
const hasDb = Boolean(process.env.DATABASE_URL);
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const MIGRATE_TIMEOUT_MS = 120_000;

function deployMigrations(): void {
  const prismaBin = path.join(
    repoRoot,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "prisma.cmd" : "prisma",
  );
  execFileSync(prismaBin, ["migrate", "deploy"], {
    cwd: repoRoot,
    stdio: "inherit",
    env: process.env,
    timeout: MIGRATE_TIMEOUT_MS,
  });
}

describe.skipIf(!hasDb)("placeOrder trên Postgres thật", () => {
  const tag = randomBytes(4).toString("hex");
  const ids = {
    shop: `t-shop-${tag}`,
    dp1: `t-dp1-${tag}`,
    dp2: `t-dp2-${tag}`,
    rice: `t-rice-${tag}`,
    pork: `t-pork-${tag}`,
    set: `t-set-${tag}`,
    shop2: `t-shop2-${tag}`,
    tier35: `t-tier35-${tag}`,
    tierDeleted: `t-tierdel-${tag}`,
    tierOther: `t-tierother-${tag}`,
    tea: `t-tea-${tag}`,
    set40: `t-set40-${tag}`,
    pho: `t-pho-${tag}`,
    quay: `t-quay-${tag}`,
    set2: `t-set2-${tag}`,
  };
  const phones: string[] = [];
  const created = {
    shop: false,
    deliveryPoints: false,
    dishes: false,
    setMeal: false,
    shopMeal: false,
    shop2: false,
  };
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
    if (!process.env.DATABASE_URL) return;
    deployMigrations();

    const windows = await getMealWindows();
    // Một ngày xa trong tương lai, 1 phút sau giờ bắt đầu bữa trưa (giờ VN).
    now = new Date(`2099-06-15T${windows.lunch.start}:00+07:00`);
    now = new Date(now.getTime() + 60_000);
    await prisma.shop.create({
      data: { id: ids.shop, slug: `t-shop-${tag}`, name: `Quán test ${tag}`, saleMode: "COMBO" },
    });
    created.shop = true;
    await prisma.deliveryPoint.createMany({
      data: [
        { id: ids.dp1, name: `Điểm 1 ${tag}` },
        { id: ids.dp2, name: `Điểm 2 ${tag}` },
      ],
    });
    created.deliveryPoints = true;
    await prisma.dish.createMany({
      data: [
        { id: ids.rice, shopId: ids.shop, name: "Cơm", priceVnd: 10000 },
        { id: ids.pork, shopId: ids.shop, name: "Thịt kho", priceVnd: 25000 },
        // Món lẻ (có đơn giá) của quán COMBO.
        { id: ids.tea, shopId: ids.shop, name: "Trà đá", unitPriceVnd: 5000 },
      ],
    });
    created.dishes = true;
    await prisma.setMeal.create({
      data: {
        id: ids.set,
        shopId: ids.shop,
        name: "Suất thịt kho",
        priceVnd: 35000,
        items: { create: [{ dishId: ids.rice }, { dishId: ids.pork }] },
      },
    });
    await prisma.setMeal.create({
      data: {
        id: ids.set40,
        shopId: ids.shop,
        name: "Suất 40",
        priceVnd: 40000,
        items: { create: [{ dishId: ids.rice }] },
      },
    });
    created.setMeal = true;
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
    created.shopMeal = true;
    // Quán 2 bán món lẻ (ITEM).
    await prisma.shop.create({
      data: { id: ids.shop2, slug: `t-shop2-${tag}`, name: `Quán test 2 ${tag}`, saleMode: "ITEM" },
    });
    created.shop2 = true;
    await prisma.dish.createMany({
      data: [
        { id: ids.pho, shopId: ids.shop2, name: "Phở bò", unitPriceVnd: 45000 },
        { id: ids.quay, shopId: ids.shop2, name: "Quẩy" },
      ],
    });
    await prisma.setMeal.create({
      data: {
        id: ids.set2,
        shopId: ids.shop2,
        name: "Suất phở",
        priceVnd: 50000,
        items: { create: [{ dishId: ids.quay }] },
      },
    });
    await prisma.shopMeal.create({
      data: {
        shopId: ids.shop2,
        serviceDate: vnServiceDate(now),
        mealType: "LUNCH",
        openAt: new Date(now.getTime() - 60_000),
        closeAt: new Date(now.getTime() + 3_600_000),
        isOpen: true,
      },
    });
    await prisma.shopPriceTier.createMany({
      data: [
        { id: ids.tier35, shopId: ids.shop, priceVnd: 35000, priceTierId: await sharedTierId(35000) },
        {
          id: ids.tierDeleted,
          shopId: ids.shop,
          priceVnd: 30000,
          priceTierId: await sharedTierId(30000),
          deletedAt: new Date(),
        },
        { id: ids.tierOther, shopId: ids.shop2, priceVnd: 40000, priceTierId: await sharedTierId(40000) },
      ],
    });
  }, MIGRATE_TIMEOUT_MS + 10_000);

  afterAll(async () => {
    try {
      if (phones.length > 0) {
        await prisma.knownPhone.deleteMany({ where: { phoneNormalized: { in: phones } } });
      }
      if (created.shop) {
        await prisma.notification.deleteMany({ where: { shopId: ids.shop } });
        await prisma.orderItem.deleteMany({ where: { order: { shopId: ids.shop } } });
        await prisma.order.deleteMany({ where: { shopId: ids.shop } });
        if (created.shopMeal) {
          await prisma.shopMeal.deleteMany({ where: { shopId: ids.shop } });
        }
        if (created.setMeal) {
          await prisma.setMeal.deleteMany({ where: { shopId: ids.shop } });
        }
        if (created.dishes) {
          await prisma.dish.deleteMany({ where: { shopId: ids.shop } });
        }
        await prisma.shopPriceTier.deleteMany({ where: { shopId: ids.shop } });
        await prisma.shop.deleteMany({ where: { id: ids.shop } });
      }
      if (created.shop2) {
        await prisma.notification.deleteMany({ where: { shopId: ids.shop2 } });
        await prisma.orderItem.deleteMany({ where: { order: { shopId: ids.shop2 } } });
        await prisma.order.deleteMany({ where: { shopId: ids.shop2 } });
        await prisma.shopMeal.deleteMany({ where: { shopId: ids.shop2 } });
        await prisma.setMeal.deleteMany({ where: { shopId: ids.shop2 } });
        await prisma.dish.deleteMany({ where: { shopId: ids.shop2 } });
        await prisma.shopPriceTier.deleteMany({ where: { shopId: ids.shop2 } });
        await prisma.shop.deleteMany({ where: { id: ids.shop2 } });
      }
      if (created.deliveryPoints) {
        await prisma.deliveryPoint.deleteMany({ where: { id: { in: [ids.dp1, ids.dp2] } } });
      }
    } finally {
      await prisma.$disconnect();
    }
  });

  const deps = () => ({ now: () => now });

  it("25 người cùng một số: lần lượt và song song (5 một lúc) đều gộp vào một đơn", async () => {
    const phone = newPhone();
    const one = (i: number) =>
      placeOrder(
        input(phone, { customerName: `Người ${i}`, lines: [{ setMealId: ids.set, quantity: 1 + (i % 2) }] }),
        { ...deps(), takeIpSlot: () => true },
      );
    for (let i = 0; i < 10; i++) expect(await one(i)).toMatchObject({ ok: true });
    for (let i = 10; i < 25; i += 5) {
      const rs = await Promise.all([0, 1, 2, 3, 4].map((k) => one(i + k)));
      expect(rs.every((r) => r.ok)).toBe(true);
    }
    const orders = await prisma.order.findMany({ where: { phoneNormalized: phone }, include: { items: true } });
    expect(orders).toHaveLength(1);
    const total = orders[0].items.reduce((s, it) => s + it.quantity, 0);
    expect(total).toBeLessThanOrEqual(50);
    expect(orders[0].items).toHaveLength(25);
  });

  it("gửi lại cùng clientRequestId không lấy lượt IP", async () => {
    const phone = newPhone();
    const id = `req-${tag}-limit`;
    expect(await placeOrder(input(phone, { clientRequestId: id }), deps())).toMatchObject({ ok: true });
    let taken = 0;
    const again = await placeOrder(input(phone, { clientRequestId: id }), {
      ...deps(),
      takeIpSlot: () => (taken++, false),
    });
    expect(again).toMatchObject({ ok: true, replayed: true });
    expect(taken).toBe(0);
  });

  it("số có 20 đơn riêng trong bữa: đơn mới bị từ chối, gộp vào đơn đang mở vẫn được", async () => {
    const phone = newPhone();
    for (let i = 0; i < 20; i++) {
      const r = await placeOrder(input(phone, { customerName: `K${i}` }), deps());
      if (!r.ok) throw new Error(r.code);
      await prisma.order.update({ where: { id: r.orderId }, data: { status: "READY" } });
    }
    const blocked = await placeOrder(input(phone), deps());
    expect(blocked).toMatchObject({ ok: false, code: "PHONE_ORDER_LIMIT" });
    expect(await prisma.order.count({ where: { phoneNormalized: phone } })).toBe(20);
    const last = await prisma.order.findFirstOrThrow({ where: { phoneNormalized: phone } });
    await prisma.order.update({ where: { id: last.id }, data: { status: "NEW" } });
    expect(await placeOrder(input(phone), deps())).toMatchObject({ ok: true, merged: true });
  });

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

  it("suất tự chọn: giá theo mức giá dù giá món khác; ghi chú được lưu", async () => {
    const phone = newPhone();
    const r = await placeOrder(
      input(phone, {
        lines: [
          { dishIds: [ids.rice, ids.pork], priceTierId: ids.tier35, quantity: 2, note: "  Ít cơm  " },
          { setMealId: ids.set, quantity: 1, note: "Không hành" },
        ],
      }),
      deps(),
    );
    // Giá món: 10.000 + 25.000; mức giá 35.000 — đổi giá món để chắc chắn không cộng món.
    expect(r).toMatchObject({ ok: true, totalVnd: 2 * 35000 + 35000 });

    await prisma.dish.update({ where: { id: ids.pork }, data: { priceVnd: 90000 } });
    try {
      const r2 = await placeOrder(
        input(phone, { lines: [{ dishIds: [ids.pork], priceTierId: ids.tier35, quantity: 1 }] }),
        deps(),
      );
      expect(r2).toMatchObject({ ok: true, merged: true, totalVnd: 3 * 35000 + 35000 });
    } finally {
      await prisma.dish.update({ where: { id: ids.pork }, data: { priceVnd: 25000 } });
    }

    const order = await prisma.order.findFirstOrThrow({
      where: { shopId: ids.shop, phoneNormalized: phone },
      include: { items: { orderBy: { createdAt: "asc" } } },
    });
    expect(order.totalVnd).toBe(140000);
    const byName = Object.fromEntries(order.items.map((i) => [i.itemName, i]));
    expect(byName["Suất tự chọn: Cơm + Thịt kho"]).toMatchObject({
      unitPriceVnd: 35000,
      quantity: 2,
      note: "Ít cơm",
    });
    expect(byName["Suất thịt kho"]).toMatchObject({ unitPriceVnd: 35000, note: "Không hành" });
    expect(byName["Thịt kho"]).toMatchObject({ unitPriceVnd: 35000, note: null, dishId: ids.pork });
  });

  it("mức giá của quán khác hoặc đã xóa bị từ chối, không ghi gì", async () => {
    for (const priceTierId of [ids.tierOther, ids.tierDeleted]) {
      const phone = newPhone();
      const r = await placeOrder(
        input(phone, { lines: [{ dishIds: [ids.rice], priceTierId, quantity: 1 }] }),
        deps(),
      );
      expect(r).toMatchObject({ ok: false, code: "PRICE_TIER_NOT_FOUND" });
      expect(await prisma.order.count({ where: { phoneNormalized: phone } })).toBe(0);
      expect(await prisma.knownPhone.count({ where: { phoneNormalized: phone } })).toBe(0);
    }
  });

  it("ghi chú quá 200 ký tự bị từ chối, không ghi gì", async () => {
    const phone = newPhone();
    const r = await placeOrder(
      input(phone, { lines: [{ setMealId: ids.set, quantity: 1, note: "a".repeat(201) }] }),
      deps(),
    );
    expect(r).toMatchObject({ ok: false, code: "INVALID_NOTE" });
    expect(await prisma.order.count({ where: { phoneNormalized: phone } })).toBe(0);
  });

  it("đặt song song suất tự chọn theo mức giá cùng số: một đơn, tổng đúng", async () => {
    const phone = newPhone();
    const n = 6;
    const results = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        placeOrder(
          input(phone, {
            customerName: `Người ${i}`,
            lines: [{ dishIds: [ids.rice, ids.pork], priceTierId: ids.tier35, quantity: 1, note: `Suất ${i}` }],
          }),
          deps(),
        ),
      ),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    const orders = await prisma.order.findMany({
      where: { shopId: ids.shop, phoneNormalized: phone },
      include: { items: true },
    });
    expect(orders).toHaveLength(1);
    expect(orders[0].totalVnd).toBe(n * 35000);
    expect(orders[0].items.map((i) => i.note).sort()).toEqual(
      Array.from({ length: n }, (_, i) => `Suất ${i}`).sort(),
    );
  });

  it("quán có mức giá: suất tự chọn thiếu priceTierId bị từ chối, không ghi gì", async () => {
    const phone = newPhone();
    // Giá món: cơm 10.000 < mức thấp nhất 35.000 — không được lách bằng cách bỏ mức giá.
    const r = await placeOrder(input(phone, { lines: [{ dishIds: [ids.rice], quantity: 1 }] }), deps());
    expect(r).toMatchObject({ ok: false, code: "PRICE_TIER_NOT_FOUND" });
    expect(await prisma.order.count({ where: { phoneNormalized: phone } })).toBe(0);
    expect(await prisma.knownPhone.count({ where: { phoneNormalized: phone } })).toBe(0);
  });

  it("quán chưa có mức giá còn hiệu lực: suất tự chọn thiếu mức giá vẫn bị từ chối, không cộng giá món", async () => {
    const phone = newPhone();
    const active = await prisma.shopPriceTier.findMany({
      where: { shopId: ids.shop, deletedAt: null },
      select: { id: true },
    });
    const activeIds = active.map((t) => t.id);
    await prisma.shopPriceTier.updateMany({
      where: { id: { in: activeIds } },
      data: { deletedAt: new Date() },
    });
    try {
      const r = await placeOrder(
        input(phone, { lines: [{ dishIds: [ids.rice, ids.pork], quantity: 2 }] }),
        deps(),
      );
      expect(r).toMatchObject({ ok: false, code: "PRICE_TIER_NOT_FOUND" });
      expect(await prisma.order.count({ where: { phoneNormalized: phone } })).toBe(0);
      expect(await prisma.knownPhone.count({ where: { phoneNormalized: phone } })).toBe(0);
    } finally {
      await prisma.shopPriceTier.updateMany({
        where: { id: { in: activeIds } },
        data: { deletedAt: null },
      });
    }
  });

  it("ghi chú: ký tự điều khiển bị bỏ, xuống dòng thành dấu cách", async () => {
    const phone = newPhone();
    const r = await placeOrder(
      input(phone, {
        lines: [{ setMealId: ids.set, quantity: 1, note: "Ít\u0000 cơm\nkhông\u007F hành\u001B" }],
      }),
      deps(),
    );
    expect(r.ok).toBe(true);
    const item = await prisma.orderItem.findFirstOrThrow({ where: { order: { phoneNormalized: phone } } });
    expect(item.note).toBe("Ít cơm không hành");
  });

  async function nothingWritten(phone: string) {
    expect(await prisma.order.count({ where: { phoneNormalized: phone } })).toBe(0);
    expect(await prisma.knownPhone.count({ where: { phoneNormalized: phone } })).toBe(0);
  }

  it("giới hạn món theo mức giá: gửi thẳng suất vượt giới hạn bị từ chối PRICE_TIER_LIMIT, không ghi gì", async () => {
    const t40 = await prisma.shopPriceTier.create({
      data: { shopId: ids.shop, priceVnd: 42000, priceTierId: await sharedTierId(42000) },
    });
    const man = await prisma.shopDishGroup.create({
      data: { shopId: ids.shop, name: "Mặn", nameKey: `man-${tag}` },
    });
    const rau = await prisma.shopDishGroup.create({
      data: { shopId: ids.shop, name: "Rau", nameKey: `rau-${tag}`, sortOrder: 1 },
    });
    const mk = (name: string, groupId: string) =>
      prisma.dish.create({ data: { shopId: ids.shop, name: `${name} ${tag}`, groupId } });
    const m = await Promise.all([1, 2, 3, 4].map((n) => mk(`Mặn ${n}`, man.id)));
    const r = await Promise.all([1, 2, 3].map((n) => mk(`Rau ${n}`, rau.id)));
    // Ví dụ của plan (mặn ≤ 3, rau ≤ 2, tổng ≤ 4), gắn theo mức giá chung.
    await prisma.shopTierLimit.create({
      data: {
        shopId: ids.shop,
        priceTierId: t40.priceTierId,
        maxDishes: 4,
        groups: {
          create: [
            { groupId: man.id, maxCount: 3 },
            { groupId: rau.id, maxCount: 2 },
          ],
        },
      },
    });
    const line = (dishIds: string[]) => [{ dishIds, priceTierId: t40.id, quantity: 1 }];
    try {
      // 3 mặn + 1 rau và 2 mặn + 2 rau được; cơm ("Không tính") không đếm.
      for (const dishIds of [
        [ids.rice, m[0].id, m[1].id, m[2].id, r[0].id],
        [m[0].id, m[1].id, r[0].id, r[1].id],
      ]) {
        const ok = await placeOrder(input(newPhone(), { lines: line(dishIds) }), deps());
        expect(ok).toMatchObject({ ok: true, totalVnd: 42000 });
      }

      const rejected: [string[], string][] = [
        [[m[0].id, m[1].id, m[2].id, r[0].id, r[1].id], "Suất 42.000\u00A0đ tối đa 4 món (tính các món thuộc nhóm)."],
        [[m[0].id, m[1].id, m[2].id, m[3].id], "Suất 42.000\u00A0đ tối đa 3 món mặn."],
        [[r[0].id, r[1].id, r[2].id], "Suất 42.000\u00A0đ tối đa 2 món rau."],
      ];
      for (const [dishIds, message] of rejected) {
        const phone = newPhone();
        const res = await placeOrder(input(phone, { lines: line(dishIds) }), deps());
        expect(res).toEqual({ ok: false, code: "PRICE_TIER_LIMIT", message, itemNames: [] });
        await nothingWritten(phone);
      }

      // Một dòng hợp lệ đi kèm một dòng vượt: cả lần đặt bị từ chối.
      const phone = newPhone();
      const mixed = await placeOrder(
        input(phone, {
          lines: [
            { setMealId: ids.set, quantity: 1 },
            ...line([m[0].id, m[1].id, m[2].id, m[3].id]),
          ],
        }),
        deps(),
      );
      expect(mixed).toMatchObject({ ok: false, code: "PRICE_TIER_LIMIT" });
      await nothingWritten(phone);

      // Mức chưa cấu hình giới hạn (35k) thì không giới hạn.
      const free = await placeOrder(
        input(newPhone(), {
          lines: [{ dishIds: [...m, ...r].map((d) => d.id), priceTierId: ids.tier35, quantity: 1 }],
        }),
        deps(),
      );
      expect(free).toMatchObject({ ok: true, totalVnd: 35000 });
    } finally {
      await prisma.shopTierLimit.deleteMany({ where: { shopId: ids.shop } });
      await prisma.dish.deleteMany({ where: { id: { in: [...m, ...r].map((d) => d.id) } } });
      await prisma.shopDishGroup.deleteMany({ where: { shopId: ids.shop } });
      await prisma.shopPriceTier.deleteMany({ where: { id: t40.id } });
    }
  });

  it("quán COMBO: 1 suất 40.000 + 2 trà đá 5.000 = 50.000 đ; giá món lẻ chụp vào dòng", async () => {
    const phone = newPhone();
    const r = await placeOrder(
      input(phone, {
        lines: [
          { setMealId: ids.set40, quantity: 1 },
          // Giá client gửi kèm bị bỏ qua.
          { dishId: ids.tea, quantity: 2, unitPriceVnd: 1 } as unknown as PlaceOrderInput["lines"][number],
        ],
      }),
      deps(),
    );
    expect(r).toMatchObject({ ok: true, merged: false, totalVnd: 50000 });

    await prisma.dish.update({ where: { id: ids.tea }, data: { unitPriceVnd: 9000 } });
    try {
      const order = await prisma.order.findFirstOrThrow({
        where: { shopId: ids.shop, phoneNormalized: phone },
        include: { items: { orderBy: { itemName: "asc" } } },
      });
      expect(order.totalVnd).toBe(50000);
      expect(order.items.map((i) => [i.itemName, i.kind, i.dishId, i.unitPriceVnd, i.quantity])).toEqual([
        ["Suất 40", null, null, 40000, 1],
        ["Trà đá", "RETAIL", ids.tea, 5000, 2],
      ]);
    } finally {
      await prisma.dish.update({ where: { id: ids.tea }, data: { unitPriceVnd: 5000 } });
    }
  });

  it("quán COMBO: món lẻ chưa có đơn giá bị từ chối, không ghi gì", async () => {
    const phone = newPhone();
    const r = await placeOrder(input(phone, { lines: [{ dishId: ids.rice, quantity: 1 }] }), deps());
    expect(r).toMatchObject({ ok: false, code: "DISH_NOT_PRICED", itemNames: ["Cơm"] });
    await nothingWritten(phone);
  });

  it("món lẻ bị ẩn hoặc đã hết bị từ chối, không ghi gì", async () => {
    for (const data of [{ isHidden: true }, { isAvailable: false }]) {
      const phone = newPhone();
      await prisma.dish.update({ where: { id: ids.tea }, data });
      try {
        const r = await placeOrder(input(phone, { lines: [{ dishId: ids.tea, quantity: 1 }] }), deps());
        expect(r).toMatchObject({ ok: false, code: "ITEM_UNAVAILABLE", itemNames: ["Trà đá"] });
      } finally {
        await prisma.dish.update({ where: { id: ids.tea }, data: { isHidden: false, isAvailable: true } });
      }
      await nothingWritten(phone);
    }
  });

  it("món có đơn giá bị từ chối trong suất tự chọn", async () => {
    const phone = newPhone();
    const r = await placeOrder(
      input(phone, { lines: [{ dishIds: [ids.rice, ids.tea], priceTierId: ids.tier35, quantity: 1 }] }),
      deps(),
    );
    expect(r).toMatchObject({ ok: false, code: "PRICED_DISH_IN_CUSTOM", itemNames: ["Trà đá"] });
    await nothingWritten(phone);
  });

  it("quán ITEM: nhận món lẻ có đơn giá; từ chối suất mẫu, suất tự chọn và món chưa giá", async () => {
    const ok = newPhone();
    const placed = await placeOrder(
      input(ok, { shopId: ids.shop2, lines: [{ dishId: ids.pho, quantity: 2 }] }),
      deps(),
    );
    expect(placed).toMatchObject({ ok: true, totalVnd: 90000 });
    const item = await prisma.orderItem.findFirstOrThrow({ where: { order: { phoneNormalized: ok } } });
    expect(item).toMatchObject({ kind: "RETAIL", dishId: ids.pho, unitPriceVnd: 45000, itemName: "Phở bò" });

    const rejected: [PlaceOrderInput["lines"], string][] = [
      [[{ setMealId: ids.set2, quantity: 1 }], "RETAIL_ONLY"],
      [[{ dishIds: [ids.quay], priceTierId: ids.tierOther, quantity: 1 }], "RETAIL_ONLY"],
      [[{ dishId: ids.pho, quantity: 1 }, { setMealId: ids.set2, quantity: 1 }], "RETAIL_ONLY"],
      [[{ dishId: ids.quay, quantity: 1 }], "DISH_NOT_PRICED"],
    ];
    for (const [lines, code] of rejected) {
      const phone = newPhone();
      const r = await placeOrder(input(phone, { shopId: ids.shop2, lines }), deps());
      expect(r).toMatchObject({ ok: false, code });
      await nothingWritten(phone);
    }
  });

  it("đặt song song suất + món lẻ cùng số: một đơn, tổng đúng", async () => {
    const phone = newPhone();
    const n = 5;
    const results = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        placeOrder(
          input(phone, {
            customerName: `Người ${i}`,
            lines: [
              { setMealId: ids.set40, quantity: 1 },
              { dishId: ids.tea, quantity: 2 },
            ],
          }),
          deps(),
        ),
      ),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    const orders = await prisma.order.findMany({
      where: { shopId: ids.shop, phoneNormalized: phone },
      include: { items: true },
    });
    expect(orders).toHaveLength(1);
    expect(orders[0].totalVnd).toBe(n * 50000);
    expect(orders[0].items.filter((i) => i.kind === "RETAIL")).toHaveLength(n);
  });

  /** prisma với móc chạy ngay sau một lệnh trong transaction đặt đơn (để xen lệnh khác vào giữa). */
  function hookedDb(hooks: {
    afterFindFirst?: () => Promise<void>;
    beforeCreateItems?: () => Promise<void>;
  }): PlaceOrderDb {
    return {
      $transaction: (fn, options) =>
        prisma.$transaction(async (tx) => {
          const order = {
            findFirst: (async (args: Parameters<typeof tx.order.findFirst>[0]) => {
              const r = await tx.order.findFirst(args);
              await hooks.afterFindFirst?.();
              return r;
            }) as typeof tx.order.findFirst,
            count: tx.order.count.bind(tx.order),
            create: tx.order.create.bind(tx.order),
            updateMany: tx.order.updateMany.bind(tx.order),
            findUniqueOrThrow: tx.order.findUniqueOrThrow.bind(tx.order),
          } as PlaceOrderTx["order"];
          const orderItem = {
            aggregate: tx.orderItem.aggregate.bind(tx.orderItem),
            createMany: (async (args: Parameters<typeof tx.orderItem.createMany>[0]) => {
              await hooks.beforeCreateItems?.();
              return tx.orderItem.createMany(args);
            }) as typeof tx.orderItem.createMany,
          } as PlaceOrderTx["orderItem"];
          const wrapped = new Proxy(tx, {
            get: (target, prop, receiver) =>
              prop === "order" ? order : prop === "orderItem" ? orderItem : Reflect.get(target, prop, receiver),
          }) as unknown as PlaceOrderTx;
          return fn(wrapped);
        }, options),
    };
  }

  async function cookingOrder(phone: string): Promise<string> {
    const first = await placeOrder(input(phone, { customerName: "Đầu" }), deps());
    if (!first.ok) throw new Error(first.code);
    await prisma.order.update({ where: { id: first.orderId }, data: { status: "COOKING" } });
    return first.orderId;
  }

  const makeReady = (orderId: string) =>
    advanceOrderStatus(prisma as never, { shopId: ids.shop, orderId, seenStatus: "COOKING" });

  it("quán bấm Làm xong sau khi đơn được đọc để gộp: món đặt thêm thành đơn mới", async () => {
    const phone = newPhone();
    const orderId = await cookingOrder(phone);
    const r = await placeOrder(input(phone, { customerName: "Thêm" }), {
      ...deps(),
      db: hookedDb({
        afterFindFirst: async () => {
          expect(await makeReady(orderId)).toMatchObject({ ok: true, status: "READY" });
        },
      }),
    });
    expect(r).toMatchObject({ ok: true, merged: false, totalVnd: 35000 });
    expect(r.ok && r.orderId).not.toBe(orderId);
    const ready = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    expect(ready).toMatchObject({ status: "READY", totalVnd: 35000 });
    expect(ready.items.map((i) => i.ordererName)).toEqual(["Đầu"]);
    const fresh = await prisma.order.findUniqueOrThrow({
      where: { id: r.ok ? r.orderId : "" },
      include: { items: true },
    });
    expect(fresh.status).toBe("NEW");
    expect(fresh.items.map((i) => i.ordererName)).toEqual(["Thêm"]);
  });

  it("quán bấm Làm xong khi đang gộp: chờ gộp xong rồi mới chuyển READY", async () => {
    const phone = newPhone();
    const orderId = await cookingOrder(phone);
    let advance: ReturnType<typeof makeReady> | undefined;
    let advanceDone = false;
    const r = await placeOrder(input(phone, { customerName: "Thêm" }), {
      ...deps(),
      db: hookedDb({
        beforeCreateItems: async () => {
          advance = makeReady(orderId);
          void advance.then(() => (advanceDone = true));
          await new Promise((resolve) => setTimeout(resolve, 300));
          // Dòng đơn đang bị khóa bởi lần gộp: lệnh đổi trạng thái phải chờ.
          expect(advanceDone).toBe(false);
        },
      }),
    });
    expect(r).toMatchObject({ ok: true, merged: true, orderId, totalVnd: 70000 });
    expect(await advance).toMatchObject({ ok: true, status: "READY" });
    const ready = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    expect(ready).toMatchObject({ status: "READY", totalVnd: 70000 });
    expect(ready.items.map((i) => i.ordererName).sort()).toEqual(["Thêm", "Đầu"].sort());
  });

  it("gộp và Làm xong chạy song song: món đặt thêm hoặc gộp trước khi chuyển, hoặc thành đơn mới", async () => {
    for (let round = 0; round < 10; round++) {
      const phone = newPhone();
      const orderId = await cookingOrder(phone);
      const [placed, advanced] = await Promise.all([
        placeOrder(input(phone, { customerName: "Thêm" }), deps()),
        makeReady(orderId),
      ]);
      expect(advanced).toMatchObject({ ok: true, status: "READY" });
      expect(placed.ok).toBe(true);
      if (!placed.ok) continue;
      const orders = await prisma.order.findMany({
        where: { shopId: ids.shop, phoneNormalized: phone },
        include: { items: true },
      });
      const original = orders.find((o) => o.id === orderId)!;
      expect(original.status).toBe("READY");
      // Tổng tiền khớp các món trong đơn: không có món nào được cộng sau khi chuyển.
      expect(original.totalVnd).toBe(original.items.reduce((s, i) => s + i.unitPriceVnd * i.quantity, 0));
      if (placed.merged) {
        expect(placed.orderId).toBe(orderId);
        expect(orders).toHaveLength(1);
        expect(original.items).toHaveLength(2);
      } else {
        expect(orders).toHaveLength(2);
        expect(original.items.map((i) => i.ordererName)).toEqual(["Đầu"]);
        const fresh = orders.find((o) => o.id === placed.orderId)!;
        expect(fresh.status).toBe("NEW");
        expect(fresh.items.map((i) => i.ordererName)).toEqual(["Thêm"]);
      }
    }
  });

  it.each(["NEW", "COOKING"] as const)(
    "quán từ chối đơn %s: không tính vào đã bán 7 ngày, lần đặt sau cùng số tạo đơn mới",
    async (status) => {
      const sold = async () => (await countSoldLast7Days([ids.shop], { db: prisma })).get(ids.shop) ?? 0;
      const phone = newPhone();
      const first = await placeOrder(
        input(phone, { customerName: "Đầu", lines: [{ setMealId: ids.set, quantity: 3 }] }),
        deps(),
      );
      if (!first.ok) throw new Error(first.code);
      if (status === "COOKING") {
        await prisma.order.update({ where: { id: first.orderId }, data: { status: "COOKING" } });
      }
      const before = await sold();

      const rejected = await rejectOrder(prisma as never, {
        shopId: ids.shop,
        orderId: first.orderId,
        reason: "Hết món",
      });
      expect(rejected).toMatchObject({ ok: true, from: status, status: "CANCELLED" });
      expect(await sold()).toBe(before - 3);

      const again = await placeOrder(input(phone, { customerName: "Sau" }), deps());
      expect(again).toMatchObject({ ok: true, merged: false, totalVnd: 35000 });
      expect(again.ok && again.orderId).not.toBe(first.orderId);
      const old = await prisma.order.findUniqueOrThrow({
        where: { id: first.orderId },
        include: { items: true },
      });
      expect(old).toMatchObject({ status: "CANCELLED", cancelledBy: "SHOP", totalVnd: 105000 });
      expect(old.items.map((i) => i.ordererName)).toEqual(["Đầu"]);
      expect(await sold()).toBe(before - 3 + 1);
    },
  );

  const openOrders = (phone: string) =>
    prisma.order.findMany({
      where: { shopId: ids.shop, phoneNormalized: phone, status: { in: ["NEW", "COOKING"] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { items: { orderBy: { id: "asc" } } },
    });
  const portions = (o: { items: { quantity: number }[] }) => o.items.reduce((s, i) => s + i.quantity, 0);

  it("đặt nhóm: đơn 48 suất + 3 suất thành đơn mới; đơn cũ không đổi; lần sau gộp vào đơn mới", async () => {
    const phone = newPhone();
    const first = await placeOrder(input(phone, { lines: [{ setMealId: ids.set, quantity: 48 }] }), deps());
    expect(first).toMatchObject({ ok: true, merged: false, splitFromFull: false, totalVnd: 48 * 35000 });
    if (!first.ok) throw new Error(first.code);
    const oldBefore = await prisma.order.findUniqueOrThrow({
      where: { id: first.orderId },
      include: { items: true },
    });

    const split = await placeOrder(
      input(phone, {
        customerName: "Người 25",
        deliveryPointId: ids.dp2,
        lines: [{ setMealId: ids.set, quantity: 3 }],
      }),
      deps(),
    );
    expect(split).toMatchObject({ ok: true, merged: false, splitFromFull: true, totalVnd: 3 * 35000 });
    if (!split.ok) throw new Error(split.code);
    expect(split.orderId).not.toBe(first.orderId);
    expect(split.code).not.toBe(first.code);

    const oldAfter = await prisma.order.findUniqueOrThrow({
      where: { id: first.orderId },
      include: { items: true },
    });
    expect(oldAfter).toEqual(oldBefore);
    expect(portions(oldAfter)).toBe(48);
    expect(oldAfter.totalVnd).toBe(48 * 35000);

    const fresh = await prisma.order.findUniqueOrThrow({ where: { id: split.orderId }, include: { items: true } });
    expect(fresh).toMatchObject({
      status: "NEW",
      phoneNormalized: phone,
      deliveryPointId: ids.dp2,
      deliveryChanged: false,
      totalVnd: 3 * 35000,
    });
    expect(portions(fresh)).toBe(3);
    const note = await prisma.notification.findFirstOrThrow({ where: { orderId: split.orderId } });
    expect(note.type).toBe("ORDER_NEW");

    const next = await placeOrder(input(phone, { lines: [{ setMealId: ids.set, quantity: 2 }] }), deps());
    expect(next).toMatchObject({
      ok: true,
      merged: true,
      splitFromFull: false,
      orderId: split.orderId,
      totalVnd: 5 * 35000,
    });
    const open = await openOrders(phone);
    expect(open.map(portions)).toEqual([48, 5]);
    expect(
      await prisma.order.findUniqueOrThrow({ where: { id: first.orderId }, include: { items: true } }),
    ).toEqual(oldBefore);
  });

  it("đặt nhóm: 30 người cùng số, mỗi người 2 suất, lần lượt và song song: đều đặt được, không đơn nào vượt 50", async () => {
    const phone = newPhone();
    const one = (i: number) =>
      placeOrder(
        input(phone, { customerName: `Người ${i}`, lines: [{ setMealId: ids.set, quantity: 2 }] }),
        { ...deps(), takeIpSlot: () => true },
      );
    const results = [];
    for (let i = 0; i < 15; i++) results.push(await one(i));
    for (let i = 15; i < 30; i += 5) {
      results.push(...(await Promise.all([0, 1, 2, 3, 4].map((k) => one(i + k)))));
    }
    expect(results.map((r) => r.ok)).toEqual(Array(30).fill(true));
    expect(results.filter((r) => r.ok && r.splitFromFull)).toHaveLength(1);

    const open = await openOrders(phone);
    expect(open.map(portions)).toEqual([50, 10]);
    expect(open.reduce((s, o) => s + portions(o), 0)).toBe(60);
    for (const o of open) {
      expect(portions(o)).toBeLessThanOrEqual(50);
      expect(o.totalVnd).toBe(portions(o) * 35000);
    }
    expect(open.flatMap((o) => o.items)).toHaveLength(30);
  });

  it("đặt nhóm: gửi lại cùng clientRequestId của lần bị tách trả đúng đơn mới, không tạo thêm", async () => {
    const phone = newPhone();
    await placeOrder(input(phone, { lines: [{ setMealId: ids.set, quantity: 49 }] }), deps());
    const key = crypto.randomUUID();
    const split = await placeOrder(
      input(phone, { clientRequestId: key, lines: [{ setMealId: ids.set, quantity: 2 }] }),
      deps(),
    );
    expect(split).toMatchObject({ ok: true, merged: false, splitFromFull: true, replayed: false });
    const before = await orderSnapshot(phone);
    expect(before.orders).toHaveLength(2);

    const again = await placeOrder(
      input(phone, { clientRequestId: key, lines: [{ setMealId: ids.set, quantity: 2 }] }),
      deps(),
    );
    expect(again).toEqual({ ...split, replayed: true });
    const parallel = await Promise.all(
      [0, 1, 2].map(() =>
        placeOrder(input(phone, { clientRequestId: key, lines: [{ setMealId: ids.set, quantity: 2 }] }), deps()),
      ),
    );
    for (const r of parallel) expect(r).toEqual({ ...split, replayed: true });
    expect(await orderSnapshot(phone)).toEqual(before);

    // Gộp tiếp vào đơn mới với khóa khác: khóa của đơn chuyển sang lần gộp, không còn cờ tách.
    const key2 = crypto.randomUUID();
    const merged = await placeOrder(input(phone, { clientRequestId: key2 }), deps());
    expect(merged).toMatchObject({ ok: true, merged: true, splitFromFull: false });
    expect(await placeOrder(input(phone, { clientRequestId: key2 }), deps())).toMatchObject({
      ok: true,
      merged: true,
      splitFromFull: false,
      replayed: true,
    });
  });

  const orderSnapshot = async (phone: string) => ({
    orders: await prisma.order.findMany({
      where: { shopId: ids.shop, phoneNormalized: phone },
      orderBy: { createdAt: "asc" },
      include: { items: { orderBy: { id: "asc" } } },
    }),
    known: await prisma.knownPhone.findUnique({ where: { phoneNormalized: phone } }),
    notifications: await prisma.notification.count({ where: { order: { phoneNormalized: phone } } }),
  });

  it("gửi lại cùng clientRequestId (đơn mới): không tạo đơn thêm, trả kết quả lần trước", async () => {
    const phone = newPhone();
    const key = crypto.randomUUID();
    const first = await placeOrder(input(phone, { clientRequestId: key }), deps());
    expect(first).toMatchObject({ ok: true, merged: false, totalVnd: 35000, replayed: false });
    const before = await orderSnapshot(phone);
    expect(before.orders).toHaveLength(1);
    expect(before.orders[0].clientRequestId).toBe(key);

    const again = await placeOrder(input(phone, { clientRequestId: key }), deps());
    expect(again).toEqual({ ...first, replayed: true });
    expect(await orderSnapshot(phone)).toEqual(before);
  });

  it("gửi lại cùng clientRequestId (lần gộp): không gộp thêm, trả kết quả lần trước", async () => {
    const phone = newPhone();
    await placeOrder(input(phone, { clientRequestId: crypto.randomUUID() }), deps());
    const key = crypto.randomUUID();
    const merged = await placeOrder(
      input(phone, { clientRequestId: key, deliveryPointId: ids.dp2, customerName: "Thêm" }),
      deps(),
    );
    expect(merged).toMatchObject({ ok: true, merged: true, totalVnd: 70000, deliveryChanged: true });
    const before = await orderSnapshot(phone);

    const again = await placeOrder(
      input(phone, { clientRequestId: key, deliveryPointId: ids.dp2, customerName: "Thêm" }),
      deps(),
    );
    expect(again).toEqual({ ...merged, replayed: true });
    expect(await orderSnapshot(phone)).toEqual(before);
    expect(before.orders).toHaveLength(1);
    expect(before.orders[0].items).toHaveLength(2);
  });

  it("gửi song song cùng clientRequestId: chỉ một lần đặt được ghi", async () => {
    const phone = newPhone();
    const key = crypto.randomUUID();
    const results = await Promise.all(
      Array.from({ length: 4 }, () => placeOrder(input(phone, { clientRequestId: key }), deps())),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.ok && !r.replayed)).toHaveLength(1);
    expect(new Set(results.map((r) => (r.ok ? r.orderId : "")))).toHaveProperty("size", 1);
    const snap = await orderSnapshot(phone);
    expect(snap.orders).toHaveLength(1);
    expect(snap.orders[0].items).toHaveLength(1);
    expect(snap.orders[0].totalVnd).toBe(35000);
    expect(snap.known?.orderCount).toBe(1);
    expect(snap.notifications).toBe(1);
  });

  it("thử lại cùng clientRequestId khi bữa đã đóng vẫn trả đơn đã nhận", async () => {
    const phone = newPhone();
    const key = crypto.randomUUID();
    const first = await placeOrder(input(phone, { clientRequestId: key }), deps());
    expect(first.ok).toBe(true);
    const later = new Date(now.getTime() + 2 * 3_600_000);
    const again = await placeOrder(input(phone, { clientRequestId: key }), { now: () => later });
    expect(again).toEqual({ ...first, replayed: true });
    const fresh = await placeOrder(input(phone, { clientRequestId: crypto.randomUUID() }), {
      now: () => later,
    });
    expect(fresh).toMatchObject({ ok: false, code: "NOT_OPEN" });
  });

  it("khóa khác thì đặt như bình thường (gộp); khóa không hợp lệ bị từ chối", async () => {
    const phone = newPhone();
    const a = await placeOrder(input(phone, { clientRequestId: crypto.randomUUID() }), deps());
    const b = await placeOrder(input(phone, { clientRequestId: crypto.randomUUID() }), deps());
    expect(a).toMatchObject({ ok: true, merged: false, totalVnd: 35000 });
    expect(b).toMatchObject({ ok: true, merged: true, totalVnd: 70000, replayed: false });
    // Không gửi khóa: vẫn đặt như trước.
    const c = await placeOrder(input(phone), deps());
    expect(c).toMatchObject({ ok: true, merged: true, totalVnd: 105000 });
    const snap = await orderSnapshot(phone);
    expect(snap.orders).toHaveLength(1);
    expect(snap.orders[0].items).toHaveLength(3);

    const before = await orderSnapshot(phone);
    for (const bad of ["", "x".repeat(65), "có dấu", 42 as unknown as string]) {
      expect(await placeOrder(input(phone, { clientRequestId: bad }), deps())).toMatchObject({
        ok: false,
        code: "INVALID_INPUT",
      });
    }
    expect(await orderSnapshot(phone)).toEqual(before);
  });

  it("cùng khóa nhưng số khác: là lần đặt khác", async () => {
    const key = crypto.randomUUID();
    const p1 = newPhone();
    const p2 = newPhone();
    const a = await placeOrder(input(p1, { clientRequestId: key }), deps());
    const b = await placeOrder(input(p2, { clientRequestId: key }), deps());
    expect(a.ok && b.ok && a.orderId !== b.orderId).toBe(true);
    expect(b).toMatchObject({ replayed: false });
  });
});
