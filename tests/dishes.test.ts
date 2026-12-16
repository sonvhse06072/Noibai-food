import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Dish, SaleMode } from "@prisma/client";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

/* ---------- Fake DB: lọc đúng theo các điều kiện where mà dishes.ts dùng ---------- */

type Where = Partial<Pick<Dish, "id" | "shopId" | "isHidden" | "unitPriceVnd">>;

const rows: Dish[] = [];
let seq = 0;
/** Kiểu bán của các quán giả (thiếu = quán không tồn tại). */
const shopModes: Record<string, SaleMode> = {};

function matches(row: Dish, where: Where): boolean {
  return (Object.keys(where) as (keyof Where)[]).every((key) => row[key] === where[key]);
}

const fakeDb = {
  dish: {
    findMany: vi.fn(async ({ where }: { where: Where }) =>
      rows.filter((r) => matches(r, where)).map((r) => ({ ...r })),
    ),
    findFirst: vi.fn(async ({ where }: { where: Where }) => {
      const found = rows.find((r) => matches(r, where));
      return found ? { ...found } : null;
    }),
    create: vi.fn(async ({ data }: { data: Partial<Dish> }) => {
      const now = new Date();
      const row: Dish = {
        id: `dish_${++seq}`,
        shopId: String(data.shopId),
        name: String(data.name),
        description: data.description ?? null,
        imageUrl: data.imageUrl ?? null,
        priceVnd: data.priceVnd ?? null,
        unitPriceVnd: data.unitPriceVnd ?? null,
        groupId: data.groupId ?? null,
        isAvailable: true,
        isHidden: false,
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      };
      rows.push(row);
      return { ...row };
    }),
    updateMany: vi.fn(async ({ where, data }: { where: Where; data: Partial<Dish> }) => {
      let count = 0;
      rows.forEach((row, i) => {
        if (matches(row, where)) {
          rows[i] = { ...row, ...data, updatedAt: new Date() };
          count++;
        }
      });
      return { count };
    }),
    count: vi.fn(async ({ where }: { where: Where }) => rows.filter((r) => matches(r, where)).length),
  },
  shop: {
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
      Object.hasOwn(shopModes, where.id) ? { saleMode: shopModes[where.id] } : null,
    ),
  },
};

/* ---------- Mock cho server actions ---------- */

let sessionShopId: string | null = "shop_A";

vi.mock("@/lib/db", () => ({ prisma: fakeDb, db: fakeDb }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
vi.mock("@/lib/auth/guards", () => {
  class AuthError extends Error {
    constructor(
      public readonly status: number,
      message: string,
    ) {
      super(message);
    }
  }
  return {
    AuthError,
    requireSeller: vi.fn(async () => {
      if (!sessionShopId) throw new AuthError(401, "no session");
      return { user: { role: "SELLER", shopId: sessionShopId } };
    }),
  };
});
const actualUpload = await vi.importActual<typeof import("@/lib/upload")>("@/lib/upload");
const saveUploadedImage = vi.fn();
vi.mock("@/lib/upload", () => ({
  UPLOAD_NAME_PATTERN: /^[a-f0-9]{32}\.(jpg|png|webp)$/,
  saveUploadedImage: (...args: unknown[]) => saveUploadedImage(...args),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) =>
    React.createElement("a", { href, ...rest }, children),
}));
vi.mock("@/lib/auth/page-guard", () => ({
  requireRolePage: vi.fn(async () => ({ user: { role: "SELLER", shopId: sessionShopId } })),
}));
vi.mock("@/app/quan/mon/dish-card", () => ({
  DishCard: ({ dish }: { dish: { id: string; name: string } }) =>
    React.createElement("li", { "data-dish-id": dish.id }, dish.name),
}));

const lib = await import("@/lib/quan/dishes");
const actions = await import("@/app/quan/mon/actions");
const { default: SellerMenuPage } = await import("@/app/quan/mon/page");
const { default: SellerSetMealsPage } = await import("@/app/quan/mon/suat/page");
const { default: CreateSetMealPage } = await import("@/app/quan/mon/suat/them/page");
const { default: EditSetMealPage } = await import("@/app/quan/mon/suat/[id]/sua/page");
const { default: SellerPriceTiersPage } = await import("@/app/quan/mon/gia/page");
const { default: CreateDishPage } = await import("@/app/quan/mon/them/page");
const { default: EditDishPage } = await import("@/app/quan/mon/[id]/sua/page");
const setMealActions = await import("@/app/quan/mon/suat/actions");
const priceTierActions = await import("@/app/quan/mon/gia/actions");

async function withReact<T>(fn: () => Promise<T>): Promise<T> {
  const g = globalThis as { React?: typeof React };
  const prev = g.React;
  g.React = React;
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete g.React;
    else g.React = prev;
  }
}

const IMG_A = `${"a".repeat(32)}.jpg`;
const IMG_B = `${"b".repeat(32)}.png`;

function seed(shopId: string, extra: Partial<Dish> = {}): Dish {
  const now = new Date();
  const row: Dish = {
    id: `dish_${++seq}`,
    shopId,
    name: `Món ${seq}`,
    description: null,
    imageUrl: null,
    priceVnd: 30000,
    unitPriceVnd: null,
    groupId: null,
    isAvailable: true,
    isHidden: false,
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
  rows.push(row);
  return row;
}

function form(fields: Record<string, string | Blob>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}

const emptyState = {
  error: null,
  fieldErrors: {},
  values: { name: "", description: "", unitPrice: "" },
};

beforeEach(() => {
  rows.length = 0;
  for (const k of Object.keys(shopModes)) delete shopModes[k];
  shopModes.shop_A = "COMBO";
  shopModes.shop_B = "COMBO";
  sessionShopId = "shop_A";
  saveUploadedImage.mockReset();
});

describe("validateDishInput / parsePriceVnd", () => {
  it("chấp nhận giá có dấu chấm, phẩy, khoảng trắng và 'đ'", () => {
    expect(lib.parsePriceVnd("35000")).toBe(35000);
    expect(lib.parsePriceVnd("35.000")).toBe(35000);
    expect(lib.parsePriceVnd("35,000 đ")).toBe(35000);
    expect(lib.parsePriceVnd("abc")).toBeNull();
    expect(lib.parsePriceVnd("-5")).toBeNull();
    expect(lib.parsePriceVnd("12.5e3")).toBeNull();
  });

  it("báo lỗi theo trường với mã cố định", () => {
    const res = lib.validateDishInput({ name: " ", description: "x".repeat(301) }, "COMBO");
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.code).toBe("du-lieu-khong-hop-le");
    expect(Object.keys(res.fieldErrors).sort()).toEqual(["description", "name"]);
  });

  it("chuẩn hóa dữ liệu hợp lệ; quán COMBO được để trống đơn giá", () => {
    const res = lib.validateDishInput({ name: "  Cơm gà ", description: "  " }, "COMBO");
    expect(res).toEqual({
      ok: true,
      data: { name: "Cơm gà", description: null, unitPriceVnd: null },
    });
    const blank = lib.validateDishInput({ name: "A", unitPrice: "   " }, "COMBO");
    expect(blank).toEqual({ ok: true, data: { name: "A", description: null, unitPriceVnd: null } });
    // Trường "price" cũ client gửi lên (nếu có) bị bỏ qua.
    const withPrice = lib.validateDishInput({ name: "A", price: "45000" } as never, "COMBO");
    expect(withPrice).toEqual({ ok: true, data: { name: "A", description: null, unitPriceVnd: null } });
  });

  it("quán ITEM bắt buộc đơn giá", () => {
    for (const unitPrice of [undefined, null, "", "  "]) {
      const res = lib.validateDishInput({ name: "Cơm gà", unitPrice }, "ITEM");
      expect(res.ok, String(unitPrice)).toBe(false);
      if (res.ok) continue;
      expect(res.code).toBe("du-lieu-khong-hop-le");
      expect(res.fieldErrors).toEqual({ unitPrice: lib.DISH_UNIT_PRICE_MESSAGES.required });
    }
    expect(lib.validateDishInput({ name: "Cơm gà", unitPrice: "35.000" }, "ITEM")).toEqual({
      ok: true,
      data: { name: "Cơm gà", description: null, unitPriceVnd: 35000 },
    });
  });

  it("đơn giá sai (500, 1.500, 2.000.000, chữ, số âm) bị từ chối ở cả hai kiểu bán", () => {
    for (const saleMode of ["ITEM", "COMBO"] as const) {
      for (const unitPrice of ["500", "1.500", "2.000.000", "0", "999", "1.000.001", "abc", "-5000", "12.5"]) {
        const res = lib.validateDishInput({ name: "Món", unitPrice }, saleMode);
        expect(res.ok, `${saleMode} ${unitPrice}`).toBe(false);
        if (res.ok) continue;
        expect(res.fieldErrors.unitPrice).toBe(lib.DISH_UNIT_PRICE_MESSAGES.invalid);
      }
      for (const [unitPrice, value] of [
        ["1000", 1000],
        ["1.000", 1000],
        ["35,000 đ", 35000],
        ["1.000.000", 1_000_000],
      ] as const) {
        const res = lib.validateDishInput({ name: "Món", unitPrice }, saleMode);
        expect(res.ok && res.data.unitPriceVnd, `${saleMode} ${unitPrice}`).toBe(value);
      }
    }
    expect(lib.isValidDishUnitPrice(500)).toBe(false);
    expect(lib.isValidDishUnitPrice(1500)).toBe(false);
    expect(lib.isValidDishUnitPrice(2_000_000)).toBe(false);
    expect(lib.isValidDishUnitPrice(1000.5)).toBe(false);
    expect(lib.isValidDishUnitPrice(1000)).toBe(true);
  });

  it("chỉ nhận ảnh là tên file upload ngẫu nhiên", () => {
    expect(lib.imageUrlFromUploadName(IMG_A)).toBe(`/uploads/${IMG_A}`);
    expect(lib.imageUrlFromUploadName("../etc/passwd")).toBeNull();
    expect(lib.imageUrlFromUploadName("https://evil.example/x.jpg")).toBeNull();
  });
});

describe("dishes lib: giới hạn theo quán", () => {
  it("tạo món gắn shopId truyền vào, ảnh thành /uploads/<tên>", async () => {
    const res = await lib.createDish(
      "shop_A",
      { name: "Phở bò", description: "Tái chín" },
      { imageName: IMG_A },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.dish).toMatchObject({
      shopId: "shop_A",
      name: "Phở bò",
      description: "Tái chín",
      imageUrl: `/uploads/${IMG_A}`,
      isAvailable: true,
      isHidden: false,
    });
    expect(fakeDb.dish.create.mock.calls.at(-1)![0].data).not.toHaveProperty("priceVnd");
    expect(res.dish.priceVnd).toBeNull();
    expect(res.dish.unitPriceVnd).toBeNull();
    const bad = await lib.createDish("shop_A", { name: "X" }, { imageName: "x.jpg" });
    expect(bad).toMatchObject({ ok: false, code: "anh-khong-hop-le" });
  });

  it("quán ITEM: tạo/sửa món bắt buộc đơn giá; kiểu bán đọc từ DB", async () => {
    shopModes.shop_A = "ITEM";
    expect(await lib.createDish("shop_A", { name: "Phở" })).toMatchObject({
      ok: false,
      code: "du-lieu-khong-hop-le",
      fieldErrors: { unitPrice: lib.DISH_UNIT_PRICE_MESSAGES.required },
    });
    expect(rows).toHaveLength(0);
    const ok = await lib.createDish("shop_A", { name: "Phở", unitPrice: "45.000" });
    expect(ok).toMatchObject({ ok: true, dish: { unitPriceVnd: 45000, priceVnd: null } });
    if (!ok.ok) return;

    expect(await lib.updateDish("shop_A", ok.dish.id, { name: "Phở", unitPrice: "" })).toMatchObject({
      ok: false,
      fieldErrors: { unitPrice: lib.DISH_UNIT_PRICE_MESSAGES.required },
    });
    expect(await lib.updateDish("shop_A", ok.dish.id, { name: "Phở", unitPrice: "1.500" })).toMatchObject({
      ok: false,
      fieldErrors: { unitPrice: lib.DISH_UNIT_PRICE_MESSAGES.invalid },
    });
    expect(rows[0].unitPriceVnd).toBe(45000);
    expect(
      await lib.updateDish("shop_A", ok.dish.id, { name: "Phở", unitPrice: "50000" }),
    ).toMatchObject({ ok: true, dish: { unitPriceVnd: 50000, priceVnd: null } });

    // Quán không tồn tại: không tạo được.
    expect(await lib.createDish("shop_X", { name: "A", unitPrice: "1000" })).toMatchObject({
      ok: false,
      code: "khong-tim-thay",
    });
  });

  it("quán COMBO: đơn giá không bắt buộc; để trống khi sửa thì xóa đơn giá", async () => {
    const a = await lib.createDish("shop_A", { name: "Cơm", unitPrice: "20000" });
    expect(a).toMatchObject({ ok: true, dish: { unitPriceVnd: 20000 } });
    if (!a.ok) return;
    expect(await lib.updateDish("shop_A", a.dish.id, { name: "Cơm", unitPrice: "" })).toMatchObject({
      ok: true,
      dish: { unitPriceVnd: null },
    });
  });

  it("giá cũ Dish.priceVnd không được đọc hay ghi", async () => {
    shopModes.shop_A = "ITEM";
    const old = seed("shop_A", { priceVnd: 30000, unitPriceVnd: null });
    const created = await lib.createDish("shop_A", {
      name: "Mới",
      unitPrice: "40000",
      priceVnd: 99000,
    } as never);
    expect(created).toMatchObject({ ok: true, dish: { priceVnd: null, unitPriceVnd: 40000 } });
    await lib.updateDish("shop_A", old.id, { name: "Cũ", unitPrice: "25000", priceVnd: 1 } as never);
    expect(rows.find((r) => r.id === old.id)).toMatchObject({ priceVnd: 30000, unitPriceVnd: 25000 });
    for (const call of [...fakeDb.dish.create.mock.calls, ...fakeDb.dish.updateMany.mock.calls]) {
      expect(call[0].data).not.toHaveProperty("priceVnd");
    }
    // Đếm món thiếu đơn giá dựa trên unitPriceVnd, không phải giá cũ.
    shopModes.shop_A = "COMBO";
    seed("shop_A", { priceVnd: 30000, unitPriceVnd: null });
    seed("shop_A", { unitPriceVnd: null, isHidden: true });
    expect(await lib.countDishesWithoutUnitPrice("shop_A")).toBe(1);

    // Mã nguồn món (lib + tab Món + trang khách không thuộc phạm vi) không truy cập `.priceVnd` của món.
    const fs = await import("node:fs/promises");
    for (const file of [
      "src/lib/quan/dishes.ts",
      "src/app/quan/mon/actions.ts",
      "src/app/quan/mon/dish-form.tsx",
      "src/app/quan/mon/dish-card.tsx",
      "src/app/quan/mon/page.tsx",
      "src/app/quan/mon/them/page.tsx",
      "src/app/quan/mon/[id]/sua/page.tsx",
    ]) {
      const src = await fs.readFile(path.join(process.cwd(), file), "utf8");
      expect(src, file).not.toMatch(/(\.|\b)priceVnd\s*[:?.,})=]|dish\.priceVnd/);
    }
  });

  it("danh sách chỉ có món đang hiện của đúng quán (dùng chọn món vào suất)", async () => {
    const a1 = seed("shop_A");
    seed("shop_A", { isHidden: true });
    seed("shop_B");
    const list = await lib.listShopDishes("shop_A");
    expect(list.map((d) => d.id)).toEqual([a1.id]);
  });

  it("danh sách màn Món của quán có cả món đã ẩn, xếp cuối, giữ thứ tự còn lại", async () => {
    const h1 = seed("shop_A", { isHidden: true });
    const a1 = seed("shop_A");
    const h2 = seed("shop_A", { isHidden: true });
    const a2 = seed("shop_A");
    seed("shop_B");
    const list = await lib.listShopDishesForSeller("shop_A");
    expect(list.map((d) => d.id)).toEqual([a1.id, a2.id, h1.id, h2.id]);
    expect(await lib.listShopDishesForSeller("")).toEqual([]);
  });

  it("quán A không xem/sửa/ẩn/đổi trạng thái được món của quán B", async () => {
    const b = seed("shop_B", { imageUrl: `/uploads/${IMG_B}` });
    const before = { ...b };

    expect(await lib.getShopDish("shop_A", b.id)).toBeNull();
    expect(await lib.updateDish("shop_A", b.id, { name: "Hack" })).toMatchObject({
      ok: false,
      code: "khong-tim-thay",
    });
    expect(await lib.hideDish("shop_A", b.id)).toMatchObject({ ok: false, code: "khong-tim-thay" });
    expect(await lib.unhideDish("shop_A", b.id)).toMatchObject({ ok: false, code: "khong-tim-thay" });
    expect(await lib.setDishAvailability("shop_A", b.id, false)).toMatchObject({
      ok: false,
      code: "khong-tim-thay",
    });
    expect(rows.find((r) => r.id === b.id)).toEqual(before);
    // Mọi lệnh ghi đều có điều kiện shopId.
    for (const call of fakeDb.dish.updateMany.mock.calls) {
      expect(call[0].where.shopId).toBeDefined();
    }
  });

  it("Báo hết / Làm đầy, ẩn món là cờ chứ không xóa", async () => {
    const a = seed("shop_A");
    const off = await lib.setDishAvailability("shop_A", a.id, false);
    expect(off).toMatchObject({ ok: true, dish: { isAvailable: false } });
    const on = await lib.setDishAvailability("shop_A", a.id, true);
    expect(on).toMatchObject({ ok: true, dish: { isAvailable: true } });

    expect(await lib.hideDish("shop_A", a.id)).toMatchObject({ ok: true, dish: { isHidden: true } });
    expect(rows.find((r) => r.id === a.id)).toBeDefined();
    // Món đã ẩn quán vẫn mở và sửa được.
    expect(await lib.getShopDish("shop_A", a.id)).toMatchObject({ id: a.id, isHidden: true });
    expect(await lib.updateDish("shop_A", a.id, { name: "Sửa khi ẩn" })).toMatchObject({
      ok: true,
      dish: { name: "Sửa khi ẩn", isHidden: true },
    });
    // Bấm ẩn hai lần không lỗi.
    expect(await lib.hideDish("shop_A", a.id)).toMatchObject({ ok: true, dish: { isHidden: true } });

    expect(await lib.unhideDish("shop_A", a.id)).toMatchObject({ ok: true, dish: { isHidden: false } });
    expect(rows.find((r) => r.id === a.id)?.isHidden).toBe(false);
  });

  it("sửa món giữ ảnh cũ khi không có ảnh mới; không đụng cột giá cũ", async () => {
    const a = seed("shop_A", { imageUrl: `/uploads/${IMG_A}`, priceVnd: 30000 });
    const res = await lib.updateDish("shop_A", a.id, { name: "Mới" });
    expect(res).toMatchObject({
      ok: true,
      dish: { name: "Mới", imageUrl: `/uploads/${IMG_A}`, priceVnd: 30000 },
    });
    expect(fakeDb.dish.updateMany.mock.calls.at(-1)![0].data).not.toHaveProperty("priceVnd");
  });

  it("module không có hàm xóa cứng món", () => {
    expect(Object.keys(lib).filter((k) => /delete|remove|destroy/i.test(k))).toEqual([]);
    expect("delete" in fakeDb.dish).toBe(false);
  });
});

describe("server actions: shopId luôn lấy từ phiên", () => {
  it("gọi thẳng setDishAvailabilityAction với id món quán B → không tìm thấy, B không đổi", async () => {
    const b = seed("shop_B");
    const res = await actions.setDishAvailabilityAction(b.id, false);
    expect(res).toMatchObject({ ok: false, code: "khong-tim-thay" });
    expect(rows.find((r) => r.id === b.id)?.isAvailable).toBe(true);
  });

  it("setDishAvailabilityAction đổi được món của chính quán", async () => {
    const a = seed("shop_A");
    expect(await actions.setDishAvailabilityAction(a.id, false)).toEqual({
      ok: true,
      isAvailable: false,
    });
  });

  it("setDishAvailabilityAction khi chưa đăng nhập", async () => {
    const a = seed("shop_A");
    sessionShopId = null;
    expect(await actions.setDishAvailabilityAction(a.id, false)).toMatchObject({
      ok: false,
      code: "chua-dang-nhap",
    });
    expect(rows.find((r) => r.id === a.id)?.isAvailable).toBe(true);
  });

  it("gọi thẳng hideDishAction với id món quán B → không ẩn được", async () => {
    const b = seed("shop_B");
    await expect(actions.hideDishAction(form({ dishId: b.id }))).rejects.toThrow(
      "REDIRECT:/quan/mon?loi=khong-tim-thay",
    );
    expect(rows.find((r) => r.id === b.id)?.isHidden).toBe(false);
  });

  it("gọi thẳng unhideDishAction với id món đã ẩn của quán B → không hiện lại được", async () => {
    const b = seed("shop_B", { isHidden: true });
    const before = { ...b };
    await expect(actions.unhideDishAction(form({ dishId: b.id }))).rejects.toThrow(
      "REDIRECT:/quan/mon?loi=khong-tim-thay",
    );
    expect(rows.find((r) => r.id === b.id)).toEqual(before);
  });

  it("hideDishAction / unhideDishAction ẩn rồi hiện lại món của chính quán", async () => {
    const a = seed("shop_A");
    await expect(actions.hideDishAction(form({ dishId: a.id }))).rejects.toThrow(/^REDIRECT:\/quan\/mon$/);
    expect(rows.find((r) => r.id === a.id)?.isHidden).toBe(true);
    await expect(actions.unhideDishAction(form({ dishId: a.id }))).rejects.toThrow(/^REDIRECT:\/quan\/mon$/);
    expect(rows.find((r) => r.id === a.id)?.isHidden).toBe(false);
  });

  it("gọi thẳng updateDishAction với id món quán B → không sửa được, không lưu ảnh thừa", async () => {
    const b = seed("shop_B", { imageUrl: `/uploads/${IMG_B}` });
    const hiddenOwn = seed("shop_A", { isHidden: true });
    const before = { ...b };
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "noibai-dish-edit-"));
    const prevUploadDir = process.env.UPLOAD_DIR;
    process.env.UPLOAD_DIR = tmpDir;
    try {
      const png = await sharp({
        create: { width: 16, height: 16, channels: 3, background: { r: 200, g: 100, b: 50 } },
      })
        .png()
        .toBuffer();
      saveUploadedImage.mockImplementation((file: Blob) =>
        actualUpload.saveUploadedImage(file, { dir: tmpDir }),
      );

      const res = await actions.updateDishAction(
        b.id,
        emptyState,
        form({ name: "Hack", image: new Blob([new Uint8Array(png)], { type: "image/png" }) }),
      );
      expect(res.error).toBe(lib.DISH_ERROR_MESSAGES["khong-tim-thay"]);
      expect(rows.find((r) => r.id === b.id)).toEqual(before);

      expect(saveUploadedImage).not.toHaveBeenCalled();
      expect(await readdir(tmpDir)).toEqual([]);

      // Món đã ẩn của chính quán vẫn sửa được.
      shopModes.shop_A = "COMBO";
      await expect(
        actions.updateDishAction(hiddenOwn.id, emptyState, form({ name: "Sửa món ẩn" })),
      ).rejects.toThrow(/^REDIRECT:/);
      expect(rows.find((r) => r.id === hiddenOwn.id)).toMatchObject({ name: "Sửa món ẩn", isHidden: true });
      expect(await readdir(tmpDir)).toEqual([]);
    } finally {
      if (prevUploadDir === undefined) delete process.env.UPLOAD_DIR;
      else process.env.UPLOAD_DIR = prevUploadDir;
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("updateDishAction với id rỗng hoặc không phải chuỗi → báo không tìm thấy, không tạo món mới", async () => {
    const createsBefore = fakeDb.dish.create.mock.calls.length;
    saveUploadedImage.mockResolvedValue({ ok: true, name: IMG_A });
    for (const badId of ["", "   ", null, undefined, 123, {}]) {
      const res = await actions.updateDishAction(
        badId as unknown as string,
        emptyState,
        form({ name: "Món giả", image: new Blob(["x"]) }),
      );
      expect(res.error).toBe(lib.DISH_ERROR_MESSAGES["khong-tim-thay"]);
    }
    expect(rows).toHaveLength(0);
    expect(fakeDb.dish.create).toHaveBeenCalledTimes(createsBefore);
    expect(saveUploadedImage).not.toHaveBeenCalled();
  });

  it("createDishAction bỏ qua shopId/imageUrl/giá client gửi lên", async () => {
    saveUploadedImage.mockResolvedValue({ ok: true, name: IMG_A });
    await expect(
      actions.createDishAction(
        emptyState,
        form({
          name: "Cơm rang",
          description: "Có trứng",
          price: "40.000",
          shopId: "shop_B",
          imageUrl: `/uploads/${IMG_B}`,
          image: new Blob(["x"]),
        }),
      ),
    ).rejects.toThrow("REDIRECT:/quan/mon");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      shopId: "shop_A",
      name: "Cơm rang",
      priceVnd: null,
      unitPriceVnd: null,
      imageUrl: `/uploads/${IMG_A}`,
    });
  });

  it("dữ liệu sai thì không lưu ảnh; ảnh lỗi thì báo lỗi theo trường", async () => {
    const bad = await actions.createDishAction(emptyState, form({ name: "", image: new Blob(["x"]) }));
    expect(bad.fieldErrors.name).toBeDefined();
    expect(saveUploadedImage).not.toHaveBeenCalled();

    saveUploadedImage.mockResolvedValue({ ok: false, code: "sai-dinh-dang", message: "Sai định dạng" });
    const imgErr = await actions.createDishAction(
      emptyState,
      form({ name: "Món", image: new Blob(["x"]) }),
    );
    expect(imgErr.fieldErrors.image).toBe("Sai định dạng");
    expect(rows).toHaveLength(0);
  });

  it("quán ITEM: createDishAction thiếu/sai đơn giá → báo lỗi theo trường, không lưu ảnh", async () => {
    shopModes.shop_A = "ITEM";
    saveUploadedImage.mockResolvedValue({ ok: true, name: IMG_A });
    for (const unitPrice of ["", "500", "1.500", "2.000.000"]) {
      const res = await actions.createDishAction(
        emptyState,
        form({ name: "Bún", unitPrice, image: new Blob(["x"]) }),
      );
      expect(res.fieldErrors.unitPrice, unitPrice).toBeDefined();
      expect(res.values.unitPrice).toBe(unitPrice);
    }
    expect(saveUploadedImage).not.toHaveBeenCalled();
    expect(rows).toHaveLength(0);

    await expect(
      actions.createDishAction(emptyState, form({ name: "Bún", unitPrice: "35.000" })),
    ).rejects.toThrow("REDIRECT:/quan/mon");
    expect(rows[0]).toMatchObject({ shopId: "shop_A", unitPriceVnd: 35000, priceVnd: null });
  });

  it("quán COMBO: createDishAction cho để trống đơn giá", async () => {
    await expect(
      actions.createDishAction(emptyState, form({ name: "Canh", unitPrice: "" })),
    ).rejects.toThrow("REDIRECT:/quan/mon");
    expect(rows[0]).toMatchObject({ unitPriceVnd: null, priceVnd: null });
  });

  it("action ghi khi chưa đăng nhập chuyển về /dang-nhap", async () => {
    sessionShopId = null;
    await expect(actions.hideDishAction(form({ dishId: "x" }))).rejects.toThrow("REDIRECT:/dang-nhap");
    await expect(actions.unhideDishAction(form({ dishId: "x" }))).rejects.toThrow("REDIRECT:/dang-nhap");
  });
});

describe("tab Món theo kiểu bán", () => {
  const html = async (el: Promise<React.ReactElement>) =>
    withReact(async () => renderToStaticMarkup(await el));

  it("quán ITEM không thấy Suất mẫu/Mức giá; quán COMBO vẫn thấy", async () => {
    shopModes.shop_A = "ITEM";
    const item = await html(SellerMenuPage({ searchParams: Promise.resolve({}) }));
    expect(item).toContain("Món (0)");
    expect(item).not.toContain("Suất mẫu");
    expect(item).not.toContain("Mức giá");
    expect(item).not.toContain("/quan/mon/suat");
    expect(item).not.toContain("/quan/mon/gia");

    shopModes.shop_A = "COMBO";
    const combo = await html(SellerMenuPage({ searchParams: Promise.resolve({}) }));
    expect(combo).toContain("Suất mẫu");
    expect(combo).toContain("Mức giá");
  });

  it("quán ITEM gõ thẳng URL Suất mẫu/Mức giá → chuyển về /quan/mon", async () => {
    shopModes.shop_A = "ITEM";
    const pages: [string, () => Promise<unknown>][] = [
      ["suat", () => SellerSetMealsPage({ searchParams: Promise.resolve({}) })],
      ["suat/them", () => CreateSetMealPage()],
      ["suat/sua", () => EditSetMealPage({ params: Promise.resolve({ id: "x" }) })],
      ["gia", () => SellerPriceTiersPage()],
    ];
    for (const [name, render] of pages) {
      await expect(render(), name).rejects.toThrow("REDIRECT:/quan/mon");
    }
    // Server action của suất mẫu / mức giá cũng bị chặn.
    await expect(setMealActions.hideSetMealAction(form({ setMealId: "x" }))).rejects.toThrow(
      "REDIRECT:/quan/mon",
    );
    await expect(
      priceTierActions.savePriceTiersAction(
        { version: 0, error: null, success: null, checkedIds: [] },
        form({ priceTierId: "pt_1" }),
      ),
    ).rejects.toThrow("REDIRECT:/quan/mon");
  });

  it("card hiện đơn giá (unitPriceVnd), không hiện giá cũ; quán ITEM đánh dấu món chưa có giá", async () => {
    const { DishCard } = await vi.importActual<typeof import("@/app/quan/mon/dish-card")>(
      "@/app/quan/mon/dish-card",
    );
    const base = { id: "d1", name: "Phở", description: null, imageUrl: null, isAvailable: true };
    const priced = await html(
      Promise.resolve(React.createElement(DishCard, { dish: { ...base, unitPriceVnd: 45000 } })),
    );
    expect(priced).toMatch(/45[.,]000\u00A0đ/);
    const missing = await html(
      Promise.resolve(
        React.createElement(DishCard, {
          dish: { ...base, unitPriceVnd: null, unitPriceRequired: true },
        }),
      ),
    );
    expect(missing).toContain("Chưa có đơn giá");
    const comboMissing = await html(
      Promise.resolve(React.createElement(DishCard, { dish: { ...base, unitPriceVnd: null } })),
    );
    expect(comboMissing).not.toContain("Chưa có đơn giá");
    expect(comboMissing).not.toContain(" đ<");
  });

  it("form thêm/sửa món: ô đơn giá bắt buộc với quán ITEM, không bắt buộc với COMBO", async () => {
    shopModes.shop_A = "ITEM";
    const createItem = await html(CreateDishPage());
    expect(createItem).toContain('name="unitPrice"');
    expect(createItem).toMatch(/<input id="dish-unit-price"[^>]*required=""/);

    shopModes.shop_A = "COMBO";
    const createCombo = await html(CreateDishPage());
    expect(createCombo).toContain('name="unitPrice"');
    expect(createCombo).not.toMatch(/<input id="dish-unit-price"[^>]*required=""/);
    expect(createCombo).toContain("Có thể để trống.");

    const d = seed("shop_A", { priceVnd: 30000, unitPriceVnd: 42000 });
    const edit = await html(EditDishPage({ params: Promise.resolve({ id: d.id }) }));
    expect(edit).toMatch(/id="dish-unit-price"[^>]*value="42000"/);
    expect(edit).not.toContain("30000");
  });
});

describe("SellerMenuPage: tham số lỗi trên URL", () => {
  it("?loi=__proto__ và ?loi=toString vẫn render bình thường, không hiện khung lỗi", async () => {
    const prevReact = (globalThis as { React?: typeof React }).React;
    (globalThis as { React?: typeof React }).React = React;
    try {
      for (const bad of ["__proto__", "toString", "constructor"]) {
        const html = renderToStaticMarkup(
          await SellerMenuPage({ searchParams: Promise.resolve({ loi: bad }) }),
        );
        expect(html).toContain("Món (0)");
        expect(html).not.toContain('role="alert"');
      }

      const withValid = renderToStaticMarkup(
        await SellerMenuPage({ searchParams: Promise.resolve({ loi: "khong-tim-thay" }) }),
      );
      expect(withValid).toContain('role="alert"');
      expect(withValid).toContain(lib.DISH_ERROR_MESSAGES["khong-tim-thay"]);

      // Trang Món không hiện giá cũ priceVnd (kể cả món cũ còn giá trong DB).
      seed("shop_A", { name: "Cơm gà", priceVnd: 35000 });
      const withDish = renderToStaticMarkup(
        await SellerMenuPage({ searchParams: Promise.resolve({}) }),
      );
      expect(withDish).toContain("Cơm gà");
      expect(withDish).not.toMatch(/35[.,]000/);
    } finally {
      if (prevReact === undefined) delete (globalThis as { React?: typeof React }).React;
      else (globalThis as { React?: typeof React }).React = prevReact;
    }
  });
});
