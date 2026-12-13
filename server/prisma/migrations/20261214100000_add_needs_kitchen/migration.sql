-- AlterTable
ALTER TABLE "menu_items" ADD COLUMN     "needs_kitchen" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "needs_kitchen" BOOLEAN NOT NULL DEFAULT true;
