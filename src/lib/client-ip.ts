export const DIRECT_CLIENT_KEY = "direct";

export interface HeaderGetter {
  get(name: string): string | null;
}

/**
 * Parse TRUSTED_PROXY_HOPS as a non-negative integer.
 * Defaults to 0 when unset, empty, negative, or non-integer.
 */
export function parseTrustedProxyHops(
  raw: string | undefined = process.env.TRUSTED_PROXY_HOPS,
): number {
  const trimmed = raw?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return 0;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

/**
 * Derive a rate-limit key for the client from incoming request headers.
 *
 * - With 0 trusted proxy hops (default), ignores X-Forwarded-For and X-Real-IP
 *   entirely and returns the fixed key "direct".
 * - With N > 0 trusted proxy hops, takes the entry N positions from the right
 *   of X-Forwarded-For (the address observed by the outermost trusted proxy),
 *   so client-spoofed left-most entries cannot change the key. Falls back to
 *   "direct" when fewer than N entries are present.
 */
export function clientIp(
  headers: HeaderGetter,
  trustedHops?: number,
): string {
  const hops =
    trustedHops === undefined
      ? parseTrustedProxyHops()
      : Number.isInteger(trustedHops) && trustedHops > 0
        ? trustedHops
        : 0;

  if (hops === 0) {
    return DIRECT_CLIENT_KEY;
  }

  const xff = headers.get("x-forwarded-for");
  if (!xff) {
    return DIRECT_CLIENT_KEY;
  }

  const entries = xff
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  if (entries.length < hops) {
    return DIRECT_CLIENT_KEY;
  }

  return entries[entries.length - hops];
}

/**
 * Vietnamese startup warning when running in production without a trusted
 * proxy hop configured; returns null when no warning is needed.
 */
export function trustedProxyWarning(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  rawHops: string | undefined = process.env.TRUSTED_PROXY_HOPS,
): string | null {
  if (nodeEnv !== "production") return null;
  if (parseTrustedProxyHops(rawHops) > 0) return null;
  return "[cảnh báo] TRUSTED_PROXY_HOPS đang là 0 trong môi trường production: mọi khách dùng chung một hạn mức giới hạn lượt. Nếu ứng dụng đứng sau reverse proxy (Caddy/Nginx), hãy đặt TRUSTED_PROXY_HOPS bằng số proxy tin cậy.";
}

export function warnIfTrustedProxyMissing(): void {
  const message = trustedProxyWarning();
  if (message) console.warn(message);
}
