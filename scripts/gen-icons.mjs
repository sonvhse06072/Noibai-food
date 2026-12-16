#!/usr/bin/env node
// Sinh lại icon PNG từ public/icons/icon.svg bằng sharp (WO #220).
// Chạy: node scripts/gen-icons.mjs
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const svg = await readFile(path.join(root, "public/icons/icon.svg"));
const BG = "#b45309"; // = THEME_COLOR (src/lib/app-info.ts)

async function render(size, out) {
  await sharp(svg, { density: 72 * (size / 512) * 4 })
    .resize(size, size)
    .png()
    .toFile(path.join(root, out));
  console.log(out, `${size}x${size}`);
}

await render(192, "public/icons/icon-192.png");
await render(512, "public/icons/icon-512.png");
await render(180, "src/app/apple-icon.png");

// Maskable: logo thu nhỏ ~80% đặt giữa nền THEME_COLOR đầy khung (vùng an toàn).
const inner = Math.round(512 * 0.8);
const logo = await sharp(svg, { density: 72 * (inner / 512) * 4 }).resize(inner, inner).png().toBuffer();
await sharp({ create: { width: 512, height: 512, channels: 4, background: BG } })
  .composite([{ input: logo, gravity: "center" }])
  .png()
  .toFile(path.join(root, "public/icons/icon-maskable-512.png"));
console.log("public/icons/icon-maskable-512.png 512x512");
