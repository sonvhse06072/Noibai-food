import { Prisma, type DeliveryPoint, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";

export interface DeliveryPointInput {
  name: string;
  description?: string | null;
  sortOrder?: number | string | null;
}

export interface ValidatedDeliveryPointInput {
  name: string;
  description: string | null;
  sortOrder: number | null;
}

export type DeliveryPointFieldName = "name" | "description" | "sortOrder";

export type DeliveryPointFieldErrors = Partial<
  Record<DeliveryPointFieldName, string>
>;

export type DeliveryPointValidationResult =
  | { ok: true; data: ValidatedDeliveryPointInput }
  | { ok: false; message: string; fieldErrors: DeliveryPointFieldErrors };

export type DeliveryPointMutationResult =
  | { ok: true; deliveryPoint: DeliveryPoint }
  | { ok: false; message: string; fieldErrors: DeliveryPointFieldErrors };

export type DeliveryPointMoveResult =
  | { ok: true; moved: boolean }
  | { ok: false; message: string };

export interface DeliveryPointDb {
  deliveryPoint: Pick<
    PrismaClient["deliveryPoint"],
    "findMany" | "findUnique" | "create" | "update"
  >;
}

export interface DeliveryPointServiceDeps {
  db?: DeliveryPointDb;
}

const DELIVERY_POINT_ORDER_BY: Prisma.DeliveryPointOrderByWithRelationInput[] = [
  { sortOrder: "asc" },
  { createdAt: "asc" },
  { name: "asc" },
];

function normalizeOptionalText(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseOptionalSortOrder(
  value: number | string | null | undefined,
): { valid: true; value: number | null } | { valid: false } {
  if (value === undefined || value === null) {
    return { valid: true, value: null };
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) {
      return { valid: true, value: null };
    }
    if (!/^-?\d+$/.test(trimmed)) {
      return { valid: false };
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 9999) {
      return { valid: false };
    }
    return { valid: true, value: parsed };
  }
  if (!Number.isInteger(value) || value < 0 || value > 9999) {
    return { valid: false };
  }
  return { valid: true, value };
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

function isRecordNotFoundError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025"
  );
}

/**
 * Validate raw input for creating or updating a delivery point.
 */
export function validateDeliveryPointInput(
  raw: DeliveryPointInput,
): DeliveryPointValidationResult {
  const fieldErrors: DeliveryPointFieldErrors = {};

  const name = (raw.name ?? "").trim();
  if (!name) {
    fieldErrors.name = "Vui lòng nhập tên điểm giao.";
  } else if (name.length > 120) {
    fieldErrors.name = "Tên điểm giao tối đa 120 ký tự.";
  }

  const description = normalizeOptionalText(raw.description);
  if (description && description.length > 500) {
    fieldErrors.description = "Mô tả tối đa 500 ký tự.";
  }

  const parsedOrder = parseOptionalSortOrder(raw.sortOrder);
  if (!parsedOrder.valid) {
    fieldErrors.sortOrder = "Thứ tự phải là số nguyên từ 0 đến 9999.";
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      message: "Vui lòng kiểm tra lại thông tin điểm giao.",
      fieldErrors,
    };
  }

  return {
    ok: true,
    data: {
      name,
      description,
      sortOrder: parsedOrder.valid ? parsedOrder.value : null,
    },
  };
}

/**
 * List visible (non-hidden) delivery points in display order.
 */
export async function listActiveDeliveryPoints(
  deps?: DeliveryPointServiceDeps,
): Promise<DeliveryPoint[]> {
  const db = deps?.db ?? prisma;
  return db.deliveryPoint.findMany({
    where: { isHidden: false },
    orderBy: DELIVERY_POINT_ORDER_BY,
  });
}

/**
 * List all delivery points (including hidden ones) for admin management.
 */
export async function listAllDeliveryPoints(
  deps?: DeliveryPointServiceDeps,
): Promise<DeliveryPoint[]> {
  const db = deps?.db ?? prisma;
  return db.deliveryPoint.findMany({
    orderBy: DELIVERY_POINT_ORDER_BY,
  });
}

/**
 * Fetch a single delivery point by ID.
 */
export async function getDeliveryPointById(
  id: string,
  deps?: DeliveryPointServiceDeps,
): Promise<DeliveryPoint | null> {
  const trimmed = id.trim();
  if (!trimmed) return null;
  const db = deps?.db ?? prisma;
  return db.deliveryPoint.findUnique({ where: { id: trimmed } });
}

/**
 * Create a new delivery point. When sortOrder is omitted, places it after existing points.
 */
export async function createDeliveryPoint(
  raw: DeliveryPointInput,
  deps?: DeliveryPointServiceDeps,
): Promise<DeliveryPointMutationResult> {
  const validated = validateDeliveryPointInput(raw);
  if (!validated.ok) return validated;

  const db = deps?.db ?? prisma;
  const existing = await db.deliveryPoint.findUnique({
    where: { name: validated.data.name },
  });
  if (existing) {
    return {
      ok: false,
      message: "Tên điểm giao này đã tồn tại.",
      fieldErrors: { name: "Tên điểm giao này đã tồn tại." },
    };
  }

  let sortOrder = validated.data.sortOrder;
  if (sortOrder === null) {
    const all = await db.deliveryPoint.findMany({
      orderBy: [{ sortOrder: "desc" }],
      take: 1,
    });
    sortOrder = all.length > 0 ? all[0].sortOrder + 1 : 1;
  }

  try {
    const deliveryPoint = await db.deliveryPoint.create({
      data: {
        name: validated.data.name,
        description: validated.data.description,
        sortOrder,
      },
    });
    return { ok: true, deliveryPoint };
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return {
        ok: false,
        message: "Tên điểm giao này đã tồn tại.",
        fieldErrors: { name: "Tên điểm giao này đã tồn tại." },
      };
    }
    throw err;
  }
}

/**
 * Update an existing delivery point's name, description, and sortOrder.
 */
export async function updateDeliveryPoint(
  id: string,
  raw: DeliveryPointInput,
  deps?: DeliveryPointServiceDeps,
): Promise<DeliveryPointMutationResult> {
  const validated = validateDeliveryPointInput(raw);
  if (!validated.ok) return validated;

  const trimmedId = id.trim();
  if (!trimmedId) {
    return {
      ok: false,
      message: "Không tìm thấy điểm giao cần sửa.",
      fieldErrors: {},
    };
  }

  const db = deps?.db ?? prisma;
  const current = await db.deliveryPoint.findUnique({
    where: { id: trimmedId },
  });
  if (!current) {
    return {
      ok: false,
      message: "Không tìm thấy điểm giao cần sửa.",
      fieldErrors: {},
    };
  }

  if (validated.data.name !== current.name) {
    const conflict = await db.deliveryPoint.findUnique({
      where: { name: validated.data.name },
    });
    if (conflict && conflict.id !== trimmedId) {
      return {
        ok: false,
        message: "Tên điểm giao này đã tồn tại.",
        fieldErrors: { name: "Tên điểm giao này đã tồn tại." },
      };
    }
  }

  const nextSortOrder = validated.data.sortOrder ?? current.sortOrder;

  try {
    const deliveryPoint = await db.deliveryPoint.update({
      where: { id: trimmedId },
      data: {
        name: validated.data.name,
        description: validated.data.description,
        sortOrder: nextSortOrder,
      },
    });
    return { ok: true, deliveryPoint };
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return {
        ok: false,
        message: "Tên điểm giao này đã tồn tại.",
        fieldErrors: { name: "Tên điểm giao này đã tồn tại." },
      };
    }
    if (isRecordNotFoundError(err)) {
      return {
        ok: false,
        message: "Không tìm thấy điểm giao cần sửa.",
        fieldErrors: {},
      };
    }
    throw err;
  }
}

/**
 * Show or hide a delivery point without deleting historical order references.
 */
export async function setDeliveryPointHidden(
  id: string,
  isHidden: boolean,
  deps?: DeliveryPointServiceDeps,
): Promise<DeliveryPointMutationResult> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    return {
      ok: false,
      message: "Không tìm thấy điểm giao.",
      fieldErrors: {},
    };
  }

  const db = deps?.db ?? prisma;
  try {
    const deliveryPoint = await db.deliveryPoint.update({
      where: { id: trimmedId },
      data: { isHidden },
    });
    return { ok: true, deliveryPoint };
  } catch (err) {
    if (isRecordNotFoundError(err)) {
      return {
        ok: false,
        message: "Không tìm thấy điểm giao.",
        fieldErrors: {},
      };
    }
    throw err;
  }
}

/**
 * Move a delivery point one position up or down in the display order.
 * Reassigns sequential sortOrder values so equal sortOrders still swap cleanly.
 */
export async function moveDeliveryPointOrder(
  id: string,
  direction: "up" | "down",
  deps?: DeliveryPointServiceDeps,
): Promise<DeliveryPointMoveResult> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    return { ok: false, message: "Không tìm thấy điểm giao." };
  }

  const db = deps?.db ?? prisma;
  const points = await db.deliveryPoint.findMany({
    orderBy: DELIVERY_POINT_ORDER_BY,
  });

  const index = points.findIndex((p) => p.id === trimmedId);
  if (index === -1) {
    return { ok: false, message: "Không tìm thấy điểm giao." };
  }

  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= points.length) {
    return { ok: true, moved: false };
  }

  const reordered = [...points];
  const [movedItem] = reordered.splice(index, 1);
  reordered.splice(targetIndex, 0, movedItem);

  for (let i = 0; i < reordered.length; i++) {
    const desiredOrder = i + 1;
    if (reordered[i].sortOrder !== desiredOrder) {
      await db.deliveryPoint.update({
        where: { id: reordered[i].id },
        data: { sortOrder: desiredOrder },
      });
    }
  }

  return { ok: true, moved: true };
}
