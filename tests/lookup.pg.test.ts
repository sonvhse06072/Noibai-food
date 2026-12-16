import { execFileSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRequestRateLimiter } from "@/lib/auth/ratelimit";
import { prisma } from "@/lib/db";
import { lookupOrdersByPhone } from "@/lib/khach/lookup";
import { vnServiceDate } from "@/lib/quan/shop-meal";

const hasDb = Boolean(process.env.DATABASE_URL);
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

describe.skipIf(!hasDb)("lookupOrdersByPhone trên Postgres thật", () => {
  const tag = randomBytes(4).toString("hex");
  const phoneA = `08${String(randomInt(0, 100_000_000)).padStart(8, "0")}`;
  const phoneB = phoneA.slice(0, 9) + ((Number(phoneA[9]) + 1) % 10);
  const now = new Date("2099-07-20T05:00:00.000Z"); // 12:00 giờ VN ngày 2099-07-20
  const todayDate = vnServiceDate(now);
  const yesterdayDate = new Date(todayDate.getTime() - 24 * 60 * 60 * 1000);
  const ids = {
    shop: `lk-shop-${tag}`,
    dp: `lk-dp-${tag}`,
    smToday: `lk-smt-${tag}`,
    smYesterday: `lk-smy-${tag}`,
  };
  const phoneC = phoneA.slice(0, 9) + ((Number(phoneA[9]) + 2) % 10);
  const codeRejected = `R${tag}`.toUpperCase().slice(0, 8).padEnd(8, "C");
  const codeToday = `T${tag}`.toUpperCase().slice(0, 8).padEnd(8, "A");
  const codeYesterday = `Y${tag}`.toUpperCase().slice(0, 8).padEnd(8, "B");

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
      data: { id: ids.shop, slug: `lk-${tag}`, name: `Quán tra cứu ${tag}` },
    });
    await prisma.deliveryPoint.create({
      data: { id: ids.dp, name: `Điểm tra cứu ${tag}` },
    });
    await prisma.shopMeal.createMany({
      data: [
        {
          id: ids.smToday,
          shopId: ids.shop,
          serviceDate: todayDate,
          mealType: "LUNCH",
          openAt: now,
          closeAt: new Date(now.getTime() + 3_600_000),
          isOpen: true,
        },
        {
          id: ids.smYesterday,
          shopId: ids.shop,
          serviceDate: yesterdayDate,
          mealType: "LUNCH",
          openAt: yesterdayDate,
          closeAt: yesterdayDate,
          isOpen: false,
        },
      ],
    });
    await prisma.order.create({
      data: {
        code: codeToday,
        shopId: ids.shop,
        shopMealId: ids.smToday,
        deliveryPointId: ids.dp,
        phoneNormalized: phoneA,
        status: "COOKING",
        totalVnd: 45000,
        items: {
          create: [
            {
              ordererName: "Khách",
              itemName: `Suất hôm nay ${tag}`,
              unitPriceVnd: 45000,
              quantity: 1,
            },
          ],
        },
      },
    });
    await prisma.order.create({
      data: {
        code: codeRejected,
        shopId: ids.shop,
        shopMealId: ids.smToday,
        deliveryPointId: ids.dp,
        phoneNormalized: phoneC,
        status: "CANCELLED",
        cancelledBy: "SHOP",
        cancelReason: "Hết món",
        totalVnd: 10000,
        items: { create: [{ ordererName: "Khách", itemName: "Suất", unitPriceVnd: 10000, quantity: 1 }] },
      },
    });
    await prisma.order.create({
      data: {
        code: codeYesterday,
        shopId: ids.shop,
        shopMealId: ids.smYesterday,
        deliveryPointId: ids.dp,
        phoneNormalized: phoneA,
        status: "SHIPPED",
        totalVnd: 35000,
        items: {
          create: [
            {
              ordererName: "Khách",
              itemName: `Suất hôm qua ${tag}`,
              unitPriceVnd: 35000,
              quantity: 1,
            },
          ],
        },
      },
    });
  }, 150_000);

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { shopId: ids.shop } });
    await prisma.shopMeal.deleteMany({ where: { shopId: ids.shop } });
    await prisma.deliveryPoint.deleteMany({ where: { id: ids.dp } });
    await prisma.shop.deleteMany({ where: { id: ids.shop } });
    await prisma.$disconnect();
  });

  it("chỉ trả về đơn hôm nay (giờ VN), không hiện đơn hôm qua cùng số và không hiện cho số khác", async () => {
    const limiter = createRequestRateLimiter(10);
    const rA = await lookupOrdersByPhone(phoneA, { db: prisma, limiter, now: () => now });
    expect(rA.ok).toBe(true);
    if (!rA.ok) return;
    expect(rA.orders).toHaveLength(1);
    expect(rA.orders[0]).toMatchObject({
      code: codeToday,
      shopName: `Quán tra cứu ${tag}`,
      mealLabel: "Bữa trưa",
      status: "COOKING",
      statusLabel: "Đang làm",
      totalVnd: 45000,
      items: [{ name: `Suất hôm nay ${tag}`, quantity: 1 }],
    });

    const rB = await lookupOrdersByPhone(phoneB, { db: prisma, limiter, now: () => now });
    expect(rB).toMatchObject({ ok: true, orders: [] });
  });

  it("trả cancelledBy và cancelReason của đơn quán từ chối", async () => {
    const r = await lookupOrdersByPhone(phoneC, {
      db: prisma,
      limiter: createRequestRateLimiter(10),
      now: () => now,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.orders[0]).toMatchObject({ cancelledBy: "SHOP", cancelReason: "Hết món" });
  });
});
