-- AlterTable
ALTER TABLE "Dish" ALTER COLUMN "priceVnd" DROP NOT NULL;

-- CreateTable
CREATE TABLE "ShopPriceTier" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "priceVnd" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopPriceTier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DishCategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DishCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopDishCategory" (
    "shopId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShopDishCategory_pkey" PRIMARY KEY ("shopId","categoryId")
);

-- CreateIndex
CREATE INDEX "ShopPriceTier_shopId_deletedAt_idx" ON "ShopPriceTier"("shopId", "deletedAt");

-- Partial unique index: one active tier per (shop, price)
CREATE UNIQUE INDEX "ShopPriceTier_shopId_priceVnd_active_key" ON "ShopPriceTier"("shopId", "priceVnd") WHERE "deletedAt" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "DishCategory_nameKey_key" ON "DishCategory"("nameKey");

-- CreateIndex
CREATE INDEX "ShopDishCategory_categoryId_idx" ON "ShopDishCategory"("categoryId");

-- AddForeignKey
ALTER TABLE "ShopPriceTier" ADD CONSTRAINT "ShopPriceTier_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopDishCategory" ADD CONSTRAINT "ShopDishCategory_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopDishCategory" ADD CONSTRAINT "ShopDishCategory_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "DishCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;
