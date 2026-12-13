import { Prisma, type DeliveryPoint, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";

export const MIN_SORT_ORDER = 0;
export const MAX_SORT_ORDER = 9999;

export type DeliveryPointErrorCode =
  | "khong-tim-thay"
  | "da-thay-doi"
  | "khong-hop-le";

export const DELIVERY_POINT_ERROR_MESSAGES: Readonly<
  Record<DeliveryPointErrorCode, string>
> = {
  "khong-tim-thay": "Không tìm thấy điểm giao.",
  "da-thay-doi": "Danh sách điểm giao vừa thay đổi, vui lòng thử lại.",
  "khong-hop-le": "Yêu cầu không hợp lệ.",
};

export function getDeliveryPointErrorMessage(
  code: string | null | undefined,
): string | null {
  if (!code) return null;
  const trimmed = code.trim();
  if (
    Object.prototype.hasOwnProperty.call(DELIVERY_POINT_ERROR_MESSAGES, trimmed)
  ) {
    return DELIVERY_POINT_ERROR_MESSAGES[trimmed as DeliveryPointErrorCode];
  }
  return null;
}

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
  | {
      ok: false;
      code?: DeliveryPointErrorCode;
      message: string;
      fieldErrors: DeliveryPointFieldErrors;
    };

export type DeliveryPointMoveResult =
  | { ok: true; moved: boolean }
  | { ok: false; code: DeliveryPointErrorCode; message: string };

export interface DeliveryPointTx {
  deliveryPoint: Pick<
    PrismaClient["deliveryPoint"],
    "findMany" | "findUnique" | "create" | "update" | "updateMany"
  >;
}

export interface DeliveryPointDb extends DeliveryPointTx {
  $transaction: <T>(fn: (tx: DeliveryPointTx) => Promise<T>) => Promise<T>;
}

export interface DeliveryPointServiceDeps {
  db?: DeliveryPointDb;
}

class ConcurrentModificationError extends Error {
  constructor() {
    super("Concurrent delivery point modification");
  }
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
    if (
      !Number.isInteger(parsed) ||
      parsed < MIN_SORT_ORDER ||
      parsed > MAX_SORT_ORDER
    ) {
      return { valid: false };
    }
    return { valid: true, value: parsed };
  }
  if (
    !Number.isInteger(value) ||
    value < MIN_SORT_ORDER ||
    value > MAX_SORT_ORDER
  ) {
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
    fieldErrors.sortOrder = `Thứ tự phải là số nguyên từ ${MIN_SORT_ORDER} đến ${MAX_SORT_ORDER}.`;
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
 * Create a new delivery point. When sortOrder is omitted, places it after existing points
 * (capped at MAX_SORT_ORDER so untouched edit forms always pass validation).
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
    sortOrder =
      all.length > 0 ? Math.min(all[0].sortOrder + 1, MAX_SORT_ORDER) : 1;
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
      code: "khong-tim-thay",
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
      code: "khong-tim-thay",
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
        code: "khong-tim-thay",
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
      code: "khong-tim-thay",
      message: DELIVERY_POINT_ERROR_MESSAGES["khong-tim-thay"],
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
        code: "khong-tim-thay",
        message: DELIVERY_POINT_ERROR_MESSAGES["khong-tim-thay"],
        fieldErrors: {},
      };
    }
    throw err;
  }
}

/**
 * Atomically move a delivery point one position up or down in the display order.
 * Runs inside an interactive transaction: swaps only the moved point and its neighbour
 * when their sortOrder values differ, and renumbers the list only when they are equal.
 * Uses updateMany so a concurrent delete/change rolls back cleanly instead of throwing P2025.
 */
export async function moveDeliveryPointOrder(
  id: string,
  direction: "up" | "down",
  deps?: DeliveryPointServiceDeps,
): Promise<DeliveryPointMoveResult> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    return {
      ok: false,
      code: "khong-tim-thay",
      message: DELIVERY_POINT_ERROR_MESSAGES["khong-tim-thay"],
    };
  }

  const db: DeliveryPointDb = deps?.db ?? prisma;

  try {
    return await db.$transaction(async (tx) => {
      const points = await tx.deliveryPoint.findMany({
        orderBy: DELIVERY_POINT_ORDER_BY,
      });

      const index = points.findIndex((p) => p.id === trimmedId);
      if (index === -1) {
        return {
          ok: false,
          code: "khong-tim-thay" as const,
          message: DELIVERY_POINT_ERROR_MESSAGES["khong-tim-thay"],
        };
      }

      const targetIndex = direction === "up" ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= points.length) {
        return { ok: true, moved: false };
      }

      const current = points[index];
      const neighbor = points[targetIndex];

      if (current.sortOrder !== neighbor.sortOrder) {
        const res1 = await tx.deliveryPoint.updateMany({
          where: { id: current.id, sortOrder: current.sortOrder },
          data: { sortOrder: neighbor.sortOrder },
        });
        if (res1.count === 0) {
          throw new ConcurrentModificationError();
        }

        const res2 = await tx.deliveryPoint.updateMany({
          where: { id: neighbor.id, sortOrder: neighbor.sortOrder },
          data: { sortOrder: current.sortOrder },
        });
        if (res2.count === 0) {
          throw new ConcurrentModificationError();
        }
      } else {
        const reordered = [...points];
        const [movedItem] = reordered.splice(index, 1);
        reordered.splice(targetIndex, 0, movedItem);

        for (let i = 0; i < reordered.length; i++) {
          const desiredOrder = Math.min(i + 1, MAX_SORT_ORDER);
          if (reordered[i].sortOrder !== desiredOrder) {
            const res = await tx.deliveryPoint.updateMany({
              where: { id: reordered[i].id, sortOrder: reordered[i].sortOrder },
              data: { sortOrder: desiredOrder },
            });
            if (res.count === 0) {
              throw new ConcurrentModificationError();
            }
          }
        }
      }

      return { ok: true, moved: true };
    });
  } catch (err) {
    if (err instanceof ConcurrentModificationError) {
      return {
        ok: false,
        code: "da-thay-doi",
        message: DELIVERY_POINT_ERROR_MESSAGES["da-thay-doi"],
      };
    }
    throw err;
  }
}
