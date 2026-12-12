export const DEFAULT_SESSION_COOKIE_NAME = "noibai_session";
/** 7 days, matching SESSION_MAX_AGE in .env.example. */
export const DEFAULT_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

export interface SessionCookieOptions {
  httpOnly: true;
  secure: true;
  sameSite: "lax";
  path: "/";
  maxAge: number;
}

export interface SessionCookie {
  name: string;
  value: string;
  options: SessionCookieOptions;
}

/** Minimal read-only cookie interface (matches NextRequest.cookies and cookies()). */
export interface ReadonlyCookieStore {
  get(name: string): { value: string } | undefined;
}

/** Minimal writable cookie interface (matches NextResponse.cookies and cookies()). */
export interface WritableCookieStore {
  set(name: string, value: string, options: SessionCookieOptions): unknown;
}

/** Minimal subset of Next.js' cookie store supporting both reading and writing. */
export interface CookieStore extends ReadonlyCookieStore, WritableCookieStore {}

export function getSessionCookieName(): string {
  const fromEnv = process.env.SESSION_COOKIE_NAME?.trim();
  return fromEnv ? fromEnv : DEFAULT_SESSION_COOKIE_NAME;
}

export function getSessionMaxAgeSeconds(): number {
  const raw = process.env.SESSION_MAX_AGE;
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_SESSION_MAX_AGE_SECONDS;
}

export function sessionCookieOptions(
  maxAge: number = getSessionMaxAgeSeconds(),
): SessionCookieOptions {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge,
  };
}

export function buildSessionCookie(
  token: string,
  maxAge: number = getSessionMaxAgeSeconds(),
): SessionCookie {
  return {
    name: getSessionCookieName(),
    value: token,
    options: sessionCookieOptions(maxAge),
  };
}

/** Cookie that immediately expires the session cookie in the browser. */
export function buildClearedSessionCookie(): SessionCookie {
  return {
    name: getSessionCookieName(),
    value: "",
    options: sessionCookieOptions(0),
  };
}

export function setSessionCookie(
  store: WritableCookieStore,
  token: string,
  maxAge?: number,
): void {
  const cookie = buildSessionCookie(token, maxAge);
  store.set(cookie.name, cookie.value, cookie.options);
}

export function clearSessionCookie(store: WritableCookieStore): void {
  const cookie = buildClearedSessionCookie();
  store.set(cookie.name, cookie.value, cookie.options);
}

export function readSessionToken(store: ReadonlyCookieStore): string | null {
  const value = store.get(getSessionCookieName())?.value;
  return value ? value : null;
}
