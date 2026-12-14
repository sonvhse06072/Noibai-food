import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Dish } from "@prisma/client";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

/* ---------- Fake DB: lọc đúng theo các điều kiện where mà dishes.ts dùng ---------- */

type Where = Partial<Pick<Dish, "id" | "shopId" | "isHidden">>;

const rows: Dish[] = [];
let seq = 0;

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

const emptyState = { error: null, fieldErrors: {}, values: { name: "", description: "" } };

beforeEach(() => {
  rows.length = 0;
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
    const res = lib.validateDishInput({ name: " ", description: "x".repeat(301) });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.code).toBe("du-lieu-khong-hop-le");
    expect(Object.keys(res.fieldErrors).sort()).toEqual(["description", "name"]);
  });

  it("chuẩn hóa dữ liệu hợp lệ; món không có giá", () => {
    const res = lib.validateDishInput({ name: "  Cơm gà ", description: "  " });
    expect(res).toEqual({
      ok: true,
      data: { name: "Cơm gà", description: null },
    });
    // Giá client gửi lên (nếu có) bị bỏ qua.
    const withPrice = lib.validateDishInput({ name: "A", price: "45000" } as never);
    expect(withPrice).toEqual({ ok: true, data: { name: "A", description: null } });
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
    const bad = await lib.createDish("shop_A", { name: "X" }, { imageName: "x.jpg" });
    expect(bad).toMatchObject({ ok: false, code: "anh-khong-hop-le" });
  });

  it("danh sách chỉ có món đang hiện của đúng quán", async () => {
    const a1 = seed("shop_A");
    seed("shop_A", { isHidden: true });
    seed("shop_B");
    const list = await lib.listShopDishes("shop_A");
    expect(list.map((d) => d.id)).toEqual([a1.id]);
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
    expect(await lib.getShopDish("shop_A", a.id)).toBeNull();
    // Món đã ẩn không sửa / đổi trạng thái được nữa.
    expect(await lib.setDishAvailability("shop_A", a.id, false)).toMatchObject({ ok: false });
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

      const resHidden = await actions.updateDishAction(
        hiddenOwn.id,
        emptyState,
        form({ name: "Sửa món ẩn", image: new Blob([new Uint8Array(png)], { type: "image/png" }) }),
      );
      expect(resHidden.error).toBe(lib.DISH_ERROR_MESSAGES["khong-tim-thay"]);

      expect(saveUploadedImage).not.toHaveBeenCalled();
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

  it("action ghi khi chưa đăng nhập chuyển về /dang-nhap", async () => {
    sessionShopId = null;
    await expect(actions.hideDishAction(form({ dishId: "x" }))).rejects.toThrow("REDIRECT:/dang-nhap");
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

      // Trang Món không hiện giá món (kể cả món cũ còn giá trong DB).
      seed("shop_A", { name: "Cơm gà", priceVnd: 35000 });
      const withDish = renderToStaticMarkup(
        await SellerMenuPage({ searchParams: Promise.resolve({}) }),
      );
      expect(withDish).toContain("Cơm gà");
      expect(withDish).not.toMatch(/35[.,]000/);
      expect(withDish).not.toContain(" đ<");
    } finally {
      if (prevReact === undefined) delete (globalThis as { React?: typeof React }).React;
      else (globalThis as { React?: typeof React }).React = prevReact;
    }
  });
});
