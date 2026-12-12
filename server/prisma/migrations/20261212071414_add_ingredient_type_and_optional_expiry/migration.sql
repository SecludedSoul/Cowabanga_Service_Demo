-- CreateEnum
CREATE TYPE "IngredientType" AS ENUM ('RAW', 'PREP', 'RESALE', 'SUPPLY');

-- AlterTable
ALTER TABLE "ingredients" ADD COLUMN     "type" "IngredientType" NOT NULL DEFAULT 'RAW';

-- AlterTable
ALTER TABLE "inventory_batches" ALTER COLUMN "expires_at" DROP NOT NULL;
