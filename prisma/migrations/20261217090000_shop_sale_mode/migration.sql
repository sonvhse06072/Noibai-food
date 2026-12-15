-- CreateEnum
CREATE TYPE "SaleMode" AS ENUM ('ITEM', 'COMBO');

-- AlterTable: quán đang có trong DB nhận COMBO (backfill qua DEFAULT tạm).
ALTER TABLE "Shop" ADD COLUMN "saleMode" "SaleMode" NOT NULL DEFAULT 'COMBO';

-- Quán tạo mới mặc định ITEM.
ALTER TABLE "Shop" ALTER COLUMN "saleMode" SET DEFAULT 'ITEM';
