-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'REJECT_ORDER';
ALTER TYPE "AuditAction" ADD VALUE 'REJECT_CONFIRM';
ALTER TYPE "AuditAction" ADD VALUE 'REJECT_RETURN';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "OrderStatus" ADD VALUE 'REJECT_PENDING';
ALTER TYPE "OrderStatus" ADD VALUE 'REJECTED';

-- AlterEnum
ALTER TYPE "StockTxType" ADD VALUE 'ORDER_RESTORE';

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "reject_confirmed_at" TIMESTAMP(3),
ADD COLUMN     "reject_confirmed_by_id" TEXT,
ADD COLUMN     "reject_note" TEXT,
ADD COLUMN     "reject_reasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "reject_resolution" TEXT,
ADD COLUMN     "reject_resolution_note" TEXT,
ADD COLUMN     "rejected_at" TIMESTAMP(3),
ADD COLUMN     "rejected_by_id" TEXT,
ADD COLUMN     "status_before_reject" "OrderStatus";

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_rejected_by_id_fkey" FOREIGN KEY ("rejected_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_reject_confirmed_by_id_fkey" FOREIGN KEY ("reject_confirmed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
