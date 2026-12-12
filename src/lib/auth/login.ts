import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/lib/db";
import { verifyAgainstDummy, verifyPassword } from "./password";
import {
  checkLoginAllowed,
  normalizeUsername,
  recordLoginFailure,
  recordLoginSuccess,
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
  | { ok: false; reason: "rate_limited"; retryAfterSeconds: number };

/**
 * Checks username + password, applying the failed-login limit. Does not create
 * a session; the caller does that with createSession() on success.
 */
export async function authenticate(
  username: string,
  password: string,
  deps?: LoginDeps,
): Promise<LoginResult> {
  const db = deps?.db ?? defaultDb;
  const rlDeps: RateLimitDeps = { db, now: deps?.now };
  const name = normalizeUsername(username);

  const gate = await checkLoginAllowed(name, rlDeps);
  if (!gate.allowed) {
    return { ok: false, reason: "rate_limited", retryAfterSeconds: gate.retryAfterSeconds };
  }

  const account = name
    ? await db.account.findUnique({ where: { username: name } })
    : null;
  const passwordOk = account
    ? await verifyPassword(password, account.passwordHash)
    : await verifyAgainstDummy(password);

  if (!account || !passwordOk) {
    const after = await recordLoginFailure(name, rlDeps);
    if (!after.allowed) {
      return { ok: false, reason: "rate_limited", retryAfterSeconds: after.retryAfterSeconds };
    }
    return { ok: false, reason: "invalid_credentials" };
  }

  await recordLoginSuccess(name, rlDeps);

  if (account.isLocked) {
    return { ok: false, reason: "account_locked" };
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
