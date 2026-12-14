import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookieName } from "@/lib/auth/cookie";
import { isCustomerShopPath, LOGIN_PATH } from "@/lib/auth/routes";

/**
 * First line of defence: no session cookie means no access to /admin or /quan.
 * The cookie is only checked for presence here (the edge runtime cannot reach
 * the database); the layouts/pages validate the session and the role.
 */
export function middleware(request: NextRequest) {
  // The customer menu page /quan/<shopId> is public.
  if (isCustomerShopPath(request.nextUrl.pathname)) return NextResponse.next();
  const token = request.cookies.get(getSessionCookieName())?.value;
  if (!token) {
    return NextResponse.redirect(new URL(LOGIN_PATH, request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/admin", "/admin/:path*", "/quan", "/quan/:path*"],
};
