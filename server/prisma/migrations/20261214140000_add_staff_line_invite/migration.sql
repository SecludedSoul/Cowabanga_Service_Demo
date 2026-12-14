-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'STAFF_UPDATE';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "invite_expires_at" TIMESTAMP(3),
ADD COLUMN     "invite_token_hash" TEXT,
ADD COLUMN     "line_linked_at" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "users_invite_token_hash_key" ON "users"("invite_token_hash");

