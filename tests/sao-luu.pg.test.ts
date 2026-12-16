import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * scripts/sao-luu.sh + scripts/khoi-phuc.sh trên Postgres thật: sao lưu một DB tạm có dữ liệu,
 * khôi phục vào một DB tạm khác, so số đơn và số ảnh; kiểm tra giữ N bản và thông báo lỗi.
 * Bỏ qua khi không có DATABASE_URL hoặc máy không có pg_dump/pg_restore/psql.
 */
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const has = (bin: string) => spawnSync("sh", ["-c", `command -v ${bin}`]).status === 0;
const canRun =
  Boolean(process.env.DATABASE_URL) && ["bash", "pg_dump", "pg_restore", "psql", "tar"].every(has);

/** Bỏ ?schema=... (libpq không hiểu) và đổi tên DB trong chuỗi kết nối. */
function urlFor(dbName: string): string {
  const u = new URL(process.env.DATABASE_URL!);
  u.search = "";
  u.pathname = `/${dbName}`;
  return u.toString();
}

function psql(url: string, sql: string): string {
  return execFileSync("psql", [url, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-c", sql], {
    encoding: "utf8",
  }).trim();
}

function runScript(name: string, args: string[], env: Record<string, string>) {
  const res = spawnSync("bash", [path.join(repoRoot, "scripts", name), ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 60_000,
  });
  return { status: res.status, out: `${res.stdout}\n${res.stderr}` };
}

function listFiles(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = path.join(entry.parentPath, entry.name);
    out[path.relative(dir, full)] = fs.readFileSync(full).toString("base64");
  }
  return out;
}

describe.skipIf(!canRun)("sao lưu và khôi phục (scripts/sao-luu.sh, scripts/khoi-phuc.sh)", () => {
  const tag = randomBytes(4).toString("hex");
  const srcDb = `sl_nguon_${tag}`;
  const dstDb = `sl_dich_${tag}`;
  const adminUrl = () => urlFor("postgres");
  let tmp = "";
  let srcUrl = "";
  let dstUrl = "";
  let uploads = "";
  let backups = "";

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sao-luu-"));
    uploads = path.join(tmp, "uploads");
    backups = path.join(tmp, "backups");
    srcUrl = urlFor(srcDb);
    dstUrl = urlFor(dstDb);
    psql(adminUrl(), `CREATE DATABASE "${srcDb}"`);
    psql(adminUrl(), `CREATE DATABASE "${dstDb}"`);

    execFileSync(path.join(repoRoot, "node_modules", ".bin", "prisma"), ["migrate", "deploy"], {
      cwd: repoRoot,
      stdio: "inherit",
      env: { ...process.env, DATABASE_URL: `${srcUrl}?schema=public` },
      timeout: 120_000,
    });
    psql(
      srcUrl,
      `INSERT INTO "Shop" (id, slug, name, "updatedAt") VALUES ('shop1', 'shop1', 'Quán', now());
       INSERT INTO "DeliveryPoint" (id, name, "updatedAt") VALUES ('dp1', 'Cổng A', now());
       INSERT INTO "ShopMeal" (id, "shopId", "serviceDate", "mealType", "openAt", "closeAt", "updatedAt")
         VALUES ('sm1', 'shop1', '2026-12-16', 'LUNCH', now(), now(), now());
       INSERT INTO "Order" (id, code, "shopId", "shopMealId", "deliveryPointId", "phoneNormalized", "totalVnd", "updatedAt")
         SELECT 'o' || g, 'C' || g, 'shop1', 'sm1', 'dp1', '0900000000', 1000 * g, now()
         FROM generate_series(1, 5) g;`,
    );

    fs.mkdirSync(path.join(uploads, "con"), { recursive: true });
    fs.writeFileSync(path.join(uploads, "a.webp"), randomBytes(64));
    fs.writeFileSync(path.join(uploads, "b.webp"), randomBytes(64));
    fs.writeFileSync(path.join(uploads, "con", "c.webp"), randomBytes(64));
  }, 150_000);

  afterAll(() => {
    for (const db of [srcDb, dstDb]) {
      try {
        psql(adminUrl(), `DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
      } catch {
        // dọn dẹp cố gắng hết sức
      }
    }
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  const baseEnv = () => ({
    DATABASE_URL: `${srcUrl}?schema=public`,
    UPLOAD_DIR: uploads,
    SAO_LUU_DIR: backups,
  });

  it("giữ đúng N bản gần nhất; khôi phục vào DB tạm cho cùng số đơn và số ảnh", () => {
    for (let i = 0; i < 3; i++) {
      const res = runScript("sao-luu.sh", ["--giu", "2"], baseEnv());
      expect(res.status, res.out).toBe(0);
      expect(res.out).toContain("Đã sao lưu: 5 đơn, 3 ảnh.");
    }

    const files = fs.readdirSync(backups).sort();
    expect(files).toHaveLength(4);
    const stamps = [...new Set(files.map((f) => f.match(/^noibai-(\d{8}-\d{6})/)![1]))];
    expect(stamps).toHaveLength(2);
    for (const s of stamps) {
      expect(files).toContain(`noibai-${s}.dump`);
      expect(files).toContain(`noibai-${s}-anh.tar.gz`);
    }

    // Thêm dữ liệu sau bản sao lưu cuối để chắc chắn khôi phục lấy từ tệp, không phải từ DB nguồn.
    psql(
      srcUrl,
      `INSERT INTO "Order" (id, code, "shopId", "shopMealId", "deliveryPointId", "phoneNormalized", "totalVnd", "updatedAt")
       VALUES ('o-sau', 'CSAU', 'shop1', 'sm1', 'dp1', '0900000000', 1, now())`,
    );
    const restoredUploads = path.join(tmp, "uploads-khoi-phuc");
    fs.mkdirSync(restoredUploads);
    fs.writeFileSync(path.join(restoredUploads, "cu.webp"), "ảnh cũ phải bị xóa");

    const res = runScript("khoi-phuc.sh", ["--yes"], {
      ...baseEnv(),
      DATABASE_URL: `${dstUrl}?schema=public`,
      UPLOAD_DIR: restoredUploads,
    });
    expect(res.status, res.out).toBe(0);
    expect(res.out).toContain("Đã khôi phục: 5 đơn, 3 ảnh.");

    expect(psql(dstUrl, `SELECT count(*) FROM "Order"`)).toBe("5");
    expect(psql(srcUrl, `SELECT count(*) FROM "Order"`)).toBe("6");
    expect(listFiles(restoredUploads)).toEqual(listFiles(uploads));

    // Khôi phục lần nữa (DB đích đã có bảng) vẫn thành công và không nhân đôi dữ liệu.
    const again = runScript("khoi-phuc.sh", ["--yes", `noibai-${stamps[1]}`], {
      ...baseEnv(),
      DATABASE_URL: `${dstUrl}?schema=public`,
      UPLOAD_DIR: restoredUploads,
    });
    expect(again.status, again.out).toBe(0);
    expect(psql(dstUrl, `SELECT count(*) FROM "Order"`)).toBe("5");
  }, 120_000);

  it("báo lỗi rõ khi thiếu pg_dump", () => {
    const res = runScript("sao-luu.sh", [], {
      ...baseEnv(),
      SAO_LUU_DIR: path.join(tmp, "khong-dung"),
      PG_DUMP: "/khong/co/pg_dump",
    });
    expect(res.status).not.toBe(0);
    expect(res.out).toContain("Không tìm thấy pg_dump");
    expect(fs.existsSync(path.join(tmp, "khong-dung"))).toBe(false);
  });

  it("báo lỗi rõ khi không kết nối được cơ sở dữ liệu", () => {
    const res = runScript("sao-luu.sh", [], {
      ...baseEnv(),
      SAO_LUU_DIR: path.join(tmp, "khong-dung"),
      DATABASE_URL: "postgresql://noibai:sai@127.0.0.1:1/noibai_food?schema=public",
      PGCONNECT_TIMEOUT: "3",
    });
    expect(res.status).not.toBe(0);
    expect(res.out).toContain("Không kết nối được cơ sở dữ liệu");
    expect(res.out).toContain("noibai:***@127.0.0.1:1");
    expect(res.out).not.toContain(":sai@");
  });

  it("khôi phục báo lỗi khi thiếu một trong hai tệp", () => {
    const only = path.join(tmp, "chi-co-dump");
    fs.mkdirSync(only);
    const dump = fs.readdirSync(backups).find((f) => f.endsWith(".dump"))!;
    fs.copyFileSync(path.join(backups, dump), path.join(only, dump));
    const res = runScript("khoi-phuc.sh", ["--yes"], {
      ...baseEnv(),
      SAO_LUU_DIR: only,
      DATABASE_URL: `${dstUrl}?schema=public`,
    });
    expect(res.status).not.toBe(0);
    expect(res.out).toContain("Thiếu tệp ảnh");
  });
});
