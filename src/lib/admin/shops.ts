import { Prisma, type OrderStatus, type SaleMode, type PrismaClient, type Shop } from "@prisma/client";
import { prisma } from "@/lib/db";
import { publishShopEvent } from "@/lib/order/events";
import { SALE_MODE_OPTIONS } from "./sale-mode";
import { ensureCategories, type CategoryServiceDeps } from "./categories";
import { parseCategoryNames } from "./category-match";

/**
 * Colour themes are no longer chosen in the admin form (plan #78 replaced them
 * with dish categories). New shops keep the database default; customer pages
 * still read the stored value through getShopTheme until W11 restyles them.
 */
export interface ShopThemeOption {
  id: string;
  label: string;
  description: string;
  swatchClass: string;
  badgeClass: string;
}

export const SHOP_THEMES: readonly ShopThemeOption[] = [
  {
    id: "default",
    label: "Mặc định",
    description: "Tông hổ phách ấm áp",
    swatchClass: "bg-amber-500",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
  },
  {
    id: "emerald",
    label: "Xanh lá",
    description: "Tươi mát, nhẹ nhàng",
    swatchClass: "bg-emerald-600",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  {
    id: "crimson",
    label: "Đỏ ấm",
    description: "Nổi bật, truyền thống",
    swatchClass: "bg-rose-600",
    badgeClass: "border-rose-200 bg-rose-50 text-rose-800",
  },
  {
    id: "ocean",
    label: "Xanh biển",
    description: "Hiện đại, gọn gàng",
    swatchClass: "bg-sky-600",
    badgeClass: "border-sky-200 bg-sky-50 text-sky-800",
  },
  {
    id: "slate",
    label: "Tối giản",
    description: "Trung tính, thanh lịch",
    swatchClass: "bg-slate-700",
    badgeClass: "border-slate-200 bg-slate-100 text-slate-800",
  },
] as const;

export type ShopThemeId = (typeof SHOP_THEMES)[number]["id"];

export const DEFAULT_SHOP_THEME: ShopThemeId = "default";

const THEME_MAP = new Map<string, ShopThemeOption>(
  SHOP_THEMES.map((theme) => [theme.id, theme]),
);

export function getShopTheme(value: string | null | undefined): ShopThemeOption {
  if (value && THEME_MAP.has(value)) {
    return THEME_MAP.get(value)!;
  }
  return SHOP_THEMES[0];
}

export { SALE_MODE_OPTIONS };

export function isSaleMode(value: unknown): value is SaleMode {
  return SALE_MODE_OPTIONS.some((option) => option.id === value);
}

export interface ShopInput {
  /** Kiểu bán; bỏ trống = quán mới ITEM, khi sửa thì giữ nguyên. */
  saleMode?: string | null;
  name: string;
  slug?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  /** Dish categories ("loại món") as typed; new names are saved automatically. */
  categories?: readonly string[] | null;
  phone?: string | null;
  address?: string | null;
}

export interface ValidatedShopInput {
  name: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  categories: string[];
  saleMode?: SaleMode;
  phone: string | null;
  address: string | null;
}

export type ShopFieldName =
  | "name"
  | "slug"
  | "description"
  | "imageUrl"
  | "categories"
  | "saleMode"
  | "phone"
  | "address";

export type ShopFieldErrors = Partial<Record<ShopFieldName, string>>;

export type ShopValidationResult =
  | { ok: true; data: ValidatedShopInput }
  | { ok: false; message: string; fieldErrors: ShopFieldErrors };

export type ShopMutationResult =
  | { ok: true; shop: Shop }
  | { ok: false; message: string; fieldErrors: ShopFieldErrors };

export interface ShopLockTx {
  shop: Pick<PrismaClient["shop"], "update">;
  order: Pick<PrismaClient["order"], "findMany" | "updateMany">;
}

export interface ShopDb {
  shop: Pick<PrismaClient["shop"], "findMany" | "findUnique" | "create" | "update">;
  /** Chỉ `setShopLocked` dùng (khóa quán + hủy đơn đang mở cùng transaction). */
  $transaction?: <T>(fn: (tx: ShopLockTx) => Promise<T>) => Promise<T>;
}

/**
 * Lý do hủy khi khóa quán. Hủy do khóa quán không hoàn tác được (prevStatus = null)
 * và mở khóa không khôi phục đơn.
 */
export const SHOP_LOCKED_CANCEL_REASON = "Quán tạm khóa";

export interface ShopServiceDeps {
  db?: ShopDb;
  categories?: CategoryServiceDeps;
}

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PHONE_CHARS_REGEX = /^[0-9+\-\s().]+$/;

function isValidPhone(phone: string): boolean {
  if (phone.length > 25 || !PHONE_CHARS_REGEX.test(phone)) {
    return false;
  }
  const digits = phone.replace(/[\s+\-().]/g, "");
  return /^\d{8,15}$/.test(digits);
}

export function slugifyShopName(value: string): string {
  return value
    .trim()
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

function normalizeOptionalText(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isSafeImageUrl(url: string): boolean {
  if (url.startsWith("/uploads/")) {
    return true;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function validateShopInput(raw: ShopInput): ShopValidationResult {
  const fieldErrors: ShopFieldErrors = {};

  const name = (raw.name ?? "").trim();
  if (!name) {
    fieldErrors.name = "Vui lòng nhập tên quán.";
  } else if (name.length > 120) {
    fieldErrors.name = "Tên quán tối đa 120 ký tự.";
  }

  const rawSlug = (raw.slug ?? "").trim().toLowerCase();
  const slug = rawSlug.length > 0 ? rawSlug : slugifyShopName(name);
  if (!slug) {
    if (!fieldErrors.name) {
      fieldErrors.slug = "Không tạo được đường dẫn từ tên quán. Vui lòng nhập đường dẫn.";
    }
  } else if (slug.length < 2 || slug.length > 80) {
    fieldErrors.slug = "Đường dẫn (slug) cần dài từ 2 đến 80 ký tự.";
  } else if (!SLUG_REGEX.test(slug)) {
    fieldErrors.slug =
      "Đường dẫn chỉ gồm chữ thường không dấu, số và dấu gạch ngang (-).";
  }

  const description = normalizeOptionalText(raw.description);
  if (description && description.length > 500) {
    fieldErrors.description = "Mô tả tối đa 500 ký tự.";
  }

  const imageUrl = normalizeOptionalText(raw.imageUrl);
  if (imageUrl) {
    if (imageUrl.length > 500) {
      fieldErrors.imageUrl = "Đường dẫn ảnh tối đa 500 ký tự.";
    } else if (!isSafeImageUrl(imageUrl)) {
      fieldErrors.imageUrl =
        "Ảnh quán phải là liên kết https:// hoặc đường dẫn bắt đầu bằng /uploads/ (hoặc để trống).";
    }
  }

  const parsedCategories = parseCategoryNames(raw.categories ?? []);
  if (!parsedCategories.ok) {
    fieldErrors.categories = parsedCategories.message;
  }

  const rawSaleMode = (raw.saleMode ?? "").trim();
  let saleMode: SaleMode | undefined;
  if (rawSaleMode) {
    if (isSaleMode(rawSaleMode)) {
      saleMode = rawSaleMode;
    } else {
      fieldErrors.saleMode = "Kiểu bán không hợp lệ.";
    }
  }

  const phone = normalizeOptionalText(raw.phone);
  if (phone && !isValidPhone(phone)) {
    fieldErrors.phone = "Số điện thoại không hợp lệ (cần từ 8 đến 15 chữ số).";
  }

  const address = normalizeOptionalText(raw.address);
  if (address && address.length > 250) {
    fieldErrors.address = "Địa chỉ tối đa 250 ký tự.";
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      message: "Vui lòng kiểm tra lại thông tin quán.",
      fieldErrors,
    };
  }

  return {
    ok: true,
    data: {
      name,
      slug,
      description,
      imageUrl,
      categories: parsedCategories.ok ? parsedCategories.names : [],
      ...(saleMode ? { saleMode } : {}),
      phone,
      address,
    },
  };
}

function isUniqueSlugError(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") {
    return false;
  }
  const target = err.meta?.target;
  // Prisma reports the violated columns; anything other than slug is not a slug clash.
  if (Array.isArray(target)) return target.includes("slug");
  if (typeof target === "string") return target.includes("slug");
  return true;
}

function isRecordNotFoundError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025"
  );
}

export async function listShops(deps?: ShopServiceDeps): Promise<Shop[]> {
  const db = deps?.db ?? prisma;
  return db.shop.findMany({
    orderBy: [{ createdAt: "desc" }, { name: "asc" }],
  });
}

export async function getShopById(
  id: string,
  deps?: ShopServiceDeps,
): Promise<Shop | null> {
  const trimmed = id.trim();
  if (!trimmed) return null;
  const db = deps?.db ?? prisma;
  return db.shop.findUnique({ where: { id: trimmed } });
}

export async function createShop(
  raw: ShopInput,
  deps?: ShopServiceDeps,
): Promise<ShopMutationResult> {
  const validated = validateShopInput(raw);
  if (!validated.ok) return validated;

  const db = deps?.db ?? prisma;
  const existing = await db.shop.findUnique({
    where: { slug: validated.data.slug },
  });
  if (existing) {
    return {
      ok: false,
      message: "Đường dẫn (slug) này đã được dùng bởi quán khác.",
      fieldErrors: { slug: "Đường dẫn (slug) này đã tồn tại." },
    };
  }

  const { categories, ...fields } = validated.data;
  try {
    const categoryIds = await ensureCategories(categories, deps?.categories);
    const shop = await db.shop.create({
      data: {
        ...fields,
        dishCategories: {
          create: categoryIds.map((id) => ({ category: { connect: { id } } })),
        },
      },
    });
    return { ok: true, shop };
  } catch (err) {
    if (isUniqueSlugError(err)) {
      return {
        ok: false,
        message: "Đường dẫn (slug) này đã được dùng bởi quán khác.",
        fieldErrors: { slug: "Đường dẫn (slug) này đã tồn tại." },
      };
    }
    throw err;
  }
}

export async function updateShop(
  id: string,
  raw: ShopInput,
  deps?: ShopServiceDeps,
): Promise<ShopMutationResult> {
  const validated = validateShopInput(raw);
  if (!validated.ok) return validated;

  const db = deps?.db ?? prisma;
  const current = await db.shop.findUnique({ where: { id } });
  if (!current) {
    return {
      ok: false,
      message: "Không tìm thấy quán cần sửa.",
      fieldErrors: {},
    };
  }

  if (validated.data.slug !== current.slug) {
    const conflict = await db.shop.findUnique({
      where: { slug: validated.data.slug },
    });
    if (conflict && conflict.id !== id) {
      return {
        ok: false,
        message: "Đường dẫn (slug) này đã được dùng bởi quán khác.",
        fieldErrors: { slug: "Đường dẫn (slug) này đã tồn tại." },
      };
    }
  }

  const { categories, ...fields } = validated.data;
  try {
    const categoryIds = await ensureCategories(categories, deps?.categories);
    const shop = await db.shop.update({
      where: { id },
      data: {
        ...fields,
        dishCategories: {
          deleteMany: {},
          create: categoryIds.map((id) => ({ category: { connect: { id } } })),
        },
      },
    });
    return { ok: true, shop };
  } catch (err) {
    if (isUniqueSlugError(err)) {
      return {
        ok: false,
        message: "Đường dẫn (slug) này đã được dùng bởi quán khác.",
        fieldErrors: { slug: "Đường dẫn (slug) này đã tồn tại." },
      };
    }
    if (isRecordNotFoundError(err)) {
      return {
        ok: false,
        message: "Không tìm thấy quán cần sửa.",
        fieldErrors: {},
      };
    }
    throw err;
  }
}

export async function setShopLocked(
  id: string,
  isLocked: boolean,
  deps?: ShopServiceDeps,
): Promise<ShopMutationResult> {
  const db = deps?.db ?? prisma;
  const current = await db.shop.findUnique({ where: { id } });
  if (!current) {
    return {
      ok: false,
      message: "Không tìm thấy quán.",
      fieldErrors: {},
    };
  }

  try {
    // Gọi như phương thức (giữ `this`): tách `$transaction` khỏi prisma sẽ làm Prisma ném lỗi.
    const lockInTx = async (tx: ShopLockTx) => {
      const updated = await tx.shop.update({
        where: { id },
        data: { isLocked },
      });
      let ids: string[] = [];
      if (isLocked) {
        const open = { shopId: id, status: { in: ["NEW", "COOKING"] as OrderStatus[] } };
        ids = (await tx.order.findMany({ where: open, select: { id: true } })).map((o) => o.id);
        if (ids.length > 0) {
          await tx.order.updateMany({
            where: { ...open, id: { in: ids } },
            data: {
              status: "CANCELLED",
              cancelledBy: "SHOP",
              cancelReason: SHOP_LOCKED_CANCEL_REASON,
              statusChangedBy: "SHOP",
              prevStatus: null,
              statusChangedAt: new Date(),
            },
          });
        }
      }
      return { shop: updated, cancelledIds: ids };
    };
    const txDb: ShopDb = db;
    const { shop, cancelledIds } = txDb.$transaction
      ? await txDb.$transaction(lockInTx)
      : await prisma.$transaction(lockInTx);
    for (const orderId of cancelledIds) publishShopEvent(id, "ORDER_CANCELLED", orderId);
    return { ok: true, shop };
  } catch (err) {
    if (isRecordNotFoundError(err)) {
      return {
        ok: false,
        message: "Không tìm thấy quán.",
        fieldErrors: {},
      };
    }
    throw err;
  }
}
