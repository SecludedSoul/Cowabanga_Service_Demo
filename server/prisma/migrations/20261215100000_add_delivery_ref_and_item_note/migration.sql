-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "note" TEXT;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "external_order_ref" TEXT;

