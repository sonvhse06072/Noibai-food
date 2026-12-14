-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "deliveryChanged" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "Order_shopMealId_phoneNormalized_status_idx" ON "Order"("shopMealId", "phoneNormalized", "status");

