import { redirect } from "next/navigation";
import type { Role } from "@prisma/client";
import { AuthError, requireSession } from "./guards";
import { homePathForRole, LOGIN_PATH } from "./routes";
import type { ValidSession } from "./session";

/** The signed-in, non-locked account for this request, or null. */
export async function getCurrentSession(): Promise<ValidSession | null> {
  try {
    return await requireSession();
  } catch (err) {
    if (err instanceof AuthError) return null;
    throw err;
  }
}

/**
 * For server components/layouts: send visitors without a valid session to the
 * login page and accounts of another role to their own home. A locked account
 * has its sessions deleted by validateSession, so it is signed out here.
 */
export async function requireRolePage(role: Role): Promise<ValidSession> {
  const session = await getCurrentSession();
  if (!session) redirect(LOGIN_PATH);
  if (session.user.role !== role) redirect(homePathForRole(session.user.role));
  return session;
}
