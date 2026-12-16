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
 * Bỏ qua chỉ khi không có DATABASE_URL (hoặc thiếu bash/psql/tar). Script tự chọn pg_dump/pg_restore
 * cùng bản chính với server (vd /usr/lib/postgresql/16/bin khi pg_dump trong PATH là bản 18), nên
 * test không tự chọn công cụ hộ script.
 */
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const has = (bin: string) => spawnSync("sh", ["-c", `command -v ${bin}`]).status === 0;
const canRun =
  Boolean(process.env.DATABASE_URL) && ["bash", "psql", "tar"].every(has);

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
  let restoredUploads = "";
  let serverMajor = 0;

  beforeAll(() => {
    serverMajor = Math.floor(Number(psql(urlFor("postgres"), "SHOW server_version_num")) / 10000);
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
      expect(res.out).toContain(`Server Postgres bản ${serverMajor}.`);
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
    restoredUploads = path.join(tmp, "uploads-khoi-phuc");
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

  const stampsIn = (dir: string) =>
    [...new Set(fs.readdirSync(dir).map((f) => f.match(/^noibai-(\d{8}-\d{6})/)?.[1]))]
      .filter(Boolean)
      .sort() as string[];
  const dstEnv = () => ({
    ...baseEnv(),
    DATABASE_URL: `${dstUrl}?schema=public`,
    UPLOAD_DIR: restoredUploads,
    SAO_LUU_GIU: "2",
  });

  it("khôi phục tự sao lưu dữ liệu hiện tại trước; bản đó khôi phục lại được dữ liệu cũ", () => {
    // Dữ liệu "hiện tại" của DB đích khác bản sẽ khôi phục: 6 đơn, thêm 1 ảnh.
    psql(
      dstUrl,
      `INSERT INTO "Order" (id, code, "shopId", "shopMealId", "deliveryPointId", "phoneNormalized", "totalVnd", "updatedAt")
       VALUES ('o-dich', 'CDICH', 'shop1', 'sm1', 'dp1', '0911111111', 1, now())`,
    );
    fs.writeFileSync(path.join(restoredUploads, "moi.webp"), "ảnh chỉ có ở DB đích");
    const truoc = stampsIn(backups);
    expect(truoc.length).toBeGreaterThanOrEqual(2); // đã vượt SAO_LUU_GIU=2
    const target = truoc[1];

    const res = runScript("khoi-phuc.sh", ["--yes", target], dstEnv());
    expect(res.status, res.out).toBe(0);
    const m = res.out.match(/Đã sao lưu trước khi khôi phục: noibai-(\d{8}-\d{6})/);
    expect(m, res.out).not.toBeNull();
    const moi = m![1];

    // Số bản tăng đúng 1, không bản nào (kể cả bản vừa khôi phục) bị xóa theo quy tắc giữ N.
    const sau = stampsIn(backups);
    expect(sau).toEqual([...truoc, moi].sort());
    expect(fs.existsSync(path.join(backups, `noibai-${moi}.dump`))).toBe(true);
    expect(fs.existsSync(path.join(backups, `noibai-${moi}-anh.tar.gz`))).toBe(true);
    for (const f of [`noibai-${moi}.dump`, `noibai-${moi}-anh.tar.gz`]) {
      expect(fs.statSync(path.join(backups, f)).mode & 0o777, f).toBe(0o600);
    }
    expect(psql(dstUrl, `SELECT count(*) FROM "Order"`)).toBe("5");
    expect(fs.existsSync(path.join(restoredUploads, "moi.webp"))).toBe(false);

    // Khôi phục bản tự tạo (bỏ sao lưu trước) đưa dữ liệu cũ quay lại.
    const back = runScript("khoi-phuc.sh", ["--yes", "--khong-sao-luu-truoc", moi], dstEnv());
    expect(back.status, back.out).toBe(0);
    expect(back.out).not.toContain("Đã sao lưu trước khi khôi phục");
    expect(stampsIn(backups)).toEqual(sau);
    expect(psql(dstUrl, `SELECT count(*) FROM "Order"`)).toBe("6");
    expect(psql(dstUrl, `SELECT "phoneNormalized" FROM "Order" WHERE id = 'o-dich'`)).toBe("0911111111");
    expect(fs.readFileSync(path.join(restoredUploads, "moi.webp"), "utf8")).toBe("ảnh chỉ có ở DB đích");
  }, 120_000);

  it("sao lưu trước không thành công thì dừng, không khôi phục", () => {
    const truoc = stampsIn(backups);
    const fakeDump = path.join(tmp, "pg_dump-hong");
    // Báo đúng bản server để qua bước kiểm tra phiên bản, rồi lỗi khi thật sự sao lưu.
    fs.writeFileSync(
      fakeDump,
      `#!/bin/sh\nif [ "$1" = --version ]; then echo "pg_dump (PostgreSQL) ${serverMajor}.0"; exit 0; fi\necho 'pg_dump giả: lỗi' >&2\nexit 1\n`,
      { mode: 0o755 },
    );

    const res = runScript("khoi-phuc.sh", ["--yes", truoc[0]], { ...dstEnv(), PG_DUMP: fakeDump });
    expect(res.status).not.toBe(0);
    expect(res.out).toContain("Sao lưu dữ liệu hiện tại không thành công nên KHÔNG khôi phục");
    expect(fs.readdirSync(backups).filter((f) => f.endsWith(".part"))).toEqual([]);
    expect(stampsIn(backups)).toEqual(truoc);
    expect(psql(dstUrl, `SELECT count(*) FROM "Order"`)).toBe("6");
    expect(fs.existsSync(path.join(restoredUploads, "moi.webp"))).toBe(true);
  });

  it("thư mục sao lưu quyền 700, tệp .dump và -anh.tar.gz quyền 600", () => {
    const dir = path.join(tmp, "quyen");
    fs.mkdirSync(dir, { mode: 0o755 });
    fs.chmodSync(dir, 0o755);
    const res = runScript("sao-luu.sh", [], { ...baseEnv(), SAO_LUU_DIR: dir });
    expect(res.status, res.out).toBe(0);
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    const files = fs.readdirSync(dir);
    expect(files).toHaveLength(2);
    for (const f of files) {
      expect(fs.statSync(path.join(dir, f)).mode & 0o777, f).toBe(0o600);
    }

    // Thư mục chưa có thì được tạo với quyền 700.
    const fresh = path.join(tmp, "quyen-moi", "con");
    const res2 = runScript("sao-luu.sh", [], { ...baseEnv(), SAO_LUU_DIR: fresh });
    expect(res2.status, res2.out).toBe(0);
    expect(fs.statSync(fresh).mode & 0o777).toBe(0o700);
  });

  it("pg_dump/pg_restore khác bản chính với server: dừng trước khi ghi gì, báo rõ hai bản", () => {
    const marker = path.join(tmp, "stub-da-chay");
    const stub = (ten: string) => {
      const f = path.join(tmp, `${ten}-99`);
      fs.writeFileSync(
        f,
        `#!/bin/sh\nif [ "$1" = --version ]; then echo "${ten} (PostgreSQL) 99.0"; exit 0; fi\ntouch '${marker}'\nexit 0\n`,
        { mode: 0o755 },
      );
      return f;
    };
    const dumpStub = stub("pg_dump");
    const restoreStub = stub("pg_restore");
    const expectMismatch = (out: string, ten: string) => {
      expect(out).toContain(`${ten} không cùng bản với server`);
      expect(out).toContain(`server Postgres là bản ${serverMajor}`);
      expect(out).toContain("là bản 99");
      expect(out).toContain(`postgresql-client-${serverMajor}`);
      expect(out).toContain("PG_BIN_DIR");
    };

    // Sao lưu: không tạo thư mục, không tạo tệp nào.
    const dir = path.join(tmp, "khong-khop");
    const res = runScript("sao-luu.sh", [], { ...baseEnv(), SAO_LUU_DIR: dir, PG_DUMP: dumpStub });
    expect(res.status).not.toBe(0);
    expectMismatch(res.out, "pg_dump");
    expect(fs.existsSync(dir)).toBe(false);

    // Khôi phục với pg_dump (bước tự sao lưu) khác bản: dừng trước cả bước tự sao lưu.
    const donTruoc = psql(dstUrl, `SELECT count(*) FROM "Order"`);
    const anhTruoc = listFiles(restoredUploads);
    const banTruoc = fs.readdirSync(backups).sort();
    const r1 = runScript("khoi-phuc.sh", ["--yes"], { ...dstEnv(), PG_DUMP: dumpStub });
    expect(r1.status).not.toBe(0);
    expectMismatch(r1.out, "pg_dump");

    // Khôi phục với pg_restore khác bản (kể cả khi bỏ tự sao lưu).
    const r2 = runScript("khoi-phuc.sh", ["--yes", "--khong-sao-luu-truoc"], {
      ...dstEnv(),
      PG_RESTORE: restoreStub,
    });
    expect(r2.status).not.toBe(0);
    expectMismatch(r2.out, "pg_restore");

    expect(fs.existsSync(marker)).toBe(false);
    expect(fs.readdirSync(backups).sort()).toEqual(banTruoc);
    expect(psql(dstUrl, `SELECT count(*) FROM "Order"`)).toBe(donTruoc);
    expect(listFiles(restoredUploads)).toEqual(anhTruoc);
  });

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
