import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPriceTier,
  hidePriceTier,
  updatePriceTier,
  type AdminPriceTierDb,
} from "@/lib/admin/price-tiers";
import { listShopPriceTierChoices, type PriceTierDb } from "@/lib/quan/price-tiers";

/**
 * Migration mức giá chung trên Postgres thật: dựng một schema riêng, áp các
 * migration trước đó, chèn mức giá quán kiểu cũ, rồi áp migration mới và kiểm
 * tra mọi quán vẫn tick đúng các mức đang dùng. Bỏ qua khi không có DATABASE_URL.
 */
const hasDb = Boolean(process.env.DATABASE_URL);
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const MIGRATION = "20261218100000_shared_price_tiers";
const TIMEOUT_MS = 180_000;

describe.skipIf(!hasDb)("migration mức giá chung trên Postgres thật", () => {
  const tag = randomBytes(4).toString("hex");
  const schemaName = `mig_pt_${tag}`;
  const workDir = mkdtempSync(path.join(tmpdir(), "mig-pt-"));
  let url = "";
  let client: PrismaClient;

  function deploy() {
    execFileSync(
      path.join(repoRoot, "node_modules", ".bin", "prisma"),
      ["migrate", "deploy", "--schema", path.join(workDir, "schema.prisma")],
      { cwd: repoRoot, stdio: "pipe", env: { ...process.env, DATABASE_URL: url }, timeout: TIMEOUT_MS },
    );
  }

  beforeAll(async () => {
    const u = new URL(process.env.DATABASE_URL!);
    u.searchParams.set("schema", schemaName);
    url = u.toString();

    // Các migration trước migration mức giá chung.
    cpSync(path.join(repoRoot, "prisma", "schema.prisma"), path.join(workDir, "schema.prisma"));
    const all = readdirSync(path.join(repoRoot, "prisma", "migrations"));
    for (const entry of all) {
      if (entry === "migration_lock.toml" || entry < MIGRATION) {
        cpSync(
          path.join(repoRoot, "prisma", "migrations", entry),
          path.join(workDir, "migrations", entry),
          { recursive: true },
        );
      }
    }
    deploy();

    client = new PrismaClient({ datasourceUrl: url });
    const exec = (sql: string) => client.$executeRawUnsafe(sql);
    await exec(`INSERT INTO "Shop" ("id","slug","name","updatedAt") VALUES
      ('shopA','a-${tag}','Quán A',NOW()),
      ('shopB','b-${tag}','Quán B',NOW()),
      ('shopC','c-${tag}','Quán C',NOW())`);
    await exec(`INSERT INTO "ShopPriceTier" ("id","shopId","priceVnd","sortOrder","deletedAt","updatedAt") VALUES
      ('a35','shopA',35000,0,NULL,NOW()),
      ('a40','shopA',40000,1,NULL,NOW()),
      ('a45','shopA',45000,2,NOW(),NOW()),
      ('b40','shopB',40000,0,NULL,NOW()),
      ('b50','shopB',50000,1,NULL,NOW()),
      ('b35','shopB',35000,2,NOW(),NOW()),
      ('c60','shopC',60000,0,NOW(),NOW())`);

    // Áp migration mới.
    cpSync(
      path.join(repoRoot, "prisma", "migrations", MIGRATION),
      path.join(workDir, "migrations", MIGRATION),
      { recursive: true },
    );
    deploy();
  }, TIMEOUT_MS * 2);

  afterAll(async () => {
    if (client) {
      await client.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await client.$disconnect();
    }
    rmSync(workDir, { recursive: true, force: true });
  });

  it("mỗi giá quán đang dùng thành một mức chung đang hiện; giá chỉ còn ở dòng đã xóa thành mức đã ẩn", async () => {
    const tiers = await client.priceTier.findMany({ orderBy: { priceVnd: "asc" } });
    expect(tiers.filter((t) => !t.deletedAt).map((t) => [t.priceVnd, t.sortOrder])).toEqual([
      [35000, 0],
      [40000, 1],
      [50000, 2],
    ]);
    expect(tiers.filter((t) => t.deletedAt).map((t) => t.priceVnd)).toEqual([45000, 60000]);
  });

  it("không quán nào mất mức: quán tick đúng các mức đang dùng; mọi dòng trỏ mức chung cùng giá", async () => {
    const rows = await client.shopPriceTier.findMany({ include: { priceTier: true } });
    expect(rows).toHaveLength(7);
    for (const r of rows) expect(r.priceTier.priceVnd).toBe(r.priceVnd);
    // Dòng đang dùng trỏ vào mức chung đang hiện.
    for (const r of rows.filter((x) => !x.deletedAt)) expect(r.priceTier.deletedAt).toBeNull();
    // Dòng đã xóa cùng giá với mức đang hiện trỏ vào chính mức đó.
    expect(rows.find((r) => r.id === "b35")!.priceTierId).toBe(
      rows.find((r) => r.id === "a35")!.priceTierId,
    );

    const db = client as unknown as PriceTierDb;
    const checked = async (shopId: string) =>
      (await listShopPriceTierChoices(shopId, { db }))
        .filter((c) => c.checked)
        .map((c) => c.priceVnd);
    expect(await checked("shopA")).toEqual([35000, 40000]);
    expect(await checked("shopB")).toEqual([40000, 50000]);
    expect(await checked("shopC")).toEqual([]);
  });

  it("chỉ mục duy nhất: một quán không tick trùng một mức chung", async () => {
    const a35 = await client.shopPriceTier.findUniqueOrThrow({ where: { id: "a35" } });
    await expect(
      client.shopPriceTier.create({
        data: { shopId: "shopA", priceTierId: a35.priceTierId, priceVnd: 35000 },
      }),
    ).rejects.toThrow();
  });

  it("thêm lại giá chỉ còn ở mức đã ẩn: hiện lại chính mức đó (cùng id), quán không tự tick lại", async () => {
    const db = client as unknown as AdminPriceTierDb;
    const before = await client.priceTier.count();
    const res = await createPriceTier({ priceVnd: "45000" }, { db });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.revived).toBe(true);
      expect(res.tier.id).toBe("pt_old_45000");
      expect(res.tier.deletedAt).toBeNull();
    }
    expect(await client.priceTier.count()).toBe(before);
    // Tick cũ (đã xóa) của quán A không được khôi phục.
    expect(
      await client.shopPriceTier.count({ where: { shopId: "shopA", priceVnd: 45000, deletedAt: null } }),
    ).toBe(0);

    // Ẩn rồi thêm lại mức đang được quán dùng: vẫn cùng id, tick các quán đã bị bỏ.
    const t40 = await client.priceTier.findFirstOrThrow({ where: { priceVnd: 40000, deletedAt: null } });
    expect(await hidePriceTier(t40.id, { db })).toEqual({ ok: true, shopCount: 2 });
    const again = await createPriceTier({ priceVnd: "40000" }, { db });
    expect(again.ok && again.tier.id).toBe(t40.id);
    expect(await client.shopPriceTier.count({ where: { priceTierId: t40.id, deletedAt: null } })).toBe(0);

    // Sửa giá bị từ chối trên DB thật; đổi thứ tự thì được.
    const edit = await updatePriceTier(t40.id, { priceVnd: "41000", sortOrder: "5" }, { db });
    expect(edit.ok).toBe(false);
    const reorder = await updatePriceTier(t40.id, { sortOrder: "5" }, { db });
    expect(reorder.ok && [reorder.tier.priceVnd, reorder.tier.sortOrder]).toEqual([40000, 5]);
  });
});
