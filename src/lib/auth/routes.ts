/*
 * Do not import runtime values from "@prisma/client" here: this file is bundled
 * into the edge middleware, where the Prisma client cannot load.
 */
import type { Role } from "@prisma/client";

export const LOGIN_PATH = "/dang-nhap";
export const ADMIN_PATH = "/admin";
export const SELLER_PATH = "/quan";
/** Trang đầu của quán (`/quan` chỉ chuyển tiếp sang đây); đăng nhập đi thẳng, tránh redirect hai bước. */
export const SELLER_HOME_PATH = "/quan/mon";

/** Where a signed-in account of this role lands (and is sent back to when it strays). */
export function homePathForRole(role: Role): string {
  return role === "ADMIN" ? ADMIN_PATH : SELLER_HOME_PATH;
}

/**
 * Public customer pages of one shop: `/quan/<shopId>` and its order screen
 * `/quan/<shopId>/dat-don`. Shop ids are cuids
 * (lowercase letters/digits, 25 chars, start with "c"), which never clash with
 * the seller's own routes under /quan (Vietnamese slugs such as "mon", "don").
 */
const CUSTOMER_SHOP_PATH = /^\/quan\/c[a-z0-9]{20,40}(?:\/dat-don)?\/?$/;

export function isCustomerShopPath(pathname: string): boolean {
  return CUSTOMER_SHOP_PATH.test(pathname);
}

/** Section of the site that needs a given role, or null for public paths. */
export function requiredRoleForPath(pathname: string): Role | null {
  if (isCustomerShopPath(pathname)) return null;
  const isUnder = (base: string) =>
    pathname === base || pathname.startsWith(`${base}/`);
  if (isUnder(ADMIN_PATH)) return "ADMIN";
  if (isUnder(SELLER_PATH)) return "SELLER";
  return null;
}

/** Vietnamese message for the "blocked for a while" state, e.g. "5 phút". */
export function formatRetryAfter(seconds: number): string {
  const safe = Math.max(1, Math.ceil(seconds));
  if (safe < 60) return `${safe} giây`;
  return `${Math.ceil(safe / 60)} phút`;
}
