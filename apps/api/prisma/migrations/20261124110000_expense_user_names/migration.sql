-- AlterTable
ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "created_by_name" TEXT,
ADD COLUMN IF NOT EXISTS "updated_by_name" TEXT,
ADD COLUMN IF NOT EXISTS "voided_by_name" TEXT;
