import { Role } from "@prisma/client";
import { readSessionToken, type ReadonlyCookieStore } from "./cookie";
import { validateSession, type SessionDeps, type ValidSession } from "./session";

export class AuthError extends Error {
  constructor(
    public readonly status: 401 | 403,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export interface GuardDeps extends SessionDeps {
  /**
   * Session token to check. When omitted, it is read from the request cookies
   * via next/headers (only works inside a Next.js request scope).
   */
  token?: string | null;
  cookies?: ReadonlyCookieStore;
}

export type SellerSession = ValidSession & {
  user: ValidSession["user"] & { role: "SELLER"; shopId: string };
};

async function resolveToken(deps: GuardDeps | undefined): Promise<string | null> {
  if (deps && "token" in deps) return deps.token ?? null;
  if (deps?.cookies) return readSessionToken(deps.cookies);
  const { cookies } = await import("next/headers");
  return readSessionToken(await cookies());
}

/** Any signed-in account that is not locked and whose shop is not locked; throws AuthError(401) otherwise. */
export async function requireSession(deps?: GuardDeps): Promise<ValidSession> {
  const token = await resolveToken(deps);
  const session = await validateSession(token, deps);
  if (!session) throw new AuthError(401, "Chưa đăng nhập hoặc phiên đã hết hạn");
  return session;
}

export async function requireAdmin(deps?: GuardDeps): Promise<ValidSession> {
  const session = await requireSession(deps);
  if (session.user.role !== Role.ADMIN) {
    throw new AuthError(403, "Chỉ quản trị viên được truy cập");
  }
  return session;
}

/** A seller account that is attached to a shop. */
export async function requireSeller(deps?: GuardDeps): Promise<SellerSession> {
  const session = await requireSession(deps);
  if (session.user.role !== Role.SELLER || !session.user.shopId) {
    throw new AuthError(403, "Chỉ người bán được truy cập");
  }
  return session as SellerSession;
}
