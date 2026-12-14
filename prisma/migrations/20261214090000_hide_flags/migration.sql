-- AlterTable
ALTER TABLE "Dish" ADD COLUMN     "isHidden" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SetMeal" ADD COLUMN     "isHidden" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "Dish_shopId_isHidden_idx" ON "Dish"("shopId", "isHidden");

-- CreateIndex
CREATE INDEX "SetMeal_shopId_isHidden_idx" ON "SetMeal"("shopId", "isHidden");

