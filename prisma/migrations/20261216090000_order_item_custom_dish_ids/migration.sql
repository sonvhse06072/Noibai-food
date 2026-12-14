-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "customDishIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
