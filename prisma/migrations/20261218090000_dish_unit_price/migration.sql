-- AlterTable: đơn giá món lẻ (mới); cột "priceVnd" cũ giữ nguyên, không đụng tới.
ALTER TABLE "Dish" ADD COLUMN "unitPriceVnd" INTEGER;
