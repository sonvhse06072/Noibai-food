-- Mức giá chung do quản trị đặt; ShopPriceTier trở thành "dấu tick" của quán trỏ vào mức chung.
-- Không quán nào mất mức: mỗi giá đang dùng (ShopPriceTier chưa xóa mềm) thành một mức chung
-- đang hiện, và mọi dòng ShopPriceTier (cả dòng đã xóa mềm) được gắn vào mức chung cùng giá.
-- Đơn cũ không bị đụng (OrderItem giữ giá đã chụp).

-- CreateTable
CREATE TABLE "PriceTier" (
    "id" TEXT NOT NULL,
    "priceVnd" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceTier_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PriceTier_deletedAt_sortOrder_idx" ON "PriceTier"("deletedAt", "sortOrder");

-- Partial unique index: one active shared tier per price
CREATE UNIQUE INDEX "PriceTier_priceVnd_active_key" ON "PriceTier"("priceVnd") WHERE "deletedAt" IS NULL;

-- Backfill: mỗi giá quán đang dùng -> một mức chung đang hiện, thứ tự tăng dần theo giá.
INSERT INTO "PriceTier" ("id", "priceVnd", "sortOrder", "createdAt", "updatedAt")
SELECT 'pt_' || p."priceVnd",
       p."priceVnd",
       (ROW_NUMBER() OVER (ORDER BY p."priceVnd"))::INTEGER - 1,
       CURRENT_TIMESTAMP,
       CURRENT_TIMESTAMP
FROM (SELECT DISTINCT "priceVnd" FROM "ShopPriceTier" WHERE "deletedAt" IS NULL) p;

-- Giá chỉ còn ở dòng đã xóa mềm -> mức chung đã ẩn (để mọi dòng đều có tham chiếu).
INSERT INTO "PriceTier" ("id", "priceVnd", "sortOrder", "deletedAt", "createdAt", "updatedAt")
SELECT 'pt_old_' || p."priceVnd", p."priceVnd", 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (
    SELECT DISTINCT "priceVnd" FROM "ShopPriceTier" WHERE "deletedAt" IS NOT NULL
    EXCEPT
    SELECT "priceVnd" FROM "PriceTier"
) p;

-- AlterTable
ALTER TABLE "ShopPriceTier" ADD COLUMN "priceTierId" TEXT;

-- Gắn mọi dòng vào mức chung cùng giá (ưu tiên mức đang hiện); dòng đang dùng lấy thứ tự chung.
UPDATE "ShopPriceTier" s
SET "priceTierId" = (
        SELECT p."id" FROM "PriceTier" p
        WHERE p."priceVnd" = s."priceVnd"
        ORDER BY (p."deletedAt" IS NULL) DESC
        LIMIT 1
    );

UPDATE "ShopPriceTier" s
SET "sortOrder" = p."sortOrder"
FROM "PriceTier" p
WHERE p."id" = s."priceTierId" AND s."deletedAt" IS NULL;

ALTER TABLE "ShopPriceTier" ALTER COLUMN "priceTierId" SET NOT NULL;

-- CreateIndex
CREATE INDEX "ShopPriceTier_priceTierId_idx" ON "ShopPriceTier"("priceTierId");

-- Partial unique index: a shop ticks a shared tier at most once
CREATE UNIQUE INDEX "ShopPriceTier_shopId_priceTierId_active_key" ON "ShopPriceTier"("shopId", "priceTierId") WHERE "deletedAt" IS NULL;

-- AddForeignKey
ALTER TABLE "ShopPriceTier" ADD CONSTRAINT "ShopPriceTier_priceTierId_fkey" FOREIGN KEY ("priceTierId") REFERENCES "PriceTier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
