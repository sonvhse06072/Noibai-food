-- Người hủy, lý do hủy và dữ liệu hoàn tác trên Order. Chỉ thêm kiểu/cột nullable; không sửa dữ liệu cũ.

-- CreateEnum
CREATE TYPE "OrderActor" AS ENUM ('CUSTOMER', 'SHOP');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelledBy" "OrderActor",
ADD COLUMN     "prevStatus" "OrderStatus",
ADD COLUMN     "statusChangedAt" TIMESTAMP(3),
ADD COLUMN     "statusChangedBy" "OrderActor";
