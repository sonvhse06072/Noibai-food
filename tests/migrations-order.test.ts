import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Quy tắc tên migration (xem docs/migration.md): migration mới phải có tên lớn
 * hơn migration lớn nhất đã có trên main, để Prisma luôn chạy theo đúng thứ tự.
 * Không đổi tên migration đã chạy.
 */
export const MIGRATION_FLOOR = "20261219100000_dish_groups_tier_limits";

/** Danh sách migration đã có khi đặt quy tắc. Không sửa; migration mới chỉ cần tên > mốc. */
export const KNOWN_MIGRATIONS = [
  "20261212094500_init",
  "20261214090000_hide_flags",
  "20261214100000_order_shop_created_at_idx",
  "20261214120000_order_delivery_changed",
  "20261214140000_order_customer_edit",
  "20261215100000_price_tiers_categories",
  "20261216090000_order_item_custom_dish_ids",
  "20261217090000_shop_sale_mode",
  "20261218090000_dish_unit_price",
  "20261218100000_shared_price_tiers",
  "20261219090000_order_item_kind",
  "20261219100000_dish_groups_tier_limits",
  "20261220090000_order_client_request_id",
  "20261221090000_order_cancel_undo",
];

/** Trả về các migration chưa biết mà có tên không lớn hơn mốc. */
export function migrationsBelowFloor(names: string[]): string[] {
  const known = new Set(KNOWN_MIGRATIONS);
  const floor = [...KNOWN_MIGRATIONS, MIGRATION_FLOOR].sort().at(-1)!;
  return names.filter((n) => !known.has(n) && !(n > floor));
}

function listMigrations(): string[] {
  const dir = join(__dirname, "..", "prisma", "migrations");
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
}

describe("tên migration", () => {
  it("mọi migration đều có dạng YYYYMMDDHHMMSS_ten", () => {
    for (const n of listMigrations()) expect(n).toMatch(/^\d{14}_[a-z0-9_]+$/);
  });

  it("migration đã chạy không bị đổi tên hay xóa", () => {
    const names = listMigrations();
    for (const n of KNOWN_MIGRATIONS) expect(names).toContain(n);
  });

  it("migration mới có tên lớn hơn mốc trên main", () => {
    expect(migrationsBelowFloor(listMigrations())).toEqual([]);
  });

  it("thất bại khi thêm giả migration nhỏ hơn mốc", () => {
    const fake = "20261201000000_chen_ngang";
    expect(migrationsBelowFloor([...listMigrations(), fake])).toEqual([fake]);
  });

  it("chấp nhận migration mới lớn hơn mốc", () => {
    expect(migrationsBelowFloor([...listMigrations(), "20261231000000_moi"])).toEqual([]);
  });
});
