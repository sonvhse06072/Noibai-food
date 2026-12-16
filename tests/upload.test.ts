import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/uploads/[name]/route";
import {
  MAX_UPLOAD_BYTES,
  UPLOAD_NAME_PATTERN,
  detectImageKind,
  readUploadedImage,
  saveUploadedImage,
} from "@/lib/upload";

async function makeImage(
  format: "jpeg" | "png" | "webp",
  width: number,
  height: number,
): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 80, b: 20 } },
  })
    .toFormat(format)
    .toBuffer();
}

function asFile(data: Buffer | string, name: string, type = "image/jpeg"): File {
  return new File([typeof data === "string" ? data : new Uint8Array(data)], name, {
    type,
  });
}

let dir: string;
let previousEnv: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "noibai-upload-"));
  previousEnv = process.env.UPLOAD_DIR;
  process.env.UPLOAD_DIR = dir;
});

afterEach(async () => {
  if (previousEnv === undefined) delete process.env.UPLOAD_DIR;
  else process.env.UPLOAD_DIR = previousEnv;
  await rm(dir, { recursive: true, force: true });
});

describe("detectImageKind", () => {
  it("recognises JPEG, PNG and WebP by content", async () => {
    expect(detectImageKind(await makeImage("jpeg", 4, 4))).toBe("jpeg");
    expect(detectImageKind(await makeImage("png", 4, 4))).toBe("png");
    expect(detectImageKind(await makeImage("webp", 4, 4))).toBe("webp");
    expect(detectImageKind(Buffer.from("GIF89a......"))).toBeNull();
    expect(detectImageKind(Buffer.alloc(0))).toBeNull();
  });
});

describe("saveUploadedImage", () => {
  it("rejects a non-image even when named .jpg", async () => {
    const result = await saveUploadedImage(
      asFile("<html><script>alert(1)</script></html>", "anh.jpg"),
    );
    expect(result).toEqual({
      ok: false,
      code: "sai-dinh-dang",
      message: "Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP.",
    });
    expect(await readdir(dir)).toEqual([]);
  });

  it("rejects a file that only has image magic bytes", async () => {
    const fake = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.from("not really a jpeg"),
    ]);
    const result = await saveUploadedImage(asFile(fake, "anh.jpg"));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("loi-xu-ly");
    expect(await readdir(dir)).toEqual([]);
  });

  it("rejects images over 24 MP and accepts ones under it", async () => {
    const over = await makeImage("png", 5000, 5000);
    expect(over.length).toBeLessThan(MAX_UPLOAD_BYTES);
    const rejected = await saveUploadedImage(asFile(over, "to.png", "image/png"));
    expect(rejected).toMatchObject({ ok: false, code: "loi-xu-ly" });
    const under = await makeImage("png", 4800, 4900);
    const accepted = await saveUploadedImage(asFile(under, "ok.png", "image/png"));
    expect(accepted.ok).toBe(true);
  });

  it("rejects files larger than 5 MB", async () => {
    const big = Buffer.alloc(MAX_UPLOAD_BYTES + 1);
    big.set([0xff, 0xd8, 0xff], 0);
    const result = await saveUploadedImage(asFile(big, "lon.jpg"));
    expect(result).toEqual({
      ok: false,
      code: "qua-lon",
      message: "Ảnh quá lớn, tối đa 5 MB.",
    });
    expect(await readdir(dir)).toEqual([]);
  });

  it("rejects a missing or empty file", async () => {
    expect(await saveUploadedImage(null)).toMatchObject({ code: "khong-co-file" });
    expect(await saveUploadedImage(asFile("", "rong.jpg"))).toMatchObject({
      code: "khong-co-file",
    });
  });

  it.each([
    ["jpeg", "jpg", 2000, 1500],
    ["png", "png", 800, 3000],
    ["webp", "webp", 1600, 1600],
  ] as const)(
    "stores a valid %s with its longest side at most 1024 px",
    async (format, ext, width, height) => {
      const result = await saveUploadedImage(
        asFile(await makeImage(format, width, height), `x.${ext}`),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.name).toMatch(UPLOAD_NAME_PATTERN);
      expect(result.name.endsWith(`.${ext}`)).toBe(true);
      const stored = await readFile(path.join(dir, result.name));
      const meta = await sharp(stored).metadata();
      expect(meta.format).toBe(format);
      expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(1024);
      expect(result.width).toBe(meta.width);
      expect(result.height).toBe(meta.height);
    },
  );

  it("does not enlarge small images", async () => {
    const result = await saveUploadedImage(
      asFile(await makeImage("png", 120, 80), "nho.png", "image/png"),
    );
    expect(result).toMatchObject({ ok: true, width: 120, height: 80 });
  });

  it("stores the same file twice under two names without overwriting", async () => {
    const data = await makeImage("jpeg", 300, 200);
    const first = await saveUploadedImage(asFile(data, "a.jpg"));
    const firstBytes = first.ok
      ? await readFile(path.join(dir, first.name))
      : null;
    const second = await saveUploadedImage(asFile(data, "a.jpg"));
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.name).not.toBe(second.name);
    expect((await readdir(dir)).sort()).toEqual([first.name, second.name].sort());
    expect(await readFile(path.join(dir, first.name))).toEqual(firstBytes);
  });
});

describe("readUploadedImage", () => {
  it("rejects names that do not match the random-name pattern", async () => {
    await writeFile(path.join(dir, "secret.txt"), "x");
    for (const name of [
      "../etc/passwd",
      "..%2Fetc%2Fpasswd",
      `../${"a".repeat(32)}.jpg`,
      `${"a".repeat(32)}.jpg/../secret.txt`,
      "secret.txt",
      `${"A".repeat(32)}.jpg`,
      `${"a".repeat(32)}.gif`,
      "",
    ]) {
      expect(await readUploadedImage(name)).toBeNull();
    }
  });

  it("does not follow symlinks out of the upload directory", async () => {
    const outside = await mkdtemp(path.join(os.tmpdir(), "noibai-outside-"));
    try {
      const target = path.join(outside, "x.jpg");
      await writeFile(target, await makeImage("jpeg", 4, 4));
      await symlink(target, path.join(dir, `${"b".repeat(32)}.jpg`));
      expect(await readUploadedImage(`${"b".repeat(32)}.jpg`)).toBeNull();
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe("GET /uploads/[name]", () => {
  const call = (name: string) =>
    GET(new Request(`http://localhost/uploads/${encodeURIComponent(name)}`), {
      params: Promise.resolve({ name }),
    });

  it("serves a stored image with the right Content-Type and nosniff", async () => {
    const saved = await saveUploadedImage(
      asFile(await makeImage("webp", 50, 40), "a.webp", "image/webp"),
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const response = await call(saved.name);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const body = Buffer.from(await response.arrayBuffer());
    expect(body).toEqual(await readFile(path.join(dir, saved.name)));
  });

  it("returns 404 for traversal, outside names and missing files", async () => {
    const outsideName = path.basename(dir) + ".jpg";
    for (const name of [
      "../package.json",
      "../../etc/passwd",
      `../${outsideName}`,
      "/etc/passwd",
      `${"c".repeat(32)}.png`,
    ]) {
      const response = await call(name);
      expect(response.status).toBe(404);
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });
});

describe("upload save errors", () => {
  it("logs the cause (errno code, step) without the image bytes", async () => {
    const blocker = path.join(dir, "not-a-dir");
    await writeFile(blocker, "x");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const image = await makeImage("png", 8, 8);
      const result = await saveUploadedImage(asFile(image, "a.png", "image/png"), {
        dir: path.join(blocker, "sub"),
      });
      expect(result).toMatchObject({ ok: false, code: "loi-luu" });
      expect(logged).toHaveBeenCalledOnce();
      const [, fields] = logged.mock.calls[0] as [string, Record<string, unknown>];
      expect(fields).toMatchObject({ step: "mkdir", code: "ENOTDIR" });
      const log = JSON.stringify(logged.mock.calls);
      expect(log.length).toBeLessThan(300);
      expect(log).not.toContain(image.toString("base64").slice(0, 40));
    } finally {
      logged.mockRestore();
    }
  });
});
