import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/lib/db";
import { createRequestRateLimiter, type RequestRateLimiter } from "@/lib/auth/ratelimit";
import { normalizePhone } from "@/lib/phone";

export const MIN_SUGGEST_DIGITS = 7;
export const MAX_SUGGESTIONS = 5;
export const SUGGEST_LIMIT_PER_MINUTE = 20;

export const RATE_LIMITED_MESSAGE =
  "Bạn tra cứu quá nhanh. Vui lòng thử lại sau ít phút.";

export interface PhoneSuggestion {
  phone: string;
  lastDeliveryPointId: string | null;
  lastDeliveryPointName: string | null;
  lastCustomerName: string | null;
}

export type SuggestResult =
  | { ok: true; suggestions: PhoneSuggestion[] }
  | { ok: false; code: "RATE_LIMITED"; message: string };

export type SuggestDb = Pick<PrismaClient, "knownPhone" | "deliveryPoint">;

export interface SuggestDeps {
  db?: SuggestDb;
  limiter?: RequestRateLimiter;
  ip?: string;
  now?: () => Date;
}

const defaultLimiter = createRequestRateLimiter(SUGGEST_LIMIT_PER_MINUTE);

export async function suggestPhones(
  prefix: string,
  deps: SuggestDeps = {},
): Promise<SuggestResult> {
  const normalized = normalizePhone(prefix);
  if (!/^\d+$/.test(normalized) || normalized.length < MIN_SUGGEST_DIGITS) {
    return { ok: true, suggestions: [] };
  }

  const limiter = deps.limiter ?? defaultLimiter;
  if (!limiter.take(deps.ip ?? "unknown", deps.now?.())) {
    return { ok: false, code: "RATE_LIMITED", message: RATE_LIMITED_MESSAGE };
  }

  const db = deps.db ?? defaultDb;
  const rows = await db.knownPhone.findMany({
    where: { phoneNormalized: { startsWith: normalized } },
    orderBy: [{ lastOrderAt: "desc" }, { phoneNormalized: "asc" }],
    take: MAX_SUGGESTIONS,
    select: {
      phoneNormalized: true,
      lastDeliveryPointId: true,
      lastCustomerName: true,
    },
  });

  const ids = [...new Set(rows.map((r) => r.lastDeliveryPointId).filter((x): x is string => !!x))];
  const points = ids.length
    ? await db.deliveryPoint.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const names = new Map(points.map((p) => [p.id, p.name]));

  return {
    ok: true,
    suggestions: rows.map((r) => ({
      phone: r.phoneNormalized,
      lastDeliveryPointId: r.lastDeliveryPointId,
      lastDeliveryPointName: r.lastDeliveryPointId ? (names.get(r.lastDeliveryPointId) ?? null) : null,
      lastCustomerName: r.lastCustomerName,
    })),
  };
}
