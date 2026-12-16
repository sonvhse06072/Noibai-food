import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/lib/db";
import { verifyAgainstDummy, verifyPassword } from "./password";
import {
  loginFailureGate,
  normalizeUsername,
  pruneLoginAttempts,
  releaseLoginAttempt,
  reserveLoginAttempt,
  type RateLimitDeps,
} from "./ratelimit";
import type { SessionUser } from "./session";

export { normalizeUsername };

export type LoginDb = Pick<PrismaClient, "account" | "loginAttempt">;

export interface LoginDeps {
  db?: LoginDb;
  now?: () => Date;
}

export type LoginResult =
  | { ok: true; user: SessionUser }
  | { ok: false; reason: "invalid_credentials" }
  | { ok: false; reason: "account_locked" }
  | { ok: false; reason: "shop_locked" }
  | { ok: false; reason: "rate_limited"; retryAfterSeconds: number };

/**
 * Checks username + password, applying the failed-login limits (per address,
 * per username+address and per username; see ratelimit.ts). `ip` is the client
 * key from clientIp(). Does not create a session; the caller does that with
 * createSession() on success.
 */
export async function authenticate(
  username: string,
  password: string,
  ip: string,
  deps?: LoginDeps,
): Promise<LoginResult> {
  const db = deps?.db ?? defaultDb;
  const rlDeps: RateLimitDeps = { db, now: deps?.now };
  const name = normalizeUsername(username);

  await pruneLoginAttempts(rlDeps);

  // The attempt is counted before the password is compared, so parallel
  // requests cannot get more comparisons than the limit allows.
  const gate = await reserveLoginAttempt(name, ip, rlDeps);
  if (!gate.allowed) {
    return { ok: false, reason: "rate_limited", retryAfterSeconds: gate.retryAfterSeconds };
  }

  const account = name
    ? await db.account.findUnique({
        where: { username: name },
        include: { shop: { select: { isLocked: true } } },
      })
    : null;
  const passwordOk = account
    ? await verifyPassword(password, account.passwordHash)
    : await verifyAgainstDummy(password);

  if (!account || !passwordOk) {
    const after = loginFailureGate(gate.reservation, rlDeps);
    if (!after.allowed) {
      return { ok: false, reason: "rate_limited", retryAfterSeconds: after.retryAfterSeconds };
    }
    return { ok: false, reason: "invalid_credentials" };
  }

  await releaseLoginAttempt(gate.reservation, rlDeps);

  if (account.isLocked) {
    return { ok: false, reason: "account_locked" };
  }

  // Shop lock is checked only after the right password, so it reveals nothing
  // to someone guessing. Independent of Account.isLocked; ADMIN has no shop.
  if (account.shop?.isLocked) {
    return { ok: false, reason: "shop_locked" };
  }

  return {
    ok: true,
    user: {
      id: account.id,
      username: account.username,
      displayName: account.displayName,
      role: account.role,
      shopId: account.shopId,
    },
  };
}
