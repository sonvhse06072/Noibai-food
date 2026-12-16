import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { DIRECT_CLIENT_KEY } from "@/lib/client-ip";
import { db as defaultDb } from "@/lib/db";
import { normalizeUsername } from "./username";

export { normalizeUsername };

/**
 * Failed-login limits. Each key is one LoginAttempt row:
 * - `ip:<ip>`            — failures from one client address, any username;
 * - `pair:<user>|<ip>`   — failures for one username from one address;
 * - `user:<user>`        — failures for one username from any address. Its
 *   threshold is high so outsiders cannot keep a real account (admin) locked.
 *
 * When the address is unknown (clientIp() returned DIRECT_CLIENT_KEY, i.e.
 * TRUSTED_PROXY_HOPS=0) every visitor shares that key, so there is no `ip:`
 * key at all: otherwise 20 failures by anyone would lock out everybody. The
 * `pair:` (username + "direct") and `user:` keys still apply.
 *
 * A key counts failures in a fixed window: the first failure opens the window
 * and stores its end in `lockedUntil`; once `failedCount` reaches `max` the key
 * is blocked until `lockedUntil`, then the next attempt starts a new window.
 */
export const LOGIN_LIMITS = {
  ip: { max: 20, windowMs: 15 * 60 * 1000 },
  pair: { max: 5, windowMs: 5 * 60 * 1000 },
  user: { max: 30, windowMs: 15 * 60 * 1000 },
} as const;

export type LoginLimitKind = keyof typeof LOGIN_LIMITS;

/** Wrong passwords for one username from one address before it is blocked. */
export const MAX_FAILED_ATTEMPTS = LOGIN_LIMITS.pair.max;
/** How long the username+address pair stays blocked (counted from the first failure). */
export const LOCKOUT_MS = LOGIN_LIMITS.pair.windowMs;
/** LoginAttempt rows not touched for this long are deleted during logins. */
export const LOGIN_ATTEMPT_RETENTION_MS = 24 * 60 * 60 * 1000;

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

/** Alias of normalizeUsername (the username part of the LoginAttempt keys). */
export const loginIdentifier = normalizeUsername;

const MAX_KEY_PART = 128;

/** Escapes `|` and bounds the length so any typed value fits the unique index. */
function keyPart(value: string): string {
  const encoded = encodeURIComponent(value);
  if (encoded.length <= MAX_KEY_PART) return encoded;
  return `sha256-${createHash("sha256").update(value, "utf8").digest("hex")}`;
}

export interface LoginKeys {
  /** null when the address is unknown (DIRECT_CLIENT_KEY): no per-address limit. */
  ip: string | null;
  pair: string;
  user: string;
}

export function loginKeys(username: string, ip: string): LoginKeys {
  const user = keyPart(loginIdentifier(username));
  const addr = keyPart(ip);
  const ipKey = ip === DIRECT_CLIENT_KEY ? null : `ip:${addr}`;
  return { ip: ipKey, pair: `pair:${user}|${addr}`, user: `user:${user}` };
}

/** Prisma filter for every LoginAttempt row of a username (all addresses). */
export function loginAttemptWhereForUser(username: string): Prisma.LoginAttemptWhereInput {
  const user = keyPart(loginIdentifier(username));
  return {
    OR: [{ identifier: `user:${user}` }, { identifier: { startsWith: `pair:${user}|` } }],
  };
}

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

const RESERVE_ORDER: LoginLimitKind[] = ["pair", "user", "ip"];

type KeyResult = { ok: true; full: boolean; resetsAt: Date } | { ok: false; resetsAt: Date };

/**
 * Takes one slot of a key. Every write is a single conditional UPDATE/INSERT,
 * so concurrent requests can never take more than `max` slots in one window
 * (Postgres re-checks the WHERE after waiting for the row lock).
 */
async function reserveKey(
  db: RateLimitDb,
  identifier: string,
  kind: LoginLimitKind,
  current: Date,
): Promise<KeyResult> {
  const { max, windowMs } = LOGIN_LIMITS[kind];
  const windowEnd = new Date(current.getTime() + windowMs);
  for (let attempt = 0; attempt < 5; attempt++) {
    // Window over (or never started): start a new one with this attempt.
    const restarted = await db.loginAttempt.updateMany({
      where: {
        identifier,
        OR: [{ lockedUntil: null }, { lockedUntil: { lte: current } }],
      },
      data: { failedCount: 1, lastFailedAt: current, lockedUntil: windowEnd, updatedAt: current },
    });
    if (restarted.count > 0) return { ok: true, full: max <= 1, resetsAt: windowEnd };

    // Window open and not full: take one more slot.
    const taken = await db.loginAttempt.updateMany({
      where: { identifier, failedCount: { lt: max }, lockedUntil: { gt: current } },
      data: { failedCount: { increment: 1 }, lastFailedAt: current, updatedAt: current },
    });
    if (taken.count > 0) {
      const row = await db.loginAttempt.findUnique({ where: { identifier } });
      return {
        ok: true,
        full: (row?.failedCount ?? 0) >= max,
        resetsAt: row?.lockedUntil ?? windowEnd,
      };
    }

    const row = await db.loginAttempt.findUnique({ where: { identifier } });
    if (!row) {
      // INSERT ... ON CONFLICT DO NOTHING: losing the race just means retrying.
      const created = await db.loginAttempt.createMany({
        data: {
          identifier,
          failedCount: 1,
          lastFailedAt: current,
          lockedUntil: windowEnd,
          createdAt: current,
          updatedAt: current,
        },
        skipDuplicates: true,
      });
      if (created.count > 0) return { ok: true, full: max <= 1, resetsAt: windowEnd };
      continue;
    }
    if (
      row.failedCount >= max &&
      row.lockedUntil !== null &&
      row.lockedUntil.getTime() > current.getTime()
    ) {
      return { ok: false, resetsAt: row.lockedUntil };
    }
    // The row changed between our statements; try again.
  }
  // Heavy contention on one key: refuse rather than let the attempt through.
  return { ok: false, resetsAt: windowEnd };
}

/** Gives one slot back (never below zero). */
async function releaseKey(db: RateLimitDb, identifier: string, current: Date): Promise<void> {
  await db.loginAttempt.updateMany({
    where: { identifier, failedCount: { gte: 1 } },
    data: { failedCount: { decrement: 1 }, updatedAt: current },
  });
}

export interface LoginReservation {
  keys: LoginKeys;
  /** Latest window end among the keys this attempt filled up (null: none is full). */
  fullUntil: Date | null;
}

export type ReserveResult =
  | { allowed: true; reservation: LoginReservation }
  | Extract<LoginGate, { allowed: false }>;

/**
 * Counts this login attempt as a failure on the ip, pair and user keys BEFORE
 * the password is checked. When any key is already full nothing is counted and
 * the login must be refused, even if the password is right.
 */
export async function reserveLoginAttempt(
  username: string,
  ip: string,
  deps?: RateLimitDeps,
): Promise<ReserveResult> {
  const { db, now } = resolve(deps);
  const current = now();
  const keys = loginKeys(username, ip);
  const taken: string[] = [];
  let fullUntil: Date | null = null;
  for (const kind of RESERVE_ORDER) {
    const identifier = keys[kind];
    if (identifier === null) continue;
    const res = await reserveKey(db, identifier, kind, current);
    if (!res.ok) {
      for (const identifier of taken) await releaseKey(db, identifier, current);
      return blocked(res.resetsAt, current) as Extract<LoginGate, { allowed: false }>;
    }
    taken.push(identifier);
    if (res.full && (fullUntil === null || res.resetsAt > fullUntil)) fullUntil = res.resetsAt;
  }
  return { allowed: true, reservation: { keys, fullUntil } };
}

/**
 * Wrong password: the reserved slots stay counted. Returns whether further
 * attempts are now blocked (this failure filled a key).
 */
export function loginFailureGate(reservation: LoginReservation, deps?: RateLimitDeps): LoginGate {
  if (!reservation.fullUntil) return { allowed: true };
  return blocked(reservation.fullUntil, resolve(deps).now());
}

/**
 * Right password: forget the failures of this username+address pair and give
 * back the slot taken on the ip and user keys.
 */
export async function releaseLoginAttempt(
  reservation: LoginReservation,
  deps?: RateLimitDeps,
): Promise<void> {
  const { db, now } = resolve(deps);
  const current = now();
  await db.loginAttempt.deleteMany({ where: { identifier: reservation.keys.pair } });
  await releaseKey(db, reservation.keys.user, current);
  if (reservation.keys.ip) await releaseKey(db, reservation.keys.ip, current);
}

/** Deletes LoginAttempt rows untouched for more than a day (run during logins, no cron). */
export async function pruneLoginAttempts(deps?: RateLimitDeps): Promise<number> {
  const { db, now } = resolve(deps);
  const cutoff = new Date(now().getTime() - LOGIN_ATTEMPT_RETENTION_MS);
  const res = await db.loginAttempt.deleteMany({ where: { updatedAt: { lt: cutoff } } });
  return res.count;
}

/* ---- Per-key (e.g. per-IP) requests-per-minute limiter ---- */

export const RATE_WINDOW_MS = 60 * 1000;

export interface RequestRateLimiter {
  /** Returns true when the request is allowed (and counts it). */
  take(key: string, now?: Date): boolean;
}

/** In-memory sliding-window limiter. Independent of the login lockout. */
export function createRequestRateLimiter(
  limit: number,
  windowMs: number = RATE_WINDOW_MS,
): RequestRateLimiter {
  const hits = new Map<string, number[]>();
  return {
    take(key, now = new Date()) {
      const t = now.getTime();
      const recent = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(t);
      hits.set(key, recent);
      if (hits.size > 10000) {
        for (const [k, v] of hits) {
          if (v.every((x) => t - x >= windowMs)) hits.delete(k);
        }
      }
      return true;
    },
  };
}
