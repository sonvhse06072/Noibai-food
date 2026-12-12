import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/lib/db";

/** Consecutive failed logins for one username before it is blocked. */
export const MAX_FAILED_ATTEMPTS = 5;
/** How long a username stays blocked after reaching MAX_FAILED_ATTEMPTS. */
export const LOCKOUT_MS = 5 * 60 * 1000;
/** Failures older than this no longer count towards the limit. */
export const FAILURE_WINDOW_MS = 15 * 60 * 1000;

export type RateLimitDb = Pick<PrismaClient, "loginAttempt">;

export interface RateLimitDeps {
  db?: RateLimitDb;
  now?: () => Date;
}

export type LoginGate =
  | { allowed: true }
  | { allowed: false; lockedUntil: Date; retryAfterSeconds: number };

function resolve(deps: RateLimitDeps | undefined) {
  return {
    db: deps?.db ?? defaultDb,
    now: deps?.now ?? (() => new Date()),
  };
}

/** Canonical username form: trimmed and lowercased. Store and look up accounts with this. */
export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

/** Alias of normalizeUsername used as the LoginAttempt identifier. */
export const loginIdentifier = normalizeUsername;

function blocked(lockedUntil: Date, now: Date): LoginGate {
  return {
    allowed: false,
    lockedUntil,
    retryAfterSeconds: Math.max(
      1,
      Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000),
    ),
  };
}

/**
 * Call before checking the password. When this returns allowed=false the login
 * must be refused even if the password is correct.
 */
export async function checkLoginAllowed(
  username: string,
  deps?: RateLimitDeps,
): Promise<LoginGate> {
  const { db, now } = resolve(deps);
  const identifier = loginIdentifier(username);
  const current = now();
  const row = await db.loginAttempt.findUnique({ where: { identifier } });
  if (!row?.lockedUntil) return { allowed: true };

  if (row.lockedUntil.getTime() > current.getTime()) {
    return blocked(row.lockedUntil, current);
  }

  // Lockout has expired: start counting again from zero.
  await db.loginAttempt.updateMany({
    where: { identifier, lockedUntil: { lte: current } },
    data: { failedCount: 0, lockedUntil: null },
  });
  return { allowed: true };
}

/** Record a wrong password. Returns the gate state after this failure. */
export async function recordLoginFailure(
  username: string,
  deps?: RateLimitDeps,
): Promise<LoginGate> {
  const { db, now } = resolve(deps);
  const identifier = loginIdentifier(username);
  const current = now();

  const existing = await db.loginAttempt.findUnique({ where: { identifier } });
  const stale =
    existing !== null &&
    ((existing.lastFailedAt !== null &&
      current.getTime() - existing.lastFailedAt.getTime() > FAILURE_WINDOW_MS) ||
      (existing.lockedUntil !== null &&
        existing.lockedUntil.getTime() <= current.getTime()));

  const row = stale
    ? await db.loginAttempt.upsert({
        where: { identifier },
        create: { identifier, failedCount: 1, lastFailedAt: current, lockedUntil: null },
        update: { failedCount: 1, lastFailedAt: current, lockedUntil: null },
      })
    : await db.loginAttempt.upsert({
        where: { identifier },
        create: { identifier, failedCount: 1, lastFailedAt: current },
        update: { failedCount: { increment: 1 }, lastFailedAt: current },
      });

  if (row.lockedUntil && row.lockedUntil.getTime() > current.getTime()) {
    return blocked(row.lockedUntil, current);
  }

  if (row.failedCount >= MAX_FAILED_ATTEMPTS) {
    const lockedUntil = new Date(current.getTime() + LOCKOUT_MS);
    await db.loginAttempt.updateMany({
      where: { identifier, failedCount: { gte: MAX_FAILED_ATTEMPTS } },
      data: { lockedUntil },
    });
    return blocked(lockedUntil, current);
  }

  return { allowed: true };
}

/** A correct login clears the failure counter for that username. */
export async function recordLoginSuccess(
  username: string,
  deps?: RateLimitDeps,
): Promise<void> {
  const { db } = resolve(deps);
  await db.loginAttempt.deleteMany({
    where: { identifier: loginIdentifier(username) },
  });
}
