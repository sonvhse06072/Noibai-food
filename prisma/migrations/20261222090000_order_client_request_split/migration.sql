-- Đặt nhóm: lần đặt bị tách thành đơn mới vì đơn chung đã đủ 50 suất.
-- Chỉ thêm cột; đơn cũ nhận giá trị mặc định false.

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "clientRequestSplit" BOOLEAN NOT NULL DEFAULT false;
