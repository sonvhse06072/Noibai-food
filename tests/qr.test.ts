import jsQR from "jsqr";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_APP_BASE_URL,
  getAppBaseUrl,
  isLocalHostname,
  qrMatrix,
  qrPng,
  qrPngDataUrl,
  qrSvg,
  shopOrderUrl,
} from "@/lib/quan/qr";

async function decodePng(png: Buffer): Promise<string | null> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const result = jsQR(new Uint8ClampedArray(data), info.width, info.height);
  return result?.data ?? null;
}

const SHOP_ID = "cmabc123def456ghi789jkl0";

describe("getAppBaseUrl", () => {
  it("reads APP_BASE_URL and drops the trailing slash", () => {
    expect(getAppBaseUrl({ APP_BASE_URL: "http://192.168.1.10:3000/" })).toEqual({
      url: "http://192.168.1.10:3000",
      configured: true,
      isLocal: false,
    });
    expect(getAppBaseUrl({ APP_BASE_URL: " https://com.example.vn/app/ " }).url).toBe(
      "https://com.example.vn/app",
    );
  });

  it("falls back to the local default when missing or invalid", () => {
    for (const value of [undefined, "", "   ", "khong-phai-url", "ftp://x.vn", "http://x.vn/?a=1", "http://u:p@x.vn", "javascript:alert(1)"]) {
      expect(getAppBaseUrl({ APP_BASE_URL: value })).toEqual({
        url: DEFAULT_APP_BASE_URL,
        configured: false,
        isLocal: true,
      });
    }
  });

  it.each([
    "http://localhost:3000",
    "http://LOCALHOST",
    "http://127.0.0.1:3000",
    "http://127.1.2.3",
    "http://[::1]:3000",
    "http://0.0.0.0:3000",
    "https://app.localhost",
  ])("flags %s as local (QR cannot be opened from a phone)", (value) => {
    const base = getAppBaseUrl({ APP_BASE_URL: value });
    expect(base.configured).toBe(true);
    expect(base.isLocal).toBe(true);
  });

  it.each([
    "http://192.168.1.10:3000",
    "http://10.0.0.5",
    "https://com.example.vn",
    "http://[2001:db8::1]:3000",
    "http://localhost.example.vn",
  ])("does not flag %s as local", (value) => {
    expect(getAppBaseUrl({ APP_BASE_URL: value }).isLocal).toBe(false);
  });
});

describe("isLocalHostname", () => {
  it("matches URL#hostname forms", () => {
    expect(isLocalHostname("localhost")).toBe(true);
    expect(isLocalHostname("localhost.")).toBe(true);
    expect(isLocalHostname("127.0.0.1")).toBe(true);
    expect(isLocalHostname("[::1]")).toBe(true);
    expect(isLocalHostname("0.0.0.0")).toBe(true);
    expect(isLocalHostname("192.168.1.10")).toBe(false);
  });
});

describe("shopOrderUrl", () => {
  it("points at the customer page of the shop", () => {
    expect(shopOrderUrl(SHOP_ID, "http://192.168.1.10:3000")).toBe(
      `http://192.168.1.10:3000/quan/${SHOP_ID}`,
    );
    expect(shopOrderUrl(SHOP_ID, "https://x.vn/app/")).toBe(`https://x.vn/app/quan/${SHOP_ID}`);
  });

  it("rejects ids that are not shop ids", () => {
    for (const id of ["", "../admin", "a b", "x".repeat(65)]) {
      expect(() => shopOrderUrl(id, "http://x.vn")).toThrow();
    }
  });
});

describe("QR rendering", () => {
  const url = `http://192.168.1.10:3000/quan/${SHOP_ID}`;

  it("builds a square matrix", () => {
    const m = qrMatrix(url);
    expect(m.length).toBeGreaterThanOrEqual(21);
    for (const row of m) expect(row).toHaveLength(m.length);
  });

  it("SVG has a white background and the expected size", () => {
    const svg = qrSvg(url, { cellSize: 2, margin: 4 });
    const size = (qrMatrix(url).length + 8) * 2;
    expect(svg).toContain(`width="${size}"`);
    expect(svg).toContain('fill="#fff"');
    expect(svg).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
  });

  it("PNG is a real PNG that decodes back to the URL", async () => {
    const png = await qrPng(url);
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const meta = await sharp(png).metadata();
    expect(meta.format).toBe("png");
    expect(await decodePng(png)).toBe(url);
  });

  it("data URL carries the same PNG", async () => {
    const dataUrl = await qrPngDataUrl(url);
    expect(dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    const png = Buffer.from(dataUrl.slice("data:image/png;base64,".length), "base64");
    expect(await decodePng(png)).toBe(url);
  });
});
