import qrcode from "qrcode-generator";
import sharp from "sharp";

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

const SHOP_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Customer page of a shop (menu + cart, where ordering starts): `<base>/quan/<shopId>`. */
export function shopOrderUrl(shopId: string, baseUrl: string = getAppBaseUrl().url): string {
  if (!SHOP_ID_PATTERN.test(shopId)) throw new Error("Mã quán không hợp lệ");
  return `${baseUrl.replace(/\/+$/, "")}/quan/${shopId}`;
}

/** QR modules (true = dark), error correction level M, automatic version. */
export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const size = qr.getModuleCount();
  return Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (_, col) => qr.isDark(row, col)),
  );
}

export interface QrRenderOptions {
  /** Pixels per module. */
  cellSize?: number;
  /** Quiet zone in modules (the QR standard asks for 4). */
  margin?: number;
}

/** Black-on-white SVG of the QR code (crisp edges, no external resources). */
export function qrSvg(text: string, { cellSize = 10, margin = 4 }: QrRenderOptions = {}): string {
  const matrix = qrMatrix(text);
  const total = (matrix.length + margin * 2) * cellSize;
  let d = "";
  matrix.forEach((row, r) => {
    row.forEach((dark, c) => {
      if (dark) d += `M${(c + margin) * cellSize} ${(r + margin) * cellSize}h${cellSize}v${cellSize}h-${cellSize}z`;
    });
  });
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${total}" ` +
    `viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">` +
    `<rect width="100%" height="100%" fill="#fff"/><path fill="#000" d="${d}"/></svg>`
  );
}

/** PNG of the QR code, rendered locally (no network). */
export async function qrPng(text: string, options?: QrRenderOptions): Promise<Buffer> {
  return sharp(Buffer.from(qrSvg(text, options))).png().toBuffer();
}

/** `data:image/png;base64,...` for an <img> and a download link. */
export async function qrPngDataUrl(text: string, options?: QrRenderOptions): Promise<string> {
  const png = await qrPng(text, options);
  return `data:image/png;base64,${png.toString("base64")}`;
}
