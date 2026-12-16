import { randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

/** Largest accepted upload, in bytes (5 MB). */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** Longest side of a stored image, in pixels. */
export const MAX_IMAGE_EDGE = 1024;
/** Refuse decoding images larger than this many pixels (decompression bombs). */
const MAX_INPUT_PIXELS = 50_000_000;

export type ImageKind = "jpeg" | "png" | "webp";

const EXTENSIONS: Readonly<Record<ImageKind, string>> = {
  jpeg: "jpg",
  png: "png",
  webp: "webp",
};

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

/** Stored file names: 32 random hex characters + a known extension. */
export const UPLOAD_NAME_PATTERN = /^[a-f0-9]{32}\.(jpg|png|webp)$/;

export type UploadErrorCode =
  | "khong-co-file"
  | "qua-lon"
  | "sai-dinh-dang"
  | "loi-xu-ly"
  | "loi-luu";

export const UPLOAD_ERROR_MESSAGES: Readonly<Record<UploadErrorCode, string>> =
  {
    "khong-co-file": "Vui lòng chọn một ảnh.",
    "qua-lon": "Ảnh quá lớn, tối đa 5 MB.",
    "sai-dinh-dang": "Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP.",
    "loi-xu-ly": "Không đọc được ảnh, vui lòng thử ảnh khác.",
    "loi-luu": "Không lưu được ảnh, vui lòng thử lại.",
  };

export type UploadResult =
  | { ok: true; name: string; width: number; height: number; bytes: number }
  | { ok: false; code: UploadErrorCode; message: string };

function fail(code: UploadErrorCode): UploadResult {
  return { ok: false, code, message: UPLOAD_ERROR_MESSAGES[code] };
}

/** Upload directory: `UPLOAD_DIR` env, default `./uploads`, as an absolute path. */
export function getUploadDir(): string {
  const configured = process.env.UPLOAD_DIR?.trim();
  return path.resolve(configured ? configured : "./uploads");
}

/** Detects the image type from its first bytes; the file name is never trusted. */
export function detectImageKind(bytes: Uint8Array): ImageKind | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "jpeg";
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= png.length && png.every((b, i) => bytes[i] === b)) {
    return "png";
  }
  const ascii = (start: number, end: number) =>
    String.fromCharCode(...bytes.subarray(start, end));
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") {
    return "webp";
  }
  return null;
}

/** Why storing failed (errno code, syscall), never the image bytes. */
function logSaveError(step: "mkdir" | "write", error: unknown): void {
  const e = (typeof error === "object" && error !== null ? error : {}) as NodeJS.ErrnoException;
  console.error("upload: không lưu được ảnh", {
    step,
    name: typeof e.name === "string" ? e.name : typeof error,
    code: typeof e.code === "string" ? e.code : undefined,
    syscall: typeof e.syscall === "string" ? e.syscall : undefined,
  });
}

function randomName(kind: ImageKind): string {
  return `${randomBytes(16).toString("hex")}.${EXTENSIONS[kind]}`;
}

async function processImage(
  input: Buffer,
  kind: ImageKind,
): Promise<{ data: Buffer; width: number; height: number } | null> {
  try {
    const image = sharp(input, {
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: "error",
    });
    const meta = await image.metadata();
    if (meta.format !== kind) return null;
    // rotate() applies EXIF orientation; metadata (EXIF/GPS) is dropped on output.
    let pipeline = image.rotate().resize(MAX_IMAGE_EDGE, MAX_IMAGE_EDGE, {
      fit: "inside",
      withoutEnlargement: true,
    });
    if (kind === "jpeg") pipeline = pipeline.jpeg({ quality: 82, mozjpeg: true });
    else if (kind === "png") pipeline = pipeline.png({ compressionLevel: 9 });
    else pipeline = pipeline.webp({ quality: 82 });
    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch {
    return null;
  }
}

/**
 * Validates and stores an uploaded image: at most 5 MB, JPEG/PNG/WebP detected
 * by content, resized so the longest side is at most 1024 px, saved under a
 * random name without ever overwriting an existing file.
 */
export async function saveUploadedImage(
  file: Blob | null | undefined,
  options: { dir?: string } = {},
): Promise<UploadResult> {
  if (!file || typeof file.arrayBuffer !== "function" || file.size === 0) {
    return fail("khong-co-file");
  }
  if (file.size > MAX_UPLOAD_BYTES) return fail("qua-lon");

  const input = Buffer.from(await file.arrayBuffer());
  if (input.length > MAX_UPLOAD_BYTES) return fail("qua-lon");

  const kind = detectImageKind(input);
  if (!kind) return fail("sai-dinh-dang");

  const processed = await processImage(input, kind);
  if (!processed) return fail("loi-xu-ly");

  const dir = options.dir ? path.resolve(options.dir) : getUploadDir();
  try {
    await mkdir(dir, { recursive: true });
  } catch (error) {
    logSaveError("mkdir", error);
    return fail("loi-luu");
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const name = randomName(kind);
    try {
      await writeFile(path.join(dir, name), processed.data, { flag: "wx" });
      return {
        ok: true,
        name,
        width: processed.width,
        height: processed.height,
        bytes: processed.data.length,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        logSaveError("write", error);
        return fail("loi-luu");
      }
    }
  }
  console.error("upload: không lưu được ảnh", { step: "write", code: "EEXIST", attempts: 5 });
  return fail("loi-luu");
}

/**
 * Reads a stored image by name. Returns null (→ 404) unless the name matches
 * the random-name pattern and resolves to a regular file inside the upload dir.
 */
export async function readUploadedImage(
  name: string,
  options: { dir?: string } = {},
): Promise<{ data: Buffer; contentType: string } | null> {
  if (typeof name !== "string" || !UPLOAD_NAME_PATTERN.test(name)) return null;
  const dir = options.dir ? path.resolve(options.dir) : getUploadDir();
  const filePath = path.resolve(dir, name);
  if (path.dirname(filePath) !== dir) return null;
  try {
    const stats = await lstat(filePath);
    if (!stats.isFile()) return null;
    const data = await readFile(filePath);
    const ext = name.slice(name.lastIndexOf(".") + 1);
    return { data, contentType: CONTENT_TYPES[ext] };
  } catch {
    return null;
  }
}
