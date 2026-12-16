import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient, Role } from "@prisma/client";
import { db as defaultDb } from "@/lib/db";
import { getSessionMaxAgeSeconds } from "./cookie";

export type SessionDb = Pick<PrismaClient, "session">;

export interface SessionDeps {
  db?: SessionDb;
  now?: () => Date;
}

/** Account fields exposed to callers of the session API (never the password hash). */
export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  shopId: string | null;
}

export interface ValidSession {
  sessionId: string;
  expiresAt: Date;
  user: SessionUser;
}

/** Only refresh lastSeenAt when it is older than this, to avoid a write per request. */
const LAST_SEEN_REFRESH_MS = 5 * 60 * 1000;

/** ADMIN sessions expire after this long without use (shop sessions keep the absolute max age only). */
export const ADMIN_IDLE_MS = 24 * 60 * 60 * 1000;

function resolve(deps: SessionDeps | undefined) {
  return {
    db: deps?.db ?? defaultDb,
    now: deps?.now ?? (() => new Date()),
  };
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Only the SHA-256 of the token is stored, so a DB leak does not leak live cookies. */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export async function createSession(
  accountId: string,
  deps?: SessionDeps & { maxAgeSeconds?: number },
): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
  const { db, now } = resolve(deps);
  const maxAgeSeconds = deps?.maxAgeSeconds ?? getSessionMaxAgeSeconds();
  const token = generateSessionToken();
  const createdAt = now();
  const expiresAt = new Date(createdAt.getTime() + maxAgeSeconds * 1000);
  const session = await db.session.create({
    data: {
      tokenHash: hashSessionToken(token),
      accountId,
      expiresAt,
      createdAt,
      lastSeenAt: createdAt,
    },
  });
  return { token, sessionId: session.id, expiresAt };
}

/**
 * Returns the session for a cookie token, or null. Expired sessions are deleted.
 * If the account or its shop has been locked, every session of that account is deleted.
 */
export async function validateSession(
  token: string | null | undefined,
  deps?: SessionDeps,
): Promise<ValidSession | null> {
  if (!token) return null;
  const { db, now } = resolve(deps);
  const tokenHash = hashSessionToken(token);
  const session = await db.session.findUnique({
    where: { tokenHash },
    include: { account: { include: { shop: { select: { isLocked: true } } } } },
  });
  if (!session) return null;

  const current = now();
  if (session.expiresAt.getTime() <= current.getTime()) {
    await db.session.deleteMany({ where: { id: session.id } });
    return null;
  }

  // A locked account or a locked shop revokes every session of the account.
  // The two flags are independent: locking a shop does not touch Account.isLocked.
  if (session.account.isLocked || session.account.shop?.isLocked) {
    await db.session.deleteMany({ where: { accountId: session.accountId } });
    return null;
  }

  if (
    session.account.role === "ADMIN" &&
    current.getTime() - session.lastSeenAt.getTime() > ADMIN_IDLE_MS
  ) {
    await db.session.deleteMany({ where: { id: session.id } });
    return null;
  }

  if (current.getTime() - session.lastSeenAt.getTime() > LAST_SEEN_REFRESH_MS) {
    await db.session.updateMany({
      where: { id: session.id },
      data: { lastSeenAt: current },
    });
  }

  const { account } = session;
  return {
    sessionId: session.id,
    expiresAt: session.expiresAt,
    user: {
      id: account.id,
      username: account.username,
      displayName: account.displayName,
      role: account.role,
      shopId: account.shopId,
    },
  };
}

export async function deleteSession(
  token: string | null | undefined,
  deps?: SessionDeps,
): Promise<void> {
  if (!token) return;
  const { db } = resolve(deps);
  await db.session.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
}

/** Revoke every session of an account (e.g. when an admin locks it). */
export async function deleteAccountSessions(
  accountId: string,
  deps?: SessionDeps,
): Promise<number> {
  const { db } = resolve(deps);
  const result = await db.session.deleteMany({ where: { accountId } });
  return result.count;
}
