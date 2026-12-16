/** Used when APP_BASE_URL is missing or invalid (local development only). */
export const DEFAULT_APP_BASE_URL = "http://localhost:3000";

export interface AppBaseUrl {
  /** Origin (+ optional path prefix) without a trailing slash. */
  url: string;
  /** False when APP_BASE_URL was missing/invalid and the default is used. */
  configured: boolean;
  /**
   * True when the address only works on the server machine itself (localhost,
   * 127.x.x.x, ::1, 0.0.0.0): a printed QR with it cannot be opened from a phone.
   */
  isLocal: boolean;
}

const LOCAL_HOSTNAMES = new Set(["localhost", "[::1]", "0.0.0.0"]);

/** Hostname as given by `URL#hostname` (IPv6 in brackets, lowercase). */
export function isLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return (
    LOCAL_HOSTNAMES.has(host) ||
    host.endsWith(".localhost") ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

/**
 * Public address of the app, read from APP_BASE_URL (e.g. "http://192.168.1.10:3000").
 * Only http/https without query or fragment is accepted; a trailing slash is dropped.
 */
export function getAppBaseUrl(
  env: Record<string, string | undefined> = process.env,
): AppBaseUrl {
  const raw = env.APP_BASE_URL?.trim();
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        !parsed.search &&
        !parsed.hash &&
        !parsed.username &&
        !parsed.password
      ) {
        return {
          url: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, ""),
          configured: true,
          isLocal: isLocalHostname(parsed.hostname),
        };
      }
    } catch {
      // fall through to the default
    }
  }
  return { url: DEFAULT_APP_BASE_URL, configured: false, isLocal: true };
}
