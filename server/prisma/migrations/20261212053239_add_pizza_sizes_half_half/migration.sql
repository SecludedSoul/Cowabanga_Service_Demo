-- CreateEnum
CREATE TYPE "PizzaSize" AS ENUM ('SMALL', 'MEDIUM', 'SLICE');

-- AlterTable
ALTER TABLE "menu_items" ADD COLUMN     "is_half_half" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "half_a_menu_item_id" TEXT,
ADD COLUMN     "half_b_menu_item_id" TEXT,
ADD COLUMN     "size" "PizzaSize";

-- CreateTable
CREATE TABLE "menu_item_sizes" (
    "id" TEXT NOT NULL,
    "menu_item_id" TEXT NOT NULL,
    "size" "PizzaSize" NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "portion_factor" DECIMAL(6,4) NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "menu_item_sizes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "menu_item_sizes_menu_item_id_size_key" ON "menu_item_sizes"("menu_item_id", "size");

-- AddForeignKey
ALTER TABLE "menu_item_sizes" ADD CONSTRAINT "menu_item_sizes_menu_item_id_fkey" FOREIGN KEY ("menu_item_id") REFERENCES "menu_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_half_a_menu_item_id_fkey" FOREIGN KEY ("half_a_menu_item_id") REFERENCES "menu_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_half_b_menu_item_id_fkey" FOREIGN KEY ("half_b_menu_item_id") REFERENCES "menu_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
