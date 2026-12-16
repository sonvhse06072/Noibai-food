-- Chống đặt trùng: khóa clientRequestId do client gửi, unique theo (bữa của quán, số điện thoại, khóa).
-- Chỉ thêm cột/index; đơn cũ có khóa null (Postgres coi các null là khác nhau nên không đụng unique).

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "clientRequestId" TEXT,
ADD COLUMN     "clientRequestMerged" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "Order_shopMealId_phoneNormalized_clientRequestId_key" ON "Order"("shopMealId", "phoneNormalized", "clientRequestId");
