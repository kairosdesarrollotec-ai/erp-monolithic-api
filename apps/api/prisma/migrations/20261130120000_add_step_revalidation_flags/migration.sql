-- AlterTable
ALTER TABLE "rentals" ADD COLUMN IF NOT EXISTS "validation_requires_recheck" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "rentals" ADD COLUMN IF NOT EXISTS "notary_requires_recheck" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "rentals" ADD COLUMN IF NOT EXISTS "contract_requires_recheck" BOOLEAN NOT NULL DEFAULT false;
