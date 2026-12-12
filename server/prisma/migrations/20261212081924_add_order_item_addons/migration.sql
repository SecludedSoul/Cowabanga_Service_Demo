-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "parent_item_id" TEXT;

-- CreateIndex
CREATE INDEX "order_items_parent_item_id_idx" ON "order_items"("parent_item_id");

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_parent_item_id_fkey" FOREIGN KEY ("parent_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
