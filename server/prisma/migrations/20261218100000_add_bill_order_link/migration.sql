-- "Add to bill": an order made later for an unpaid Pay Later bill points at the bill's first order.
-- Additive and nullable: existing orders keep NULL and behave exactly as before.

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "bill_order_id" TEXT;

-- CreateIndex
CREATE INDEX "orders_bill_order_id_idx" ON "orders"("bill_order_id");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_bill_order_id_fkey" FOREIGN KEY ("bill_order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
