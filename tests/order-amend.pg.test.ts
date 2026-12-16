import { execFileSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRequestRateLimiter } from "@/lib/auth/ratelimit";
import { prisma } from "@/lib/db";
import { findOrCreatePriceTier } from "@/lib/shared-price-tier";
import { getMealWindows } from "@/lib/admin/meal-windows";
import { amendOrder, cancelOrder, type AmendDeps } from "@/lib/order/amend";
import { ORDER_MAX_PORTIONS, placeOrder } from "@/lib/order/place";
import { advanceOrderStatus } from "@/lib/order/status";
import { vnServiceDate } from "@/lib/quan/shop-meal";

const sharedTierId = async (priceVnd: number) => (await findOrCreatePriceTier(prisma, priceVnd)).id;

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
    shop2: `a-shop2-${tag}`,
    retail: `a-retail-${tag}`,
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

    await prisma.shop.create({ data: { id: ids.shop, slug: ids.shop, name: `Quán ${tag}`, saleMode: "COMBO" } });
    await prisma.deliveryPoint.createMany({
      data: [
        { id: ids.dp1, name: `Điểm 1 ${tag}` },
        { id: ids.dp2, name: `Điểm 2 ${tag}` },
      ],
    });
    await prisma.dish.create({
      data: { id: ids.rice, shopId: ids.shop, name: "Cơm", priceVnd: 10000 },
    });
    await prisma.dish.create({
      data: { id: ids.retail, shopId: ids.shop, name: "Cá kho", priceVnd: 0, unitPriceVnd: 30000 },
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
    await prisma.shop.deleteMany({ where: { id: { in: [ids.shop, ids.shop2] } } });
    await prisma.deliveryPoint.deleteMany({ where: { id: { in: [ids.dp1, ids.dp2] } } });
    await prisma.$disconnect();
  });

  it("sửa số lượng + điểm giao: tổng đúng, giá suất cũ giữ nguyên dù quán đổi giá", async () => {
    const phone = newPhone();
    const placed = await place(phone, "Khách", 3);
    await prisma.setMeal.update({ where: { id: ids.set }, data: { priceVnd: 99000 } });
    try {
      const [item] = await prisma.orderItem.findMany({ where: { orderId: placed.orderId } });
      const r = await amendOrder(
        {
          code: placed.code,
          phone,
          items: [{ itemId: item.id, quantity: 2 }],
          deliveryPointId: ids.dp2,
        },
        deps,
      );
      expect(r).toMatchObject({ ok: true, totalVnd: 60000, deliveryChanged: true });
      const row = await prisma.order.findUniqueOrThrow({
        where: { id: placed.orderId },
        include: { items: true },
      });
      expect(row.totalVnd).toBe(60000);
      expect(row.deliveryPointId).toBe(ids.dp2);
      expect(row.editedAt).not.toBeNull();
      expect(row.lastChangeSummary).toContain("3 → 2 suất");
      expect(row.items.map((i) => [i.unitPriceVnd, i.quantity])).toEqual([[30000, 2]]);
    } finally {
      await prisma.setMeal.update({ where: { id: ids.set }, data: { priceVnd: 30000 } });
    }
  });

  it("suất mẫu đã đổi giá hoặc đổi tên: tăng bị từ chối SET_MEAL_CHANGED; giảm, ghi chú, xóa vẫn được", async () => {
    for (const change of ["price", "name"] as const) {
      const phone = newPhone();
      const placed = await place(phone, "Khách", 2);
      const [item] = await prisma.orderItem.findMany({ where: { orderId: placed.orderId } });
      await prisma.setMeal.update({
        where: { id: ids.set },
        data: change === "price" ? { priceVnd: 99000 } : { name: "Suất cơm mới" },
      });
      try {
        const amend = (quantity: number, note?: string | null) =>
          amendOrder({ code: placed.code, phone, items: [{ itemId: item.id, quantity, note }] }, deps);
        expect(await amend(3)).toEqual({
          ok: false,
          code: "SET_MEAL_CHANGED",
          message: "Suất đã đổi, vui lòng đặt thêm đơn mới",
        });
        expect(await amend(2, "ít cơm")).toMatchObject({ ok: true });
        expect(await amend(1, "ít cơm")).toMatchObject({ ok: true, totalVnd: 30000 });
        expect(await amend(0)).toMatchObject({ ok: true });
      } finally {
        await prisma.setMeal.update({
          where: { id: ids.set },
          data: { priceVnd: 30000, name: "Suất cơm" },
        });
      }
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

  it("mức giá và ghi chú: đổi mức giá tính lại giá suất; mức giá quán khác/đã xóa bị từ chối; đơn cũ giữ giá đã chụp", async () => {
    const t30 = await prisma.shopPriceTier.create({
      data: { shopId: ids.shop, priceVnd: 30000, priceTierId: await sharedTierId(30000) },
    });
    const t45 = await prisma.shopPriceTier.create({
      data: { shopId: ids.shop, priceVnd: 45000, sortOrder: 1, priceTierId: await sharedTierId(45000) },
    });
    const removed = await prisma.shopPriceTier.create({
      data: {
        shopId: ids.shop,
        priceVnd: 25000,
        priceTierId: await sharedTierId(25000),
        deletedAt: new Date(),
      },
    });
    await prisma.shop.create({ data: { id: ids.shop2, slug: ids.shop2, name: `Quán 2 ${tag}`, saleMode: "COMBO" } });
    const foreign = await prisma.shopPriceTier.create({
      data: { shopId: ids.shop2, priceVnd: 20000, priceTierId: await sharedTierId(20000) },
    });
    try {
      // Đơn tạo trước khi có mức giá: suất tự chọn chụp giá món (12.000 đ).
      const phone = newPhone();
      const sm = await prisma.shopMeal.findFirstOrThrow({ where: { shopId: ids.shop } });
      const order = await prisma.order.create({
        data: {
          code: `L${tag.toUpperCase()}`,
          shopId: ids.shop,
          shopMealId: sm.id,
          deliveryPointId: ids.dp1,
          phoneNormalized: phone,
          totalVnd: 2 * 12000 + 30000,
          items: {
            create: [
              { dishId: ids.rice, ordererName: "An", itemName: "Cơm", unitPriceVnd: 12000, quantity: 2 },
              { setMealId: ids.set, ordererName: "An", itemName: "Suất cơm", unitPriceVnd: 30000, quantity: 1 },
            ],
          },
        },
        include: { items: { orderBy: { unitPriceVnd: "asc" } } },
      });
      const [custom, set] = order.items;

      // Sửa số lượng + ghi chú: giá đã chụp giữ nguyên dù quán đã có mức giá.
      const kept = await amendOrder(
        {
          code: order.code,
          phone,
          items: [
            { itemId: custom.id, quantity: 1, note: " ít cơm " },
            { itemId: set.id, quantity: 2 },
          ],
        },
        deps,
      );
      expect(kept).toMatchObject({ ok: true, totalVnd: 12000 + 2 * 30000 });
      let rows = await prisma.orderItem.findMany({
        where: { orderId: order.id },
        orderBy: { id: "asc" },
      });
      expect(rows.find((r) => r.id === custom.id)).toMatchObject({
        unitPriceVnd: 12000,
        quantity: 1,
        note: "ít cơm",
      });
      expect(rows.find((r) => r.id === set.id)).toMatchObject({ unitPriceVnd: 30000, quantity: 2 });

      for (const tierId of [foreign.id, removed.id, "khong-co"]) {
        const bad = await amendOrder(
          { code: order.code, phone, items: [{ itemId: custom.id, quantity: 1, priceTierId: tierId }] },
          deps,
        );
        expect(bad).toMatchObject({ ok: false, code: "PRICE_TIER_NOT_FOUND" });
      }
      const onSet = await amendOrder(
        { code: order.code, phone, items: [{ itemId: set.id, quantity: 2, priceTierId: t30.id }] },
        deps,
      );
      expect(onSet).toMatchObject({ ok: false, code: "NOT_CUSTOM_ITEM" });

      const moved = await amendOrder(
        { code: order.code, phone, items: [{ itemId: custom.id, quantity: 1, priceTierId: t45.id, note: null }] },
        deps,
      );
      expect(moved).toMatchObject({ ok: true, totalVnd: 45000 + 2 * 30000 });
      rows = await prisma.orderItem.findMany({ where: { orderId: order.id } });
      expect(rows.find((r) => r.id === custom.id)).toMatchObject({ unitPriceVnd: 45000, note: null });
      const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(row.totalVnd).toBe(105000);
      expect(row.totalVnd).toBe(rows.reduce((sum, i) => sum + i.unitPriceVnd * i.quantity, 0));
    } finally {
      await prisma.shopPriceTier.deleteMany({
        where: { id: { in: [t30.id, t45.id, removed.id, foreign.id] } },
      });
    }
  });

  it("mức giá đã xóa: tăng suất tự chọn bị từ chối, giảm vẫn được; tăng kèm mức giá mới thì được", async () => {
    const t35 = await prisma.shopPriceTier.create({
      data: { shopId: ids.shop, priceVnd: 35000, priceTierId: await sharedTierId(35000) },
    });
    const t40 = await prisma.shopPriceTier.create({
      data: { shopId: ids.shop, priceVnd: 40000, sortOrder: 1, priceTierId: await sharedTierId(40000) },
    });
    try {
      const phone = newPhone();
      const placed = await placeOrder(
        {
          shopId: ids.shop,
          customerName: "An",
          phone,
          deliveryPointId: ids.dp1,
          lines: [{ dishIds: [ids.rice], priceTierId: t35.id, quantity: 3 }],
        },
        { now: () => now },
      );
      if (!placed.ok) throw new Error(placed.code);
      const [line] = await prisma.orderItem.findMany({ where: { orderId: placed.orderId } });
      expect(line).toMatchObject({ unitPriceVnd: 35000, quantity: 3 });

      await prisma.shopPriceTier.update({ where: { id: t35.id }, data: { deletedAt: new Date() } });

      const up = await amendOrder(
        { code: placed.code, phone, items: [{ itemId: line.id, quantity: 5 }] },
        deps,
      );
      expect(up).toEqual({
        ok: false,
        code: "PRICE_TIER_NOT_FOUND",
        message: "Mức giá suất tự chọn không còn áp dụng. Vui lòng chọn lại mức giá.",
      });
      expect(await prisma.orderItem.findUniqueOrThrow({ where: { id: line.id } })).toMatchObject({
        quantity: 3,
        unitPriceVnd: 35000,
      });

      const down = await amendOrder(
        { code: placed.code, phone, items: [{ itemId: line.id, quantity: 2 }] },
        deps,
      );
      expect(down).toMatchObject({ ok: true, totalVnd: 70000 });

      const repriced = await amendOrder(
        { code: placed.code, phone, items: [{ itemId: line.id, quantity: 4, priceTierId: t40.id }] },
        deps,
      );
      expect(repriced).toMatchObject({ ok: true, totalVnd: 160000 });
      expect(await prisma.orderItem.findUniqueOrThrow({ where: { id: line.id } })).toMatchObject({
        quantity: 4,
        unitPriceVnd: 40000,
      });
      const row = await prisma.order.findUniqueOrThrow({ where: { id: placed.orderId } });
      expect(row.totalVnd).toBe(160000);
    } finally {
      await prisma.shopPriceTier.deleteMany({ where: { id: { in: [t35.id, t40.id] } } });
    }
  });

  it("suất tự chọn nhiều món: lưu id món, tăng được và giữ giá; món Báo hết thì từ chối đúng tên; dòng cũ không có id thì mã lỗi riêng", async () => {
    const t40 = await prisma.shopPriceTier.create({
      data: { shopId: ids.shop, priceVnd: 40000, priceTierId: await sharedTierId(40000) },
    });
    const meat = await prisma.dish.create({
      data: { shopId: ids.shop, name: `Thịt kho trứng ${tag}`, priceVnd: null },
    });
    const greens = await prisma.dish.create({
      data: { shopId: ids.shop, name: `Rau muống ${tag}`, priceVnd: null },
    });
    try {
      const phone = newPhone();
      const placed = await placeOrder(
        {
          shopId: ids.shop,
          customerName: "An",
          phone,
          deliveryPointId: ids.dp1,
          lines: [
            { dishIds: [ids.rice, meat.id, greens.id], priceTierId: t40.id, quantity: 1 },
            { setMealId: ids.set, quantity: 1 },
          ],
        },
        { now: () => now },
      );
      if (!placed.ok) throw new Error(placed.code);
      const lines = await prisma.orderItem.findMany({ where: { orderId: placed.orderId } });
      const custom = lines.find((l) => l.setMealId === null)!;
      const set = lines.find((l) => l.setMealId !== null)!;
      expect(custom).toMatchObject({
        dishId: null,
        customDishIds: [ids.rice, meat.id, greens.id],
        unitPriceVnd: 40000,
      });
      expect(custom.itemName.startsWith("Suất tự chọn: ")).toBe(true);
      expect(set.customDishIds).toEqual([]);

      // 1 → 2 suất: thành công, giá suất giữ nguyên.
      const up = await amendOrder(
        { code: placed.code, phone, items: [{ itemId: custom.id, quantity: 2 }] },
        deps,
      );
      expect(up).toMatchObject({ ok: true, totalVnd: 2 * 40000 + 30000 });
      expect(await prisma.orderItem.findUniqueOrThrow({ where: { id: custom.id } })).toMatchObject({
        quantity: 2,
        unitPriceVnd: 40000,
      });

      // Một món bị "Báo hết": tăng bị từ chối, báo đúng tên món; không ghi gì.
      await prisma.dish.update({ where: { id: meat.id }, data: { isAvailable: false } });
      const soldOut = await amendOrder(
        { code: placed.code, phone, items: [{ itemId: custom.id, quantity: 3 }] },
        deps,
      );
      expect(soldOut).toMatchObject({
        ok: false,
        code: "ITEM_UNAVAILABLE",
        itemNames: [meat.name],
      });
      expect(
        (await prisma.orderItem.findUniqueOrThrow({ where: { id: custom.id } })).quantity,
      ).toBe(2);
      await prisma.dish.update({ where: { id: meat.id }, data: { isAvailable: true } });

      // Dòng tự chọn cũ (trước khi lưu id món): không tăng được, mã lỗi riêng; giảm vẫn được.
      await prisma.orderItem.update({ where: { id: custom.id }, data: { customDishIds: [] } });
      const legacy = await amendOrder(
        { code: placed.code, phone, items: [{ itemId: custom.id, quantity: 3 }] },
        deps,
      );
      expect(legacy).toEqual({
        ok: false,
        code: "CUSTOM_NOT_INCREASABLE",
        message: "Suất này không tăng được, vui lòng đặt thêm đơn mới",
      });
      const down = await amendOrder(
        { code: placed.code, phone, items: [{ itemId: custom.id, quantity: 1, note: "ít cơm" }] },
        deps,
      );
      expect(down).toMatchObject({ ok: true, totalVnd: 40000 + 30000 });
      const row = await prisma.order.findUniqueOrThrow({
        where: { id: placed.orderId },
        include: { items: true },
      });
      expect(row.totalVnd).toBe(row.items.reduce((sum, i) => sum + i.unitPriceVnd * i.quantity, 0));
    } finally {
      await prisma.dish.deleteMany({ where: { id: { in: [meat.id, greens.id] } } });
      await prisma.shopPriceTier.deleteMany({ where: { id: t40.id } });
    }
  });

  it("giới hạn món theo mức giá: đổi sang mức vượt giới hạn bị từ chối PRICE_TIER_LIMIT; đổi giới hạn sau khi đặt không kiểm lại đơn cũ", async () => {
    const t38 = await prisma.shopPriceTier.create({
      data: { shopId: ids.shop, priceVnd: 38000, priceTierId: await sharedTierId(38000) },
    });
    const t48 = await prisma.shopPriceTier.create({
      data: { shopId: ids.shop, priceVnd: 48000, sortOrder: 1, priceTierId: await sharedTierId(48000) },
    });
    const man = await prisma.shopDishGroup.create({
      data: { shopId: ids.shop, name: "Mặn", nameKey: `man-${tag}` },
    });
    const dishes = await Promise.all(
      [1, 2, 3].map((n) =>
        prisma.dish.create({ data: { shopId: ids.shop, name: `Mặn ${n} ${tag}`, groupId: man.id } }),
      ),
    );
    const limit48 = await prisma.shopTierLimit.create({
      data: {
        shopId: ids.shop,
        priceTierId: t48.priceTierId,
        maxDishes: 4,
        groups: { create: [{ groupId: man.id, maxCount: 2 }] },
      },
    });
    try {
      const phone = newPhone();
      const placed = await placeOrder(
        {
          shopId: ids.shop,
          customerName: "An",
          phone,
          deliveryPointId: ids.dp1,
          lines: [{ dishIds: [ids.rice, ...dishes.map((d) => d.id)], priceTierId: t38.id, quantity: 1 }],
        },
        { now: () => now },
      );
      if (!placed.ok) throw new Error(placed.code);
      const [line] = await prisma.orderItem.findMany({ where: { orderId: placed.orderId } });

      // Mức 48k chỉ cho 2 món mặn: đổi mức bị từ chối, không ghi gì.
      const bad = await amendOrder(
        { code: placed.code, phone, items: [{ itemId: line.id, quantity: 1, priceTierId: t48.id }] },
        deps,
      );
      expect(bad).toEqual({
        ok: false,
        code: "PRICE_TIER_LIMIT",
        message: "Suất 48.000\u00A0đ tối đa 2 món mặn.",
      });
      expect(await prisma.orderItem.findUniqueOrThrow({ where: { id: line.id } })).toMatchObject({
        unitPriceVnd: 38000,
        quantity: 1,
      });

      // Quán đặt giới hạn cho mức 38k sau khi khách đã đặt: dòng cũ không bị kiểm lại.
      await prisma.shopTierLimit.create({
        data: {
          shopId: ids.shop,
          priceTierId: t38.priceTierId,
          maxDishes: 1,
          groups: { create: [{ groupId: man.id, maxCount: 1 }] },
        },
      });
      const kept = await amendOrder(
        { code: placed.code, phone, items: [{ itemId: line.id, quantity: 2, note: "ít cơm" }] },
        deps,
      );
      expect(kept).toMatchObject({ ok: true, totalVnd: 2 * 38000 });

      // Nới giới hạn mức 48k: đổi mức được.
      await prisma.shopTierGroupLimit.update({
        where: { limitId_groupId: { limitId: limit48.id, groupId: man.id } },
        data: { maxCount: 3 },
      });
      const moved = await amendOrder(
        { code: placed.code, phone, items: [{ itemId: line.id, quantity: 2, priceTierId: t48.id }] },
        deps,
      );
      expect(moved).toMatchObject({ ok: true, totalVnd: 2 * 48000 });
    } finally {
      await prisma.shopTierLimit.deleteMany({
        where: { shopId: ids.shop, priceTierId: { in: [t38.priceTierId, t48.priceTierId] } },
      });
      await prisma.dish.deleteMany({ where: { id: { in: dishes.map((d) => d.id) } } });
      await prisma.shopDishGroup.deleteMany({ where: { id: man.id } });
      await prisma.shopPriceTier.deleteMany({ where: { id: { in: [t38.id, t48.id] } } });
    }
  });

  it(`tăng làm đơn quá ${ORDER_MAX_PORTIONS} suất thì từ chối`, async () => {
    const phone = newPhone();
    const placed = await place(phone, "An", 2);
    const [item] = await prisma.orderItem.findMany({ where: { orderId: placed.orderId } });
    const r = await amendOrder(
      { code: placed.code, phone, items: [{ itemId: item.id, quantity: ORDER_MAX_PORTIONS - 1 }] },
      deps,
    );
    expect(r).toMatchObject({ ok: true });
    // Gộp thêm 1 suất: đơn đúng 50 suất.
    await place(phone, "Bình", 1);
    const again = await amendOrder(
      { code: placed.code, phone, items: [{ itemId: item.id, quantity: ORDER_MAX_PORTIONS - 1 }] },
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

  it("món lẻ: tăng được khi đúng giá; quán đổi giá thì tăng bị từ chối, giảm/xóa/ghi chú vẫn được, giữ giá đã chụp", async () => {
    const phone = newPhone();
    const placed = await placeOrder(
      {
        shopId: ids.shop,
        customerName: "An",
        phone,
        deliveryPointId: ids.dp1,
        lines: [
          { dishId: ids.retail, quantity: 2 },
          { setMealId: ids.set, quantity: 1 },
        ],
      },
      { now: () => now },
    );
    if (!placed.ok) throw new Error(placed.code);
    const items = async () =>
      prisma.orderItem.findMany({
        where: { orderId: placed.orderId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
    const retailItem = (await items()).find((i) => i.kind === "RETAIL")!;
    expect(retailItem).toMatchObject({ dishId: ids.retail, unitPriceVnd: 30000, quantity: 2 });
    const amend = (change: { quantity: number; note?: string | null }) =>
      amendOrder({ code: placed.code, phone, items: [{ itemId: retailItem.id, ...change }] }, deps);

    expect(await amend({ quantity: 3 })).toMatchObject({ ok: true, totalVnd: 3 * 30000 + 30000 });

    await prisma.dish.update({ where: { id: ids.retail }, data: { unitPriceVnd: 35000 } });
    try {
      expect(await amend({ quantity: 4 })).toEqual({
        ok: false,
        code: "RETAIL_PRICE_CHANGED",
        message: "Giá món đã đổi, vui lòng đặt thêm đơn mới",
      });
      let row = await prisma.order.findUniqueOrThrow({ where: { id: placed.orderId } });
      expect(row.totalVnd).toBe(120000);

      expect(await amend({ quantity: 2, note: "ít cay" })).toMatchObject({
        ok: true,
        totalVnd: 2 * 30000 + 30000,
      });
      expect((await items()).find((i) => i.id === retailItem.id)).toMatchObject({
        quantity: 2,
        note: "ít cay",
        unitPriceVnd: 30000,
      });
      expect(await amend({ quantity: 2, note: null })).toMatchObject({ ok: true });
      expect(await amend({ quantity: 0 })).toMatchObject({ ok: true, totalVnd: 30000 });
      expect((await items()).map((i) => i.kind)).toEqual([null]);
      row = await prisma.order.findUniqueOrThrow({ where: { id: placed.orderId } });
      expect(row.totalVnd).toBe(30000);
    } finally {
      await prisma.dish.update({ where: { id: ids.retail }, data: { unitPriceVnd: 30000 } });
    }
  });

  it("quán chuyển sang bán món lẻ: dòng suất cũ không tăng được, giảm/ghi chú vẫn được; món lẻ vẫn tăng", async () => {
    const phone = newPhone();
    const placed = await placeOrder(
      {
        shopId: ids.shop,
        customerName: "An",
        phone,
        deliveryPointId: ids.dp1,
        lines: [
          { setMealId: ids.set, quantity: 2 },
          { dishId: ids.retail, quantity: 1 },
        ],
      },
      { now: () => now },
    );
    if (!placed.ok) throw new Error(placed.code);
    const rows = await prisma.orderItem.findMany({ where: { orderId: placed.orderId } });
    const setItem = rows.find((i) => i.kind === null)!;
    const retailItem = rows.find((i) => i.kind === "RETAIL")!;
    await prisma.shop.update({ where: { id: ids.shop }, data: { saleMode: "ITEM" } });
    try {
      const amend = (itemId: string, change: { quantity: number; note?: string | null }) =>
        amendOrder({ code: placed.code, phone, items: [{ itemId, ...change }] }, deps);
      expect(await amend(setItem.id, { quantity: 3 })).toMatchObject({
        ok: false,
        code: "SALE_MODE_RETIRED",
      });
      expect(await amend(setItem.id, { quantity: 1, note: "không hành" })).toMatchObject({
        ok: true,
        totalVnd: 30000 + 30000,
      });
      expect(await amend(retailItem.id, { quantity: 2 })).toMatchObject({
        ok: true,
        totalVnd: 30000 + 2 * 30000,
      });
      const after = await prisma.orderItem.findUniqueOrThrow({ where: { id: setItem.id } });
      expect(after).toMatchObject({ quantity: 1, note: "không hành", unitPriceVnd: 30000 });
    } finally {
      await prisma.shop.update({ where: { id: ids.shop }, data: { saleMode: "COMBO" } });
    }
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
