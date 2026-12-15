-- CreateEnum
CREATE TYPE "OrderItemKind" AS ENUM ('RETAIL');

-- AlterTable: chỉ thêm cột; dòng cũ giữ null (suy loại như cũ).
ALTER TABLE "OrderItem" ADD COLUMN "kind" "OrderItemKind";
