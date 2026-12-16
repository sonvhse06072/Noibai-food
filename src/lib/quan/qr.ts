import qrcode from "qrcode-generator";
import sharp from "sharp";

export {
  DEFAULT_APP_BASE_URL,
  getAppBaseUrl,
  isLocalHostname,
  type AppBaseUrl,
} from "@/lib/app-url";
import { getAppBaseUrl } from "@/lib/app-url";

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
