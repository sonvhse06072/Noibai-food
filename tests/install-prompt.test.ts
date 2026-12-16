import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";
import {
  INSTALL_DISMISS_MS,
  isInstallDismissed,
  isIosSafari,
} from "@/lib/install-prompt";

const root = path.join(__dirname, "..");

describe("manifest và icon (WO #220)", () => {
  it("có icon 192, 512, maskable 512 và svg", () => {
    const icons = manifest().icons ?? [];
    expect(icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }),
        expect.objectContaining({ src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }),
        expect.objectContaining({
          src: "/icons/icon-maskable-512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "maskable",
        }),
        expect.objectContaining({ src: "/icons/icon.svg", type: "image/svg+xml" }),
      ]),
    );
  });

  it.each([
    ["public/icons/icon-192.png", 192],
    ["public/icons/icon-512.png", 512],
    ["public/icons/icon-maskable-512.png", 512],
    ["src/app/apple-icon.png", 180],
  ])("%s là PNG %i×%i", async (file, size) => {
    const meta = await sharp(path.join(root, file)).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(size);
    expect(meta.height).toBe(size);
  });

  it("maskable: góc ảnh là nền THEME_COLOR đầy khung", async () => {
    const { data, info } = await sharp(path.join(root, "public/icons/icon-maskable-512.png"))
      .raw()
      .toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) => {
      const i = (y * info.width + x) * info.channels;
      return [data[i], data[i + 1], data[i + 2], data[i + 3]];
    };
    for (const [x, y] of [[0, 0], [511, 0], [0, 511], [511, 511]]) {
      expect(px(x, y)).toEqual([0xb4, 0x53, 0x09, 255]);
    }
  });

  it("logo mới: icon.svg ở public và src/app giống nhau, không còn chữ NB", () => {
    const a = readFileSync(path.join(root, "public/icons/icon.svg"), "utf8");
    const b = readFileSync(path.join(root, "src/app/icon.svg"), "utf8");
    expect(a).toBe(b);
    expect(a).toContain('fill="#b45309"');
    expect(a).not.toContain("M110 360V152");
  });
});

describe("isInstallDismissed", () => {
  const now = 1_800_000_000_000;
  it("chưa bấm hoặc giá trị hỏng thì chưa ẩn", () => {
    expect(isInstallDismissed(null, now)).toBe(false);
    expect(isInstallDismissed("abc", now)).toBe(false);
  });
  it("ẩn trong 14 ngày, hết 14 ngày thì hiện lại", () => {
    expect(isInstallDismissed(String(now - 1000), now)).toBe(true);
    expect(isInstallDismissed(String(now - INSTALL_DISMISS_MS + 1), now)).toBe(true);
    expect(isInstallDismissed(String(now - INSTALL_DISMISS_MS), now)).toBe(false);
  });
});

describe("isIosSafari", () => {
  const iphoneSafari =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
  it("nhận Safari iPhone và iPad (userAgent kiểu Mac + cảm ứng)", () => {
    expect(isIosSafari(iphoneSafari)).toBe(true);
    const ipad =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
    expect(isIosSafari(ipad, 5)).toBe(true);
    expect(isIosSafari(ipad, 0)).toBe(false);
  });
  it("không nhận Chrome iOS, Android", () => {
    expect(
      isIosSafari(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe(false);
    expect(
      isIosSafari(
        "Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36",
      ),
    ).toBe(false);
  });
});
