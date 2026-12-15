-- Nhóm món của quán (ShopDishGroup), Dish.groupId (null = "Không tính") và giới hạn chọn món
-- theo (quán + mức giá chung). Chỉ thêm bảng/cột; không đụng dữ liệu cũ.

-- AlterTable
ALTER TABLE "Dish" ADD COLUMN     "groupId" TEXT;

-- CreateTable
CREATE TABLE "ShopDishGroup" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopDishGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopTierLimit" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "priceTierId" TEXT NOT NULL,
    "maxDishes" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopTierLimit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopTierGroupLimit" (
    "limitId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "maxCount" INTEGER NOT NULL,

    CONSTRAINT "ShopTierGroupLimit_pkey" PRIMARY KEY ("limitId","groupId")
);

-- CreateIndex
CREATE INDEX "ShopDishGroup_shopId_sortOrder_idx" ON "ShopDishGroup"("shopId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "ShopDishGroup_shopId_nameKey_key" ON "ShopDishGroup"("shopId", "nameKey");

-- CreateIndex
CREATE INDEX "ShopTierLimit_priceTierId_idx" ON "ShopTierLimit"("priceTierId");

-- CreateIndex
CREATE UNIQUE INDEX "ShopTierLimit_shopId_priceTierId_key" ON "ShopTierLimit"("shopId", "priceTierId");

-- CreateIndex
CREATE INDEX "ShopTierGroupLimit_groupId_idx" ON "ShopTierGroupLimit"("groupId");

-- CreateIndex
CREATE INDEX "Dish_groupId_idx" ON "Dish"("groupId");

-- AddForeignKey
ALTER TABLE "Dish" ADD CONSTRAINT "Dish_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ShopDishGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopDishGroup" ADD CONSTRAINT "ShopDishGroup_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopTierLimit" ADD CONSTRAINT "ShopTierLimit_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopTierLimit" ADD CONSTRAINT "ShopTierLimit_priceTierId_fkey" FOREIGN KEY ("priceTierId") REFERENCES "PriceTier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopTierGroupLimit" ADD CONSTRAINT "ShopTierGroupLimit_limitId_fkey" FOREIGN KEY ("limitId") REFERENCES "ShopTierLimit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopTierGroupLimit" ADD CONSTRAINT "ShopTierGroupLimit_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ShopDishGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

